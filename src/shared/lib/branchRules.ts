import { LESSON_LENGTH_MAX } from './lessonLimits.js'

/** Rules shared by the lesson form, the API and the story planner. */
export type PuzzleSelection = { types?: Record<string, boolean>; counts?: Record<string, number> }

export const MAX_KEYS = 5 // one inventory slot per key

export function selectedKeys(prefs?: PuzzleSelection): number {
  return prefs?.types?.itemUsage ? prefs.counts?.itemUsage ?? 1 : 0
}

export function requestedChallenges(prefs?: PuzzleSelection): string[] {
  return Object.entries(prefs?.types ?? {}).flatMap(([type, enabled]) =>
    !enabled || type === 'itemUsage' || type === 'finalQuiz' ? [] : Array<string>(prefs?.counts?.[type] ?? 1).fill(type))
}

/** Start a second junction at two keys and a third at five. The keys can be distributed unevenly. */
export function sectionCount(keys: number): number {
  return keys <= 1 ? keys : Math.max(2, Math.ceil(keys / 2))
}

export function minimumBranchLength(prefs?: PuzzleSelection): number {
  const keys = selectedKeys(prefs)
  if (!keys) return 0
  const sections = sectionCount(keys)
  const puzzles = requestedChallenges(prefs).length + (prefs?.types?.finalQuiz ? 1 : 0)
  // Opening, junctions and gates have no puzzles. Each section needs a lead-in,
  // each key its own scene and the last gate a distinct climax.
  return 1 + sections + keys + Math.max(sections + keys + 1, puzzles)
}

/** The opening lab has no puzzle. A final quiz uses one scene regardless of question count. */
export function minimumLessonLength(prefs?: PuzzleSelection) {
  if (selectedKeys(prefs)) return minimumBranchLength(prefs)
  return 1 + requestedChallenges(prefs).length + (prefs?.types?.finalQuiz ? 1 : 0)
}

export function lessonLengthSettings(requested: number, prefs?: PuzzleSelection) {
  const min = Math.max(4, minimumLessonLength(prefs))
  const max = selectedKeys(prefs) ? LESSON_LENGTH_MAX : 15
  return { min, max, value: Math.min(max, Math.max(min, requested)) }
}

export interface JunctionInfo {
  hubSceneId: string
  hubTitle: string
  paths: { entryChoiceText: string; sceneTitles: string[]; keyId: string | null }[]
  lockedChoiceText: string
}

/** Old lessons keep the original single-junction shape. */
export interface HubInfo extends JunctionInfo {
  sections?: JunctionInfo[]
}

export interface ReachableSceneLike {
  id: string
  title?: string
  collectableItem?: { id: string } | null
  nextSceneId?: string | null
  requiresItemId?: string | null
  choices?: { text?: string; nextSceneId?: string | null; requiredItemIds?: string[] }[]
}

/** Fixed-point reachability with key collection from entrySceneId.
 *  Scenes disconnected from the graph or behind unobtainable keys stay out of `reachable`. */
export function analyzeReachability<S extends ReachableSceneLike>(data: { entrySceneId: string; scenes: S[] }) {
  const byId = new Map(data.scenes.map((s) => [s.id, s]))
  const reachable = new Set<string>()
  const obtainableKeys = new Set<string>()
  const start = byId.has(data.entrySceneId) ? data.entrySceneId : data.scenes[0]?.id
  if (start) {
    reachable.add(start)
    let changed = true
    while (changed) {
      changed = false
      for (const sid of [...reachable]) {
        const s = byId.get(sid)
        if (!s) continue
        if (s.collectableItem?.id && !obtainableKeys.has(s.collectableItem.id)) {
          obtainableKeys.add(s.collectableItem.id)
          changed = true
        }
        const canEnter = (targetId?: string | null) => {
          if (!targetId || reachable.has(targetId)) return false
          const t = byId.get(targetId)
          return !!t && (!t.requiresItemId || obtainableKeys.has(t.requiresItemId))
        }
        if (canEnter(s.nextSceneId)) {
          reachable.add(s.nextSceneId!)
          changed = true
        }
        for (const c of s.choices ?? []) {
          const req = c.requiredItemIds ?? []
          if (req.every((k) => obtainableKeys.has(k)) && canEnter(c.nextSceneId)) {
            reachable.add(c.nextSceneId!)
            changed = true
          }
        }
      }
    }
  }
  const unreachable = data.scenes.filter((s) => !reachable.has(s.id))
  return { reachable, unreachable, obtainableKeys }
}

/** Safe finish check: if any reachable scene was skipped, returns the visited junction/scene
 *  to redirect the student to (preferring an open/unlockable path over a locked door whose key
 *  isn't held yet). Disconnected scenes or scenes behind unobtainable keys never block finish. */
export function findMissedStation<S extends ReachableSceneLike>(
  data: { entrySceneId: string; scenes: S[] },
  visited: Iterable<string>,
  heldKeys: Iterable<string>,
  reachable?: Set<string>,
): { sourceId: string; targetLabel: string } | null {
  const reach = reachable ?? analyzeReachability(data).reachable
  const seen = new Set(visited)
  const keys = new Set(heldKeys)
  const byId = new Map(data.scenes.map((s) => [s.id, s]))
  const missing = data.scenes.filter((s) => reach.has(s.id) && !seen.has(s.id))
  if (!missing.length) return null
  const pending = new Set(missing.map((s) => s.id))
  const canOpenTarget = (id: string) => {
    const t = byId.get(id)
    return !!t && (!t.requiresItemId || keys.has(t.requiresItemId))
  }
  let fallback: { sourceId: string; targetLabel: string } | null = null
  for (const s of data.scenes) {
    if (!seen.has(s.id)) continue
    if (s.nextSceneId && pending.has(s.nextSceneId)) {
      const label = byId.get(s.nextSceneId)?.title || missing[0].title || ''
      if (canOpenTarget(s.nextSceneId)) return { sourceId: s.id, targetLabel: label }
      fallback ??= { sourceId: s.id, targetLabel: label }
    }
    for (const c of s.choices ?? []) {
      if (!c.nextSceneId || !pending.has(c.nextSceneId)) continue
      const label = c.text || byId.get(c.nextSceneId)?.title || missing[0].title || ''
      const locked = (c.requiredItemIds ?? []).some((k) => !keys.has(k)) || !canOpenTarget(c.nextSceneId)
      if (!locked) return { sourceId: s.id, targetLabel: label }
      fallback ??= { sourceId: s.id, targetLabel: label }
    }
  }
  return fallback
}

/** Old linear lessons may have a missing link. Only infer a forward move
 * for a plain, unvisited page. A real junction may be visited repeatedly. */
export function linearSuccessor<S extends ReachableSceneLike>(
  scenes: S[], current: S, visited: readonly string[],
): S | undefined {
  const linked = current.nextSceneId && scenes.find(s => s.id === current.nextSceneId)
  if (linked) {
    if ((linked.id === current.id || visited.includes(linked.id)) &&
        !scenes.some(s => s.choices?.length)) return
    return linked
  }
  const index = scenes.findIndex(s => s.id === current.id)
  if (index < 0 || scenes.some(s => s.choices?.length || s.requiresItemId)) return
  const candidate = scenes[index + 1]
  if (!candidate || visited.includes(candidate.id) || candidate.id === current.id) return
  return candidate
}
