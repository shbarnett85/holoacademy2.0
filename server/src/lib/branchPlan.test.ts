import { describe, expect, it } from 'vitest'
import { analyzeReachability, findMissedStation, linearSuccessor, lessonLengthSettings, minimumBranchLength, type PuzzleSelection } from '../../../src/shared/lib/branchRules.js'
import { assertPlayableForRelease } from './checkLessonRoute.js'
import { buildQuestPrompt, GENERATION_SYSTEM } from '../prompts/questPrompt.js'
import { bindBranchPlan, recoverBranchPuzzle, planBranches, type BranchPlan } from './branchPlan.js'
import { checkNewLesson } from './generationChecks.js'
import { validateHubStructure } from './hubValidation.js'
import { validateGameData, type GameData } from './questSchemas.js'

const prefs = (keys: number): PuzzleSelection => ({
  types: { itemUsage: true, tileSwap: true, finalQuiz: true },
  counts: { itemUsage: keys, tileSwap: keys + 1, finalQuiz: 3 },
})
const makePlan = () => planBranches(14, prefs(3), () => 0.99)!
function story(plan: BranchPlan) {
  return { scenes: plan.map(p => ({
    id: p.id, title: p.id, narrative: 'תוכן', imagePrompt: 'a hall',
    ...(p.kind === 'key' ? { collectableItem: { id: 'key', name: 'מפתח', icon: '🔑', imagePrompt: 'a key' } } : {}),
    ...(p.puzzle ? { puzzle: { type: p.puzzle, question: 'מה למדנו?', ...(p.puzzle === 'finalQuiz' ? {
      questions: [1, 2, 3].map(n => ({ question: `שאלה ${n}`, options: ['א', 'ב', 'ג', 'ד'], correctIndex: 1,
        explanationCorrect: 'כי זו התשובה', explanationIncorrect: 'בדקו שוב' })),
    } : {}) } } : {}),
    nextSceneId: 'scene_climax', choices: [{ id: 'skip', text: 'דלגו' }],
  })) }
}

function build(plan: BranchPlan, keys: number): GameData {
  const raw = story(plan)
  raw.scenes.reverse()
  const bound = bindBranchPlan(raw, plan)
  if ('error' in bound) throw new Error(bound.error)
  const parsed = validateGameData(bound.data, keys)
  if (!parsed.ok) throw new Error(parsed.reason)
  return parsed.data
}

/** Explore every legal move, including revisits and trying the exit first.
 * A fixed point over (position, inventory, visited) keeps cycles finite. */
function checkAllExits(gd: GameData) {
  const byId = new Map(gd.scenes.map((s, i) => [s.id, { s, bit: 1 << i }]))
  const pending = [{ id: gd.entrySceneId, bag: [] as string[], mask: 0 }]
  const seen = new Set<string>()
  let exits = 0
  while (pending.length) {
    const state = pending.pop()!
    const { s, bit } = byId.get(state.id)!
    const mask = state.mask | bit
    const bag = new Set(state.bag)
    if (s.collectableItem) bag.add(s.collectableItem.id)
    const tag = `${s.id}/${mask}/${[...bag].sort().join(',')}`
    if (seen.has(tag)) continue
    seen.add(tag)
    if (!s.nextSceneId && !s.choices?.length) {
      expect(s.id).toBe('scene_climax')
      expect(mask).toBe((1 << gd.scenes.length) - 1)
      exits++
    }
    if (s.nextSceneId) {
      const visited = gd.scenes.filter((_, i) => mask & (1 << i)).map(sc => sc.id)
      const next = linearSuccessor(gd.scenes, s, visited)
      expect(next?.id).toBe(s.nextSceneId)
      pending.push({ id: next!.id, bag: [...bag], mask })
    }
    for (const c of s.choices ?? []) {
      if (c.requiredItemIds?.some(k => !bag.has(k))) continue
      pending.push({ id: c.nextSceneId!, bag: [...bag], mask })
    }
  }
  expect(exits).toBe(1)
}

