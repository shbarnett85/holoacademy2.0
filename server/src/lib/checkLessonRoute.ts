import { analyzeReachability, type HubInfo } from '../../../src/shared/lib/branchRules.js'
import { AppError } from '../middleware/errors.js'
import { validateHubStructure } from './hubValidation.js'
import type { GameData } from './questSchemas.js'

/** Run at publication boundaries only. Existing sessions and drafts remain accessible. */
export function assertPlayableForRelease(input: unknown): void {
  const data = input as (GameData & { genMeta?: { hub?: HubInfo } }) | null
  const reject = (reason: string): never => {
    throw new AppError(422, `לפני השיתוף יש לתקן את מסלול השיעור. ${reason}`)
  }
  if (!data || !Array.isArray(data.scenes) || !data.scenes.length) return reject('חסרות סצנות.')
  const ids = new Set(data.scenes.map(s => s?.id))
  if (ids.size !== data.scenes.length || data.scenes.some(s => !s?.id)) reject('מזהה תחנה חסר או כפול.')
  if (!ids.has(data.entrySceneId)) reject('תחנת הפתיחה חסרה.')
  const { pages, unreachable, obtainableKeys } = analyzeReachability(data)
  if (unreachable.length) reject('אין דרך להגיע לתחנות הבאות — ' + unreachable.map(s => s.title || s.id).join(', '))

  // Walk backwards from actual exits, including the legacy locked return to the lab.
  const parents = new Map<string, string[]>()
  const canFinish = new Set<string>()
  for (const s of pages) {
    const exits = s.choices?.length ? s.choices : [{ nextSceneId: s.nextSceneId, requiredItemIds: [] }]
    for (const edge of exits) {
      const target = edge.nextSceneId
      const required = edge.requiredItemIds ?? []
      if (target && !ids.has(target)) reject(`קישור שבור בתחנה ״${s.title || s.id}״.`)
      if (required.some(k => !obtainableKeys.has(k))) reject(`חסר מפתח לתחנה ״${s.title || s.id}״.`)
      if (!target || (target === data.entrySceneId && required.length)) canFinish.add(s.id)
      else parents.set(target, [...(parents.get(target) ?? []), s.id])
    }
  }
  for (const id of canFinish) for (const parent of parents.get(id) ?? []) canFinish.add(parent)
  const trapped = pages.find(s => !canFinish.has(s.id))
  if (trapped) reject(`אין דרך לסיום מהתחנה ״${trapped.title || trapped.id}״.`)

  const sections = data.genMeta?.hub?.sections
  if (sections?.length) {
    const expected = sections.reduce((n, section) => n + section.paths.length - 1, 0)
    const result = validateHubStructure(data, expected)
    if (!result.ok) reject(result.errors.join(' '))
  }
}
