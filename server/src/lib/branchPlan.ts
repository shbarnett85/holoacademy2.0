import {
  MAX_KEYS, minimumBranchLength, requestedChallenges, sectionCount, selectedKeys, type PuzzleSelection,
} from '../../../src/shared/lib/branchRules.js'

type Step =
  | { kind: 'opening' | 'page' | 'climax' }
  | { kind: 'hub'; destinations: string[] }
  | { kind: 'key' | 'door'; keyId: string; hub: string }
export type BranchPage = Step & { id: string; puzzle?: string }
export type BranchPlan = BranchPage[]

function shuffle<T>(values: T[], random: () => number) {
  for (let i = values.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[values[i], values[j]] = [values[j], values[i]]
  }
  return values
}

/** In reading order: a key returns to its own junction. The next door leads
 * to another key in this section, a linear interlude, or the final challenge. */
export function planBranches(length: number, prefs?: PuzzleSelection, random = Math.random): BranchPlan | undefined {
  const keys = selectedKeys(prefs)
  if (!keys) return undefined
  if (keys > MAX_KEYS || keys < 1 || !Number.isInteger(keys)) throw new RangeError('Invalid key count')
  const n = sectionCount(keys)
  // Reserve one key in every section, then distribute the remaining keys.
  // With four keys this may give 1+3, 2+2 or 3+1.
  const sizes = Array<number>(n).fill(1)
  for (let i = n; i < keys; i++) sizes[Math.floor(random() * n)]++
  const approaches = Array<number>(n).fill(0)
  const leads = Array<number>(n).fill(1)
  let spare = Math.max(length, minimumBranchLength(prefs)) - (2 + 2 * keys + 2 * n)
  // First give every section a second page, then vary where extra pages land.
  for (const i of shuffle([...leads.keys()], random)) {
    if (spare === 0) break
    leads[i]++
    spare--
  }
  while (spare-- > 0) {
    const group = random() < .5 ? leads : approaches
    group[Math.floor(random() * n)]++
  }

  const pages: BranchPlan = [{ kind: 'opening', id: 'scene_lab' }]
  const keyPages: BranchPage[] = []
  const leadEnds: BranchPage[] = []
  let number = 0
  sizes.forEach((size, index) => {
    const hub = `junction_${index + 1}`
    for (let j = 1; j <= leads[index]; j++)
      pages.push({ kind: 'page', id: `page_${index + 1}_${j}` })
    leadEnds.push(pages[pages.length - 1])
    const destinations = [approaches[index] ? `path_${index + 1}_1` : `find_${number + 1}`]
    pages.push({ kind: 'hub', id: hub, destinations })
    for (let j = 1; j <= approaches[index]; j++)
      pages.push({ kind: 'page', id: `path_${index + 1}_${j}` })
    for (let j = 0; j < size; j++) {
      number++
      const keyId = `key_${number}`
      const key: BranchPage = { kind: 'key', id: `find_${number}`, keyId, hub }
      keyPages.push(key)
      const door: BranchPage = { kind: 'door', id: `gate_${number}`, keyId, hub }
      pages.push(key, door)
      destinations.push(door.id)
    }
    shuffle(destinations, random)
  })
  const climax: BranchPage = { kind: 'climax', id: 'scene_climax' }
  pages.push(climax)

  const types = requestedChallenges(prefs)
  if (prefs?.types?.finalQuiz) climax.puzzle = 'finalQuiz'
  const slots = new Set([...keyPages, ...(climax.puzzle ? [] : [climax]), ...leadEnds, ...pages.filter(p => p.kind === 'page')])
  for (const slot of slots) {
    if (!types.length) break
    slot.puzzle = types.shift()
  }
  return pages
}

export function describePlan(plan: BranchPlan): string {
  return plan.map((p, i) => {
    const next = plan[i + 1]?.id
    let role: string
    switch (p.kind) {
      case 'opening': role = `פתיחה, ממשיכים אל ${next}`; break
      case 'page': role = `עמוד לימודי ליניארי, ממשיכים אל ${next}`; break
      case 'hub': role = `צומת עם ${p.destinations.length} אפשרויות פתוחות לפי הסדר [${p.destinations.join(', ')}]`; break
      case 'key': role = `כאן מקבלים collectableItem עם id=${p.keyId} וחוזרים ל־${p.hub}`; break
      case 'door': role = `דלת שדורשת ${p.keyId}. כתבו doorAction (טקסט כפתור פעולה קצר ומותאם לסיפור, למשל "הצגת החותם לשומר") ו־unlockText (תיאור רגע הפתיחה). נפתחת אל ${next}, אפשר לחזור ל־${p.hub}`; break
      case 'climax': role = 'שיא וסיום יחיד'; break
    }
    return `${p.id} | ${role} | ${p.puzzle ? 'puzzle.type=' + p.puzzle : 'ללא חידה'}`
  }).join('\n')
}

type Raw = Record<string, unknown>
const record = (x: unknown): x is Raw => !!x && typeof x === 'object' && !Array.isArray(x)

const puzzleType = (scene: Raw) => record(scene.puzzle) ? scene.puzzle.type ?? 'multipleChoice' : undefined

/** Fill a single omission only. Ignore all model output except the requested puzzle.
 * An extra challenge, wrong type or structural mismatch goes through the normal retry. */