describe('lesson sections', () => {
  it('supports A→B, an interlude, D→E→C and the final quiz behind C', () => {
    // The first draw assigns the extra key to section two. The second keeps the lead-in order. The second
    // junction displays the exit, the free path and the intermediate door.
    const draws = [.99, .99, .99, .45, 0]
    const plan = planBranches(14, prefs(3), () => draws.shift() ?? 0)!
    const gd = build(plan, 3)
    const ids = gd.scenes.map(s => s.id)
    expect(ids).toEqual(['scene_lab', 'page_1_1', 'page_1_2', 'junction_1', 'find_1', 'gate_1',
      'page_2_1', 'page_2_2', 'junction_2', 'find_2', 'gate_2', 'find_3', 'gate_3', 'scene_climax'])
    const at = (id: string) => gd.scenes.find(s => s.id === id)!
    expect(at('page_1_2').puzzle).toBeDefined()
    expect(at('junction_1').choices!.map(c => c.nextSceneId)).toEqual(['find_1', 'gate_1'])
    expect(at('junction_2').choices!.map(c => c.nextSceneId)).toEqual(['gate_3', 'find_2', 'gate_2'])
    for (const k of [1, 2, 3]) {
      const key = at('find_' + k)
      expect(key.puzzle).toBeDefined()
      expect(key.nextSceneId).toBe(k === 1 ? 'junction_1' : 'junction_2')
      const [unlock, back] = at('gate_' + k).choices!
      expect(unlock.requiredItemIds).toEqual([key.collectableItem!.id])
      expect(unlock.nextSceneId).toBe(['page_2_1', 'find_3', 'scene_climax'][k - 1])
      expect(back.nextSceneId).toBe(key.nextSceneId)
    }
    expect(at('scene_climax').puzzle?.type).toBe('finalQuiz')
    expect(validateHubStructure(gd, 3).hub?.sections?.map(s => s.paths.length)).toEqual([2, 3])
    checkAllExits(gd)
  })

  it('varies section sizes, pacing and the position of the exit', () => {
    const a = planBranches(17, prefs(3), () => 0)!
    const b = planBranches(17, prefs(3), () => .99)!
    const hubs = (plan: BranchPlan) => plan.flatMap(p => p.kind === 'hub' ? [p.destinations] : [])
    expect(hubs(a).map(d => d.length)).toEqual([3, 2])
    expect(hubs(planBranches(14, prefs(4), () => 0)!).map(d => d.length)).toEqual([4, 2])
    expect(hubs(planBranches(14, prefs(4), () => .99)!).map(d => d.length)).toEqual([2, 4])
    expect(planBranches(9, prefs(1), () => .99)!.some(p => p.id.startsWith('path_'))).toBe(true)
    expect(hubs(b).map(d => d.length)).toEqual([2, 3])
    expect(a.findIndex(p => p.kind === 'hub')).not.toBe(b.findIndex(p => p.kind === 'hub'))
    expect(hubs(planBranches(9, prefs(1), () => 0)!)[0][0]).toBe('gate_1')
    expect(hubs(planBranches(9, prefs(1), () => .99)!)[0][1]).toBe('gate_1')
  })

  it('requires all pages for every supported key count and length', () => {
    for (let k = 1; k <= 5; k++) {
      for (let length = minimumBranchLength(prefs(k)); length <= 20; length++) {
        for (const draw of [0, .4, .99]) {
          const plan = planBranches(length, prefs(k), () => draw)!
          expect(plan.length).toBe(length)
          const gd = build(plan, k)
          expect(checkNewLesson({ questLength: length, puzzlePreferences: prefs(k) }, gd)).toBeUndefined()
          const result = validateHubStructure(gd, k)
          expect(result.errors).toEqual([])
          assertPlayableForRelease({ ...gd, genMeta: { hub: result.hub } })
          checkAllExits(gd)
        }
      }
    }
  })

  it('rejects an extra optional leg with a single key, even if reachable', () => {
    const gd = build(planBranches(8, prefs(1))!, 1)
    gd.scenes.splice(-1, 0, { id: 'optional', title: 'תחנה', nextSceneId: 'junction_1' })
    gd.scenes.find(s => s.id === 'junction_1')!.choices!.push({ id: 'extra', text: 'עוד דרך', nextSceneId: 'optional' })
    expect(validateHubStructure(gd, 1).ok).toBe(false)
  })

  it('rejects a shortcut, a cross-section key, duplicate lock IDs and a wrong return', () => {
    for (const change of [
      (g: GameData) => { g.scenes[5].choices![0].nextSceneId = 'junction_2' },
      (g: GameData) => { g.scenes[10].choices![0].requiredItemIds = ['key_1'] },
      (g: GameData) => { g.scenes[10].choices![0].id = g.scenes[5].choices![0].id },
      (g: GameData) => { g.scenes[10].choices![1].nextSceneId = 'junction_1' },
      (g: GameData) => { g.scenes[8].choices![0].nextSceneId = 'scene_climax' },
      (g: GameData) => { g.scenes[1].nextSceneId = 'scene_climax' },
    ]) {
      const gd = build(makePlan(), 3)
      change(gd)
      expect(validateHubStructure(gd, 3).ok).toBe(false)
    }
  })

  it('rejects partial output and never loses a requested puzzle or key', () => {
    const p = makePlan()
    const raw = story(p)
    delete raw.scenes[4].collectableItem
    expect(bindBranchPlan(raw, p)).toHaveProperty('error')
    const noQuiz = story(p)
    delete noQuiz.scenes.at(-1)!.puzzle
    expect(bindBranchPlan(noQuiz, p)).toHaveProperty('error')
    raw.scenes.pop()
    expect(bindBranchPlan(raw, p)).toHaveProperty('error')
  })

  it('embeds exactly the same plan used for assembly and leaves linear lessons alone', () => {
    const base = { title: 'מים', curriculum: 'מחזור המים', questLength: 14 }
    const { branchPlan, user } = buildQuestPrompt({ ...base, puzzlePreferences: prefs(3) })
    for (const step of branchPlan!) expect(user).toContain(step.id + ' |')
    expect(user).not.toContain('סצנת צומת מרכזית')
    expect(buildQuestPrompt(base).branchPlan).toBeUndefined()
    expect(planBranches(8, { types: { itemUsage: true } })?.filter(p => p.kind === 'key')).toHaveLength(1)
  })

  it('keeps the form and payload in sync when keys are toggled or puzzle counts exceed capacity', () => {
    expect(lessonLengthSettings(7, prefs(3))).toEqual({ min: 12, max: 20, value: 12 })
    expect(lessonLengthSettings(14, prefs(3)).value).toBe(14)
    expect(lessonLengthSettings(7, prefs(5)).value).toBe(18)
    expect(lessonLengthSettings(18).value).toBe(15)
    const many = lessonLengthSettings(8, {
      types: { itemUsage: true, memory: true, trueFalse: true }, counts: { itemUsage: 5, memory: 8, trueFalse: 8 },
    })
    expect(many.min).toBeGreaterThan(many.max)
  })

  it('uses narrative doorAction/unlockText from scene level or choices fallback', () => {
    const plan = planBranches(9, prefs(1), () => 0.99)!
    const topLevel = story(plan)
    const doorTop = topLevel.scenes.find(s => s.id === 'gate_1')! as Record<string, unknown>
    doorTop.doorAction = 'הצגת החותם לשומר'
    doorTop.unlockText = 'השומר מהנהן ופותח את השער.'
    const boundTop = bindBranchPlan(topLevel, plan)
    if ('error' in boundTop) throw new Error(boundTop.error)
    const gateTop = (boundTop.data.scenes as Record<string, unknown>[]).find(s => s.id === 'gate_1')!
    expect((gateTop.choices as { text: string; unlockText?: string }[])[0]).toMatchObject({
      text: 'הצגת החותם לשומר',
      unlockText: 'השומר מהנהן ופותח את השער.',
    })
    expect(gateTop).not.toHaveProperty('doorAction')
    expect(gateTop).not.toHaveProperty('unlockText')

    const fromChoice = story(plan)
    const doorChoice = fromChoice.scenes.find(s => s.id === 'gate_1')! as Record<string, unknown>
    doorChoice.choices = [
      { id: 'c1', text: 'הפעלת הגנרטור', requiredItemIds: ['key_1'], unlockText: 'האורות נדלקים והדלת נפתחת.' },
    ]
    const boundChoice = bindBranchPlan(fromChoice, plan)
    if ('error' in boundChoice) throw new Error(boundChoice.error)
    const gateChoice = (boundChoice.data.scenes as Record<string, unknown>[]).find(s => s.id === 'gate_1')!
    expect((gateChoice.choices as { text: string; unlockText?: string }[])[0]).toMatchObject({
      text: 'הפעלת הגנרטור',
      unlockText: 'האורות נדלקים והדלת נפתחת.',
    })
  })

  it('redirects missed reachable stations & key paths, while never blocking finish on disconnected or impossible-key scenes', () => {
    const withBroken = {
      entrySceneId: 'lab',
      scenes: [
        { id: 'lab', title: 'פתיחה', nextSceneId: 'hub' },
        {
          id: 'hub',
          title: 'צומת',
          choices: [
            { text: 'שביל המפתח', nextSceneId: 'key_room' },
            { text: 'דלת השער', nextSceneId: 'door' },
            { text: 'דלת בלתי פתירה', nextSceneId: 'impossible_door' },
            { text: 'קיצור לשיא', nextSceneId: 'climax' },
          ],
        },
        { id: 'key_room', title: 'חדר המפתח', collectableItem: { id: 'k1' }, nextSceneId: 'hub' },
        {
          id: 'door',
          title: 'שער',
          choices: [
            { text: 'פתיחה', requiredItemIds: ['k1'], nextSceneId: 'behind_door' },
            { text: 'חזרה', nextSceneId: 'hub' },
          ],
        },
        { id: 'behind_door', title: 'מאחורי השער', nextSceneId: 'climax' },
        {
          id: 'impossible_door',
          title: 'דלת תקועה',
          choices: [
            { text: 'מפתח לא קיים', requiredItemIds: ['missing_key'], nextSceneId: 'behind_impossible' },
            { text: 'חזרה', nextSceneId: 'hub' },
          ],
        },
        { id: 'behind_impossible', title: 'חדר בלתי נגיש' },
        { id: 'orphan', title: 'סצנה מנותקת' },
        { id: 'climax', title: 'שיא' },
      ],
    }

    const r = analyzeReachability(withBroken)
    expect(r.reachable.has('key_room')).toBe(true)
    expect(r.reachable.has('behind_door')).toBe(true)
    expect(r.reachable.has('behind_impossible')).toBe(false)
    expect(r.reachable.has('orphan')).toBe(false)
    expect(r.unreachable.map(s => s.id)).toEqual(['behind_impossible', 'orphan'])

    // Student jumped to climax without key_room or behind_door → points to the open key path first
    expect(findMissedStation(withBroken, ['lab', 'hub', 'door', 'impossible_door', 'climax'], [])).toEqual({
      sourceId: 'hub',
      targetLabel: 'שביל המפתח',
    })

    const visited = ['lab', 'hub', 'key_room', 'door', 'impossible_door', 'climax']
    expect(findMissedStation(withBroken, visited, [])?.sourceId).toBe('key_room')
    expect(findMissedStation(withBroken, visited, ['k1'])?.sourceId).toBe('door')

    // Student visited every reachable scene, leaving only disconnected + impossible-key rooms → finish allowed!
    expect(
      findMissedStation(
        withBroken,
        ['lab', 'hub', 'key_room', 'door', 'behind_door', 'impossible_door', 'climax'],
        ['k1'],
      ),
    ).toBeNull()
  })
})

