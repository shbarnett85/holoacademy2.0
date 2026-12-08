/* POST /api/quests/:id/variant: הגרסה של תלמיד מורכבת מחלקים שנכתבים פעם אחת לכל רמה.
   · תלמיד שני באותן רמות מקבל את אותה גרסה, בלי קריאה למודל ובלי חיוב.
   · התקרה היומית מחויבת רק על מה שנכתב בפועל; כשהיא מלאה, תלמיד שכל החלקים שלו כבר נכתבו עדיין מקבל גרסה.
   אין מודל ואין מסד: הכתיבה, הניקוד, Supabase, ההרשאה והפרופיל מוחלפים. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  const state = {
    quest: null as Record<string, unknown> | null,
    profiles: {} as Record<string, { textLevel: number; perPuzzleLevel: Record<string, number> }>,
    saved: [] as Record<string, unknown>[],
    ledger: [] as Record<string, unknown>[],
  }
  const client = {
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          single: async () => (table === 'quests' && state.quest ? { data: state.quest, error: null } : { data: null, error: { message: 'x' } }),
          maybeSingle: async () => {
            if (table === 'class_members') return { data: { class_id: 'c-1' }, error: null }
            if (table === 'classes') return { data: { id: 'c-1', school_id: 'sch-1', grade_label: 'ו׳1' }, error: null }
            return { data: null, error: null }
          },
        }),
      }),
      upsert: async (row: Record<string, unknown>) => { if (table === 'quest_variants') state.saved.push(row); return { error: null } },
      insert: async (row: Record<string, unknown>) => { if (table === 'gen_log') state.ledger.push(row); return { error: null } },
    }),
  }
  return { state, client }
})

vi.mock('../lib/supabase.js', () => ({ supabaseAdmin: h.client, supabaseAnon: {} }))
vi.mock('../middleware/staffAuth.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  requireStaff: (req: { staff?: unknown }, _res: unknown, next: () => void) => { req.staff = { userId: 'u-1', role: 'teacher', schoolId: 'sch-1' }; next() },
  requireCanShare: (_req: unknown, _res: unknown, next: () => void) => next(),
  ensureOwner: async () => {},
  isDemoGuest: () => false,
}))
vi.mock('../lib/activeColumn.js', async (orig) => ({ ...(await orig<Record<string, unknown>>()), hasQuestVariants: vi.fn(async () => true) }))
vi.mock('../lib/authz.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  loadViewer: vi.fn(async () => ({ userId: 'u-1', role: 'teacher', schoolId: 'sch-1', homeroomIds: new Set(['c-1']), subjectClasses: new Map(), adminSchoolIds: new Set() })),
  canAssignToClass: vi.fn((_v: unknown, cls: { id: string }) => cls.id === 'c-1'),
}))
vi.mock('../lib/profileCalibration.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  loadEffectiveProfile: vi.fn(async (studentId: string) => ({ profile: h.state.profiles[studentId], source: 'subject' })),
}))

import { startApp } from '../test-utils/httpHarness.js'
import { questsRouter } from './quests.js'
import { PAID_COST, resetPaidBudgetForTests, variantUnits } from '../lib/paidBudget.js'
import { resetVariantShareForTests } from '../lib/variantShare.js'
import { storyTextOf, type PuzzleJob, type PuzzlePart, type TextPart } from '../lib/questVariants.js'
import type { GameData } from '../lib/questSchemas.js'

const STUDENT = (n: number): string => `00000000-0000-4000-8000-00000000000${n}`
const LESSON = {
  entrySceneId: 's1', readingScale: 10,
  scenes: [
    { id: 's1', title: 'פתיחה', narrative: 'הגענו אל המעבדה.', nextSceneId: 's2' },
    { id: 's2', title: 'תפזורת', narrative: 'מצאנו לוח ישן.', nextSceneId: null, puzzle: { type: 'wordSearch', question: 'מצאו את המילים', words: ['מים', 'ענן', 'גשם'], difficulty: 10 } },
  ],
}

const buildText = vi.fn(async (base: GameData, level: number): Promise<TextPart | null> =>
  Object.fromEntries(Object.entries(storyTextOf(base)).map(([k, v]) => [k, `${v} (רמה ${level})`])))
const buildPuzzles = vi.fn(async (_base: GameData, jobs: PuzzleJob[]): Promise<Map<string, PuzzlePart>> =>
  new Map(jobs.map((j) => [j.sceneId, { type: j.type, question: `תפזורת ברמה ${j.level}`, words: ['מים', 'ענן', 'גשם', 'ברד'], difficulty: j.level }])))

let base = ''
let close: () => Promise<void> = async () => {}
beforeAll(async () => {
  const app = await startApp((a) => { a.use('/api/quests', questsRouter) })
  base = app.base
  close = app.close
})
afterAll(async () => { await close() })
afterEach(() => { delete process.env.BUDGET_STAFF_DAILY_AGOROT })
beforeEach(() => {
  resetPaidBudgetForTests()
  buildText.mockClear()
  buildPuzzles.mockClear()
  resetVariantShareForTests({ buildText, buildPuzzles })
  h.state.quest = { id: 'q-1', created_by: 'u-1', subject_id: null, game_data: JSON.parse(JSON.stringify(LESSON)) }
  h.state.saved = []
  h.state.ledger = []
  h.state.profiles = {
    [STUDENT(1)]: { textLevel: 12, perPuzzleLevel: { wordSearch: 13 } },
    [STUDENT(2)]: { textLevel: 12, perPuzzleLevel: { wordSearch: 13 } },
    [STUDENT(3)]: { textLevel: 14, perPuzzleLevel: { wordSearch: 13 } },
    [STUDENT(4)]: { textLevel: 10, perPuzzleLevel: { wordSearch: 10 } },
  }
})

const variant = async (n: number): Promise<{ status: number; json: Record<string, unknown> }> => {
  const r = await fetch(`${base}/api/quests/q-1/variant`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ studentId: STUDENT(n) }) })
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> }
}
const FIRST_COST = variantUnits({ text: true, puzzles: 1 }) * PAID_COST.variant

describe('POST /api/quests/:id/variant', () => {
  it('שני תלמידים באותן רמות: הראשון מחויב על מה שנכתב, השני מקבל את אותה גרסה בלי מודל ובלי חיוב', async () => {
    const a = await variant(1)
    expect(a.status).toBe(200)
    expect(a.json).toMatchObject({ ok: true, persisted: true, made: { text: true, puzzles: 1 }, shared: { text: false, puzzles: 0 } })
    await vi.waitFor(() => expect(h.state.ledger).toHaveLength(1))
    expect(h.state.ledger[0]).toMatchObject({ event: 'variant', actor_type: 'staff', actor_id: 'u-1', quest_id: 'q-1', est_cost_agorot: FIRST_COST })

    const b = await variant(2)
    expect(b.status).toBe(200)
    expect(b.json).toMatchObject({ made: { text: false, puzzles: 0 }, shared: { text: true, puzzles: 1 } })
    expect(b.json.variantGameData).toEqual(a.json.variantGameData)
    expect(buildText).toHaveBeenCalledTimes(1)
    expect(buildPuzzles).toHaveBeenCalledTimes(1)
    await new Promise((r) => setTimeout(r, 30))
    expect(h.state.ledger).toHaveLength(1)

    /* שתי השורות נשמרות, וכל אחת רושמת אילו חלקים היא מחזיקה */
    expect(h.state.saved.map((r) => r.student_id)).toEqual([STUDENT(1), STUDENT(2)])
    const snap = h.state.saved[0].profile_snapshot as { textLevel: number; parts: { v: number; text: string; puzzles: Record<string, string> } }
    expect(snap.textLevel).toBe(12)
    expect(snap.parts.v).toBe(1)
    expect(snap.parts.text).toMatch(/\|12$/)
    expect(snap.parts.puzzles.s2).toMatch(/\|wordSearch\|13$/)
    expect(h.state.saved[1].profile_snapshot).toEqual(h.state.saved[0].profile_snapshot)
  })

  it('תלמיד ברמה של השיעור: הגרסה היא השיעור עצמו, בלי מודל ובלי חיוב', async () => {
    const r = await variant(4)
    expect(r.status).toBe(200)
    expect(r.json.variantGameData).toEqual(LESSON)
    expect(buildText).not.toHaveBeenCalled()
    expect(buildPuzzles).not.toHaveBeenCalled()
    await new Promise((res) => setTimeout(res, 30))
    expect(h.state.ledger).toHaveLength(0)
    expect(h.state.saved).toHaveLength(1)
  })

  it('התקרה היומית מלאה: תלמיד שהחלקים שלו כבר נכתבו מקבל גרסה; תלמיד שצריך כתיבה חדשה נדחה ב-429, והחלק נשאר פנוי', async () => {
    process.env.BUDGET_STAFF_DAILY_AGOROT = String(FIRST_COST) /* מקום לתלמיד הראשון בדיוק */
    expect((await variant(1)).status).toBe(200)
    expect((await variant(2)).status).toBe(200)

    const c = await variant(3) /* רמת טקסט אחרת: צריך טקסט חדש */
    expect(c.status).toBe(429)
    expect(c.json.code).toBe('DAILY_LIMIT')
    expect(buildText).toHaveBeenCalledTimes(1)
    expect(h.state.saved).toHaveLength(2)

    delete process.env.BUDGET_STAFF_DAILY_AGOROT
    const again = await variant(3)
    expect(again.status).toBe(200)
    expect(again.json).toMatchObject({ made: { text: true, puzzles: 0 }, shared: { text: false, puzzles: 1 } })
    expect(buildText).toHaveBeenCalledTimes(2)
  })

  it('studentId חסר → 400; שיעור לא קיים → 404', async () => {
    const r = await fetch(`${base}/api/quests/q-1/variant`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    expect(r.status).toBe(400)
    h.state.quest = null
    expect((await variant(1)).status).toBe(404)
  })
})