export async function recoverBranchPuzzle(input: unknown, plan: BranchPlan,
  request: (id: string, type: string, context: string) => Promise<unknown>): Promise<unknown> {
  if (!record(input) || !Array.isArray(input.scenes) || !input.scenes.every(record)
      || input.scenes.length !== plan.length) return input
  const scenes = input.scenes
  const byId = new Map(scenes.map(s => [s.id, s]))
  if (plan.some(p => !byId.has(p.id) || (p.kind === 'key') !== !!byId.get(p.id)?.collectableItem)) return input
  const differences = plan.filter(p => puzzleType(byId.get(p.id)!) !== p.puzzle)
  const [page] = differences
  if (differences.length !== 1 || !page.puzzle || byId.get(page.id)!.puzzle != null) return input
  const context = plan.map(p => {
    const { id, title, narrative } = byId.get(p.id)!
    return { id, title, narrative }
  })
  const result = await request(page.id, page.puzzle, JSON.stringify(context))
  if (!record(result) || result.sceneId !== page.id || !record(result.puzzle)
      || result.puzzle.type !== page.puzzle || typeof result.puzzle.question !== 'string'
      || !result.puzzle.question.trim()) return input
  return { ...input, scenes: scenes.map(s => s.id === page.id ? { ...s, puzzle: result.puzzle } : s) }
}

/** The model owns the story and item descriptions. Only the server owns
 * navigation. Never silently discard an extra page or move a challenge. */
export function bindBranchPlan(input: unknown, plan: BranchPlan): { data: Raw } | { error: string } {
  if (!record(input) || !Array.isArray(input.scenes) || !input.scenes.every(record))
    return { error: 'חסר מערך סצנות תקין' }
  const byId = new Map(input.scenes.map(s => [s.id, s]))
  const missing = plan.filter(p => !byId.has(p.id)).map(p => p.id)
  if (missing.length || input.scenes.length !== plan.length)
    return { error: `נדרשות בדיוק ${plan.length} סצנות לפי התוכנית. חסרות או הוחלפו: ${missing.join(', ')}` }
  // Keep a displaced puzzle WITH its original explanation on a neighbouring
  // reading page. Never move it across a junction, key, door or final challenge.
  const differences = plan.flatMap((p, i) => puzzleType(byId.get(p.id)!) === p.puzzle ? [] : [i])
  const [a, b] = differences
  const adjacent = differences.length === 2 && b === a + 1 && plan[a].kind === 'page' && plan[b].kind === 'page'
    && !!plan[a].puzzle !== !!plan[b].puzzle
    && puzzleType(byId.get(plan[a].id)!) === plan[b].puzzle
    && puzzleType(byId.get(plan[b].id)!) === plan[a].puzzle
  const scenes: Raw[] = []
  for (const [i, page] of plan.entries()) {
    const scene = { ...byId.get(page.id)! }
    if (!adjacent && puzzleType(scene) !== page.puzzle)
      return { error: `ב־${page.id} נדרש ${page.puzzle ?? 'עמוד ללא חידה'} לפי התוכנית` }
    if (page.kind === 'key') {
      if (!record(scene.collectableItem)) return { error: `חסר collectableItem ב־${page.id}` }
      scene.collectableItem = { ...scene.collectableItem, id: page.keyId }
    } else if (scene.collectableItem) return { error: `מפתח מיותר ב־${page.id}` }

    const id = page.id
    const next = plan[i + 1]?.id
    const rawChoices = Array.isArray(scene.choices) ? scene.choices.filter(record) : []
    const locks = rawChoices.filter(c => Array.isArray(c.requiredItemIds) && c.requiredItemIds.length > 0)
    const lockedChoice = page.kind === 'door'
      ? locks.find(c => Array.isArray(c.requiredItemIds) && c.requiredItemIds.includes(page.keyId))
        ?? (locks.length === 1 ? locks[0] : undefined)
      : undefined
    const nonEmpty = (v: unknown) => typeof v === 'string' && v.trim() ? v.trim() : undefined
    delete scene.choices
    delete scene.nextSceneId
    delete scene.requiresItemId
    if (page.kind === 'hub') {
      scene.choices = page.destinations.map(to => ({
        id: `${id}_to_${to}`, text: byId.get(to)?.title, nextSceneId: to,
      }))
    } else if (page.kind === 'door') {
      const doorText = nonEmpty(scene.doorAction) ?? nonEmpty(lockedChoice?.text) ?? 'פתיחת המעבר'
      const unlockText = nonEmpty(scene.unlockText) ?? nonEmpty(lockedChoice?.unlockText) ?? 'המעבר נפתח!'
      scene.choices = [
        { id: `open_${id}`, text: doorText, nextSceneId: next, requiredItemIds: [page.keyId], unlockText },
        { id: `return_${id}`, text: `חזרה אל ${byId.get(page.hub)?.title}`, nextSceneId: page.hub },
      ]
    } else if (page.kind !== 'climax') {
      scene.nextSceneId = page.kind === 'key' ? page.hub : next
    }
    delete scene.unlockText
    delete scene.doorAction
    scenes.push(scene)
  }
  return { data: { ...input, entrySceneId: plan[0].id, scenes } }
}