describe('linear navigation in edited lessons', () => {
  it('follows links and stops once for all 24 storage orders', () => {
    function permutations<T>(xs: T[]): T[][] {
      return xs.length ? xs.flatMap(x => permutations(xs.filter(y => y !== x)).map(rest => [x, ...rest])) : [[]]
    }
    const chain = ['a', 'b', 'c', 'd'].map((id, i, ids) => ({ id, nextSceneId: ids[i + 1] }))
    const orders = permutations(chain)
    expect(orders).toHaveLength(24)
    for (const order of orders) {
      const seen: string[] = []
      for (const [i, current] of chain.entries()) {
        seen.push(current.id)
        expect(linearSuccessor(order, current, seen)).toBe(chain[i + 1])
      }
    }
  })
  it('repairs missing links without entering a lock or looping', () => {
    const a = { id: 'a' }
    const b = { id: 'b', nextSceneId: 'a' }
    expect(linearSuccessor([a, b], a, ['a'])).toBe(b)
    expect(linearSuccessor([a, b], b, ['a', 'b'])).toBeUndefined()
    const locked = { id: 'c', requiresItemId: 'lost' }
    expect(linearSuccessor([a, locked], a, ['a'])).toBeUndefined()
  })
})

describe('branch review safeguards', () => {
  it('recovers a lost key before directing a returning player to a locked exit', () => {
    const data = { entrySceneId: 'hub', scenes: [
      { id: 'hub', choices: [{ nextSceneId: 'key' }, { nextSceneId: 'end', requiredItemIds: ['seal'] }] },
      { id: 'key', collectableItem: { id: 'seal' }, nextSceneId: 'hub' },
      { id: 'end' }, { id: 'orphan' },
    ] }
    expect(findMissedStation(data, ['hub', 'key'], [])?.sourceId).toBe('key')
    expect(findMissedStation(data, ['hub', 'key'], ['seal'])?.sourceId).toBe('hub')
    expect(findMissedStation(data, ['hub', 'key', 'end'], ['seal'])).toBeNull()
  })

  it('keeps a neighbouring reading-page challenge with its context and rejects moves to mandatory stations', () => {
    const plan = makePlan()
    const raw = story(plan)
    const puzzle = raw.scenes[2].puzzle!
    expect(puzzle.type).toBe('tileSwap')
    raw.scenes[1].narrative = 'הסבר לחידה'
    raw.scenes[1].puzzle = puzzle
    delete raw.scenes[2].puzzle
    const bound = bindBranchPlan(raw, plan)
    if ('error' in bound) throw new Error(bound.error)
    expect((bound.data.scenes as GameData['scenes'])[1]).toMatchObject({ narrative: 'הסבר לחידה', puzzle })
    expect(validateGameData(bound.data, 3).ok).toBe(true)
    delete raw.scenes[1].puzzle
    raw.scenes[3].puzzle = puzzle
    expect(bindBranchPlan(raw, plan)).toHaveProperty('error')
    raw.scenes[2].puzzle = puzzle
    expect(bindBranchPlan(raw, plan)).toHaveProperty('error')
  })

  it('requests just one missing challenge and ignores unrelated model output', async () => {
    const plan = makePlan()
    const raw = story(plan)
    const key = raw.scenes[4]
    const puzzle = key.puzzle!
    delete key.puzzle
    const result = await recoverBranchPuzzle(raw, plan, async (sceneId, type, context) => {
      expect(sceneId).toBe(key.id)
      expect(type).toBe(puzzle.type)
      expect(context).toContain(key.narrative)
      return { sceneId, puzzle, nextSceneId: 'skip', collectableItem: null }
    })
    expect(result).toEqual(story(plan))
    expect(bindBranchPlan(result, plan)).toHaveProperty('data')
    expect(await recoverBranchPuzzle(raw, plan, async () => ({ sceneId: 'wrong', puzzle }))).toBe(raw)
    expect(await recoverBranchPuzzle(raw, plan, async sceneId => ({ sceneId, puzzle: { type: 'wrong', question: '?' } }))).toBe(raw)
    delete raw.scenes[2].puzzle
    expect(await recoverBranchPuzzle(raw, plan, async () => { throw Error('unneeded call') })).toBe(raw)
  })

  it('selects the matching legacy lock and gives consistent prompt instructions', () => {
    expect(GENERATION_SYSTEM).toContain('"doorAction"')
    expect(GENERATION_SYSTEM).not.toContain('"nav_b"')
    expect(GENERATION_SYSTEM).not.toContain('או על הבחירה הנעולה')
    const plan = makePlan()
    const raw = story(plan)
    Object.assign(raw.scenes[5], { choices: [
      { text: 'שגוי', requiredItemIds: ['key_2'], unlockText: 'אחר' },
      { text: 'הצגת חותם', requiredItemIds: ['key_1'], unlockText: 'השומר פותח את השער' },
    ] })
    const result = bindBranchPlan(raw, plan)
    if ('error' in result) throw new Error(result.error)
    expect((result.data.scenes as GameData['scenes'])[5].choices![0])
      .toMatchObject({ text: 'הצגת חותם', unlockText: 'השומר פותח את השער' })
  })

  it('supports order-only books, ignores stale next links and rejects trapped or broken releases', () => {
    const linear = { entrySceneId: 'a', scenes: [{ id: 'a' }, { id: 'b' }] }
    expect(analyzeReachability(linear).reachable.size).toBe(2)
    expect(findMissedStation(linear, ['a'], [])?.targetLabel).toBe('b')
    assertPlayableForRelease(linear)
    const stale = { entrySceneId: 'a', scenes: [
      { id: 'a', nextSceneId: 'hidden', choices: [{ nextSceneId: 'b' }] }, { id: 'b' }, { id: 'hidden' },
    ] }
    expect(analyzeReachability(stale).unreachable.map(s => s.id)).toEqual(['hidden'])
    expect(() => assertPlayableForRelease(stale)).toThrow(/hidden/)
    for (const target of ['missing', 'b']) {
      expect(() => assertPlayableForRelease({ entrySceneId: 'a', scenes: [
        { id: 'a', choices: [{ nextSceneId: 'b' }, { nextSceneId: 'end' }] },
        { id: 'b', nextSceneId: target }, { id: 'end' },
      ] })).toThrow()
    }
  })
})
