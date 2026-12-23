/* שיתוף של חלקי הגרסאות האישיות (lib/variantShare.ts): כל חלק נכתב פעם אחת לכל רמה ומשותף בין התלמידים.
   אין מודל ואין מסד: הכתיבה, הניקוד והאחסון מוחלפים. */
import { describe, expect, it, vi } from 'vitest'

vi.mock('./supabase.js', () => ({ supabaseAdmin: {}, supabaseAnon: {} }))

import { createVariantShare, partsRecordOf, type VariantPartsRecord, type VariantStore } from './variantShare.js'
import { storyTextOf, type PuzzleJob, type PuzzlePart, type TextPart, type VariantLevels } from './questVariants.js'
import type { GameData } from './questSchemas.js'

const Q = 'q-1'

/* שיעור שנכתב ברמה 10: תפזורת, פאזל תמונה ושאלה */
const lesson = (edit: (scenes: Record<string, unknown>[]) => void = () => {}): GameData => {
  const scenes: Record<string, unknown>[] = [
    { id: 's1', title: 'פתיחה', narrative: 'הגענו אל המעבדה.', drHoloDialog: 'ברוכים הבאים.', nextSceneId: 's2' },
    { id: 's2', title: 'תפזורת', narrative: 'מצאנו לוח ישן.', nextSceneId: 's3', puzzle: { type: 'wordSearch', question: 'מצאו את המילים', words: ['מים', 'ענן', 'גשם'], difficulty: 10 } },
    { id: 's3', title: 'תמונה', narrative: 'התמונה התפרקה.', imageUrl: 'https://img/3.jpg', nextSceneId: 's4', puzzle: { type: 'tileSwap', question: 'סדרו את התמונה', difficulty: 10 } },
    {
      id: 's4', title: 'שאלה', narrative: 'נשארה שאלה אחת.', nextSceneId: null,
      puzzle: {
        type: 'multipleChoice', question: 'מה יורד מהענן?', difficulty: 10,
        choices: [{ id: 'a', text: 'גשם', isCorrect: true }, { id: 'b', text: 'חול', isCorrect: false }, { id: 'c', text: 'אבן', isCorrect: false }],
        explanationCorrect: 'נכון.', explanationIncorrect: 'לא.',
      },
    },
  ]
  edit(scenes)
  return { entrySceneId: 's1', readingScale: 10, scenes, endingGood: { narrative: 'הסיפור נסגר.' }, endingBad: { narrative: 'הסיפור נשאר פתוח.' } } as unknown as GameData
}

/* רמות של תלמיד: טקסט, תפזורת, ובלי ציון אחר: שאלה ופאזל תמונה ברמה של השיעור */
const lv = (textLevel: number, wordSearch: number, more: Record<string, number> = {}): VariantLevels =>
  ({ textLevel, perPuzzleLevel: { wordSearch, multipleChoice: 10, tileSwap: 10, ...more }, moralLevel: 10 })

const point = (s: string): string => s.replace(/[א-ת]/g, (c) => c + 'ְ')
const hasPoints = (s: unknown): boolean => /ְ/.test(String(s))

function fakes() {
  let n = 0
  const buildText = vi.fn(async (base: GameData, level: number): Promise<TextPart | null> => {
    const id = ++n
    return Object.fromEntries(Object.entries(storyTextOf(base)).map(([k, v]) => [k, `${v} (טקסט ברמה ${level}, כתיבה ${id})`]))
  })
  const buildPuzzles = vi.fn(async (_base: GameData, jobs: PuzzleJob[]): Promise<Map<string, PuzzlePart>> => {
    const id = ++n
    // A level-specific rewrite still needs the original playable fields.
    return new Map(jobs.map((j) => [j.sceneId, { ..._base.scenes.find(s => s.id === j.sceneId)?.puzzle, type: j.type, question: `אתגר ברמה ${j.level}, כתיבה ${id}`, difficulty: j.level }]))
  })
  const niqqudText = vi.fn(async (part: TextPart): Promise<TextPart> => Object.fromEntries(Object.entries(part).map(([k, v]) => [k, point(v)])))
  const niqqudPuzzle = vi.fn(async (p: PuzzlePart): Promise<PuzzlePart> => ({ ...p, question: point(String(p.question)) }))
  return { buildText, buildPuzzles, niqqudText, niqqudPuzzle }
}

type Share = ReturnType<typeof createVariantShare>
const build = async (share: Share, base: GameData, levels: VariantLevels) => {
  const job = await share.prepare(Q, base, levels)
  return { toMake: job.toMake, out: await job.run() }
}
const sceneOf = (gd: GameData, id: string) => (gd.scenes as unknown as { id: string; narrative?: string; imageUrl?: string; puzzle?: Record<string, unknown> }[]).find((s) => s.id === id)!
const askedLevels = (f: ReturnType<typeof fakes>): string[] => f.buildPuzzles.mock.calls.flatMap(([, jobs]) => jobs.map((j) => `${j.sceneId}@${j.level}`))

describe('כל חלק נכתב פעם אחת לכל רמה', () => {
  it('ארבעה תלמידים בשתי רמות טקסט ושתי רמות תפזורת: שני טקסטים ושתי תפזורות, לא ארבעה מכל אחד', async () => {
    const f = fakes()
    const share = createVariantShare(f)
    const base = lesson()
    const a = await build(share, base, lv(5, 6))
    const b = await build(share, base, lv(6, 5))
    const c = await build(share, base, lv(5, 5))
    const d = await build(share, base, lv(6, 6))

    expect(f.buildText.mock.calls.map(([, level]) => level)).toEqual([5, 6])
    expect(askedLevels(f)).toEqual(['s2@6', 's2@5'])
    expect(a.toMake).toEqual({ text: true, puzzles: 1 })
    expect(b.toMake).toEqual({ text: true, puzzles: 1 })
    /* התלמיד השלישי והרביעי מורכבים כולם מחלקים שכבר נכתבו */
    expect(c.toMake).toEqual({ text: false, puzzles: 0 })
    expect(d.toMake).toEqual({ text: false, puzzles: 0 })
    expect(c.out.made).toEqual({ text: false, puzzles: 0 })
    expect(c.out.shared).toEqual({ text: true, puzzles: 1 })

    /* אותה רמת טקסט = אותו טקסט; אותה רמת תפזורת = אותה תפזורת */
    expect(storyTextOf(c.out.gameData)).toEqual(storyTextOf(a.out.gameData))
    expect(storyTextOf(d.out.gameData)).toEqual(storyTextOf(b.out.gameData))
    expect(sceneOf(c.out.gameData, 's2').puzzle).toEqual(sceneOf(b.out.gameData, 's2').puzzle)
    expect(sceneOf(d.out.gameData, 's2').puzzle).toEqual(sceneOf(a.out.gameData, 's2').puzzle)
    expect(storyTextOf(a.out.gameData)).not.toEqual(storyTextOf(b.out.gameData))
    expect(sceneOf(a.out.gameData, 's2').puzzle?.difficulty).toBe(6)
    expect(sceneOf(b.out.gameData, 's2').puzzle?.difficulty).toBe(5)
    expect((c.out.gameData as unknown as { readingScale: number }).readingScale).toBe(5)
  })

  it('תלמיד שני באותן רמות מקבל בדיוק את אותה גרסה, בלי שום כתיבה', async () => {
    const f = fakes()
    const share = createVariantShare(f)
    const base = lesson()
    const a = await build(share, base, lv(12, 13))
    const b = await build(share, base, lv(12, 13))
    expect(b.out.gameData).toEqual(a.out.gameData)
    expect(b.out.parts).toEqual(a.out.parts)
    expect(f.buildText).toHaveBeenCalledTimes(1)
    expect(f.buildPuzzles).toHaveBeenCalledTimes(1)
    expect(f.niqqudText).not.toHaveBeenCalled() /* רמת טקסט 12: בלי ניקוד */
  })

  it('רמה ששווה לרמה של השיעור: משמש החלק של השיעור עצמו, בלי כתיבה', async () => {
    const f = fakes()
    const share = createVariantShare(f)
    const base = lesson()
    const { toMake, out } = await build(share, base, lv(10, 10))
    expect(toMake).toEqual({ text: false, puzzles: 0 })
    expect(f.buildText).not.toHaveBeenCalled()
    expect(f.buildPuzzles).not.toHaveBeenCalled()
    expect(out.gameData).toEqual(base)
    expect(out.parts).toEqual({ v: 1, text: null, puzzles: {} })
    expect(out.shared).toEqual({ text: false, puzzles: 0 })
  })

  it('רק מה שחסר נכתב: טקסט ברמת השיעור ושאלה ברמה אחרת = כתיבה של השאלה בלבד', async () => {
    const f = fakes()
    const share = createVariantShare(f)
    const { toMake, out } = await build(share, lesson(), lv(10, 10, { multipleChoice: 13 }))
    expect(toMake).toEqual({ text: false, puzzles: 1 })
    expect(askedLevels(f)).toEqual(['s4@13'])
    expect(out.parts.text).toBeNull()
    expect(Object.keys(out.parts.puzzles)).toEqual(['s4'])
  })

  it('פאזל התמונה לא נכתב אף פעם: רק רמת הקושי שלו משתנה, והתמונה נשארת', async () => {
    const f = fakes()
    const share = createVariantShare(f)
    const { out } = await build(share, lesson(), lv(10, 10, { tileSwap: 14 }))
    expect(f.buildPuzzles).not.toHaveBeenCalled()
    const s3 = sceneOf(out.gameData, 's3')
    expect(s3.puzzle).toMatchObject({ type: 'tileSwap', question: 'סדרו את התמונה', difficulty: 14 })
    expect(s3.imageUrl).toBe('https://img/3.jpg')
  })

  it('השיעור עצמו לא משתנה', async () => {
    const f = fakes()
    const base = lesson()
    const before = JSON.stringify(base)
    await build(createVariantShare(f), base, lv(5, 6, { multipleChoice: 7, tileSwap: 3 }))
    expect(JSON.stringify(base)).toBe(before)
  })
})

describe('מורה שערך את השיעור', () => {
  it('טקסט שהשתנה: הטקסט נכתב מחדש, והאתגר שלא השתנה נשאר משותף', async () => {
    const f = fakes()
    const share = createVariantShare(f)
    await build(share, lesson(), lv(12, 13))
    const edited = lesson((s) => { s[0].narrative = 'הגענו אל המעבדה החדשה.' })
    const { toMake } = await build(share, edited, lv(12, 13))
    expect(toMake).toEqual({ text: true, puzzles: 0 })
    expect(f.buildText).toHaveBeenCalledTimes(2)
    expect(f.buildPuzzles).toHaveBeenCalledTimes(1)
  })

  it('אתגר שהשתנה: רק הוא נכתב מחדש', async () => {
    const f = fakes()
    const share = createVariantShare(f)
    await build(share, lesson(), lv(12, 13))
    const edited = lesson((s) => { (s[1].puzzle as { words: string[] }).words = ['מים', 'ענן', 'ברד'] })
    const { toMake } = await build(share, edited, lv(12, 13))
    expect(toMake).toEqual({ text: false, puzzles: 1 })
  })
})

describe('שתי בקשות במקביל', () => {
  it('אותו חלק לא נכתב פעמיים: השנייה מחכה לראשונה ומקבלת את אותה גרסה', async () => {
    const f = fakes()
    const share = createVariantShare(f)
    const base = lesson()
    const a = await share.prepare(Q, base, lv(12, 13))
    const b = await share.prepare(Q, base, lv(12, 13))
    expect(a.toMake).toEqual({ text: true, puzzles: 1 })
    expect(b.toMake).toEqual({ text: false, puzzles: 0 })
    const [ra, rb] = await Promise.all([a.run(), b.run()])
    expect(f.buildText).toHaveBeenCalledTimes(1)
    expect(f.buildPuzzles).toHaveBeenCalledTimes(1)
    expect(rb.gameData).toEqual(ra.gameData)
    expect(ra.made).toEqual({ text: true, puzzles: 1 })
    expect(rb.shared).toEqual({ text: true, puzzles: 1 })
  })

  it('הראשונה ויתרה (התקרה היומית מלאה): השנייה ממשיכה עם השיעור כמו שהוא, והחלק נשאר פנוי לבקשה הבאה', async () => {
    const f = fakes()
    const share = createVariantShare(f)
    const base = lesson()
    const a = await share.prepare(Q, base, lv(12, 13))
    const b = await share.prepare(Q, base, lv(12, 13))
    a.release()
    const rb = await b.run()
    expect(f.buildText).not.toHaveBeenCalled()
    expect(storyTextOf(rb.gameData)).toEqual(storyTextOf(base))
    expect(rb.parts).toEqual({ v: 1, text: null, puzzles: {} })
    const c = await share.prepare(Q, base, lv(12, 13))
    expect(c.toMake).toEqual({ text: true, puzzles: 1 })
    c.release()
  })

  it('release אחרי run לא משנה דבר', async () => {
    const f = fakes()
    const share = createVariantShare(f)
    const base = lesson()
    const a = await share.prepare(Q, base, lv(12, 13))
    await a.run()
    a.release()
    expect((await build(share, base, lv(12, 13))).toMake).toEqual({ text: false, puzzles: 0 })
  })
})

describe('כתיבה שנכשלה', () => {
  it('לא נשמרת, התלמיד מקבל את החלק של השיעור, ואין ניסיון נוסף לכל תלמיד: רק אחרי המתנה', async () => {
    const f = fakes()
    let t = 1_000_000
    f.buildText.mockResolvedValueOnce(null)
    f.buildPuzzles.mockResolvedValueOnce(new Map())
    const share = createVariantShare({ ...f, now: () => t })
    const base = lesson()
    const a = await build(share, base, lv(12, 13))
    expect(storyTextOf(a.out.gameData)).toEqual(storyTextOf(base))
    expect(sceneOf(a.out.gameData, 's2').puzzle).toMatchObject({ words: ['מים', 'ענן', 'גשם'], difficulty: 13 })
    expect(a.out.parts).toEqual({ v: 1, text: null, puzzles: {} })
    expect(a.out.made).toEqual({ text: false, puzzles: 0 })

    const b = await build(share, base, lv(12, 13))
    expect(b.toMake).toEqual({ text: false, puzzles: 0 })
    expect(f.buildText).toHaveBeenCalledTimes(1)

    t += 11 * 60_000
    const c = await build(share, base, lv(12, 13))
    expect(c.toMake).toEqual({ text: true, puzzles: 1 })
    expect(c.out.made).toEqual({ text: true, puzzles: 1 })
  })

  it('כתיבה שזרקה שגיאה: כמו כישלון, והבקשה לא נופלת', async () => {
    const f = fakes()
    f.buildText.mockRejectedValueOnce(new Error('model down'))
    f.buildPuzzles.mockRejectedValueOnce(new Error('model down'))
    const log = vi.fn()
    const base = lesson()
    const { out } = await build(createVariantShare({ ...f, log }), base, lv(12, 13))
    expect(storyTextOf(out.gameData)).toEqual(storyTextOf(base))
    expect(log).toHaveBeenCalledTimes(2)
  })
})

describe('ניקוד לקוראים מתחילים (רמת טקסט 6 ומטה)', () => {
  it('הצורה המנוקדת של כל חלק נוצרת פעם אחת, גם של חלקים שנלקחו מהשיעור', async () => {
    const f = fakes()
    const share = createVariantShare(f)
    const base = lesson()
    const a = await build(share, base, lv(5, 6))
    await build(share, base, lv(5, 6))
    expect(f.niqqudText).toHaveBeenCalledTimes(1)
    /* התפזורת שנכתבה, ופאזל התמונה והשאלה של השיעור */
    expect(f.niqqudPuzzle).toHaveBeenCalledTimes(3)
    expect(hasPoints(sceneOf(a.out.gameData, 's1').narrative)).toBe(true)
    for (const id of ['s2', 's3', 's4']) expect(hasPoints(sceneOf(a.out.gameData, id).puzzle?.question)).toBe(true)
    /* רק חלקים שנכתבו נרשמים, בצורה המנוקדת שלהם */
    expect(a.out.parts.text).toMatch(/^t\|.+\|5\|n$/)
    expect(Object.keys(a.out.parts.puzzles)).toEqual(['s2'])
    expect(a.out.parts.puzzles.s2).toMatch(/\|wordSearch\|6\|n$/)
  })

  it('אותו אתגר לתלמיד שקורא בלי ניקוד: אותה כתיבה, בלי ניקוד', async () => {
    const f = fakes()
    const share = createVariantShare(f)
    const base = lesson()
    const young = await build(share, base, lv(5, 13))
    const older = await build(share, base, lv(12, 13))
    expect(f.buildPuzzles).toHaveBeenCalledTimes(1)
    const q = String(sceneOf(older.out.gameData, 's2').puzzle?.question)
    expect(hasPoints(q)).toBe(false)
    expect(point(q)).toBe(sceneOf(young.out.gameData, 's2').puzzle?.question)
    expect(older.out.parts.puzzles.s2).toMatch(/\|wordSearch\|13$/)
  })

  it('שיעור שכבר מנוקד: החלקים של השיעור לא מנוקדים שוב', async () => {
    const f = fakes()
    const base = lesson((scenes) => {
      for (const s of scenes) {
        s.narrative = point(String(s.narrative))
        if (s.drHoloDialog) s.drHoloDialog = point(String(s.drHoloDialog))
        const p = s.puzzle as Record<string, string> | undefined
        if (p) for (const k of ['question', 'explanationCorrect', 'explanationIncorrect']) if (p[k]) p[k] = point(p[k])
      }
    })
    ;(base as unknown as { readingScale: number; endingGood: { narrative: string }; endingBad: { narrative: string } }).readingScale = 5
    for (const e of ['endingGood', 'endingBad'] as const) (base as unknown as Record<string, { narrative: string }>)[e].narrative = point((base as unknown as Record<string, { narrative: string }>)[e].narrative)
    const { out } = await build(createVariantShare(f), base, lv(5, 10))
    expect(f.niqqudText).not.toHaveBeenCalled()
    expect(f.niqqudPuzzle).not.toHaveBeenCalled()
    expect(out.gameData).toEqual(base)
  })

  it('ניקוד שלא הצליח (Dicta לא זמין): התלמיד מקבל את החלק בלי ניקוד, הכתיבה נשמרת, והניקוד מנוסה שוב לתלמיד הבא', async () => {
    const f = fakes()
    f.niqqudText.mockImplementationOnce(async (part) => part)
    const share = createVariantShare(f)
    const base = lesson()
    const a = await build(share, base, lv(5, 10))
    expect(hasPoints(sceneOf(a.out.gameData, 's1').narrative)).toBe(false)
    expect(a.out.parts.text).toMatch(/\|5$/)
    const b = await build(share, base, lv(5, 10))
    expect(f.buildText).toHaveBeenCalledTimes(1)
    expect(f.niqqudText).toHaveBeenCalledTimes(2)
    expect(hasPoints(sceneOf(b.out.gameData, 's1').narrative)).toBe(true)
    expect(b.out.parts.text).toMatch(/\|5\|n$/)
  })
})

/* אחסון מדומה: השורות השמורות של התלמידים (quest_variants) */
function memoryStore() {
  const rows: { id: string; parts: VariantPartsRecord | null; gameData: GameData }[] = []
  const asked: string[][] = []
  const store: VariantStore = {
    records: vi.fn(async () => rows.map((r) => ({ id: r.id, parts: r.parts }))),
    gameData: vi.fn(async (ids: string[]) => { asked.push(ids); return rows.filter((r) => ids.includes(r.id)).map((r) => ({ id: r.id, gameData: r.gameData })) }),
  }
  const save = (id: string, out: { parts: VariantPartsRecord; gameData: GameData }) => { rows.push({ id, parts: out.parts, gameData: JSON.parse(JSON.stringify(out.gameData)) as GameData }) }
  return { rows, asked, store, save }
}

describe('אחרי הפעלה מחדש של השרת: החלקים נטענים מהגרסאות השמורות של התלמידים', () => {
  it('אותה רמה מקבלת את אותה גרסה, בלי כתיבה חדשה', async () => {
    const db = memoryStore()
    const base = lesson()
    const first = fakes()
    const a = await build(createVariantShare(first), base, lv(12, 13))
    db.save('row-a', a.out)

    const second = fakes()
    const share = createVariantShare({ ...second, store: db.store })
    const b = await build(share, base, lv(12, 13))
    expect(b.toMake).toEqual({ text: false, puzzles: 0 })
    expect(second.buildText).not.toHaveBeenCalled()
    expect(second.buildPuzzles).not.toHaveBeenCalled()
    expect(b.out.gameData).toEqual(a.out.gameData)
    expect(b.out.parts).toEqual(a.out.parts)

    /* הטעינה חד-פעמית לשיעור */
    await build(share, base, lv(12, 13))
    expect(db.store.records).toHaveBeenCalledTimes(1)
  })

  it('נטענת שורה אחת לכל חלק, ולא שורות של שיעור שנערך מאז או שורות ישנות בלי רישום', async () => {
    const db = memoryStore()
    const base = lesson()
    const f = fakes()
    const share1 = createVariantShare(f)
    db.save('row-1', (await build(share1, base, lv(12, 13))).out)
    db.save('row-2', (await build(share1, base, lv(12, 13))).out)
    db.save('row-3', (await build(share1, base, lv(14, 13))).out)
    db.rows.push({ id: 'row-old', parts: null, gameData: base })
    const before = lesson((s) => { s[0].narrative = 'נוסח קודם של הפתיחה.' })
    db.save('row-stale', (await build(createVariantShare(fakes()), before, lv(12, 10))).out)

    const share2 = createVariantShare({ ...fakes(), store: db.store })
    await build(share2, base, lv(12, 13))
    expect(db.asked).toEqual([['row-1', 'row-3']])
  })

  it('נשמרה רק הצורה המנוקדת: תלמיד בלי ניקוד מקבל את אותה כתיבה, בלי ניקוד ובלי כתיבה חדשה', async () => {
    const db = memoryStore()
    const base = lesson()
    db.save('row-young', (await build(createVariantShare(fakes()), base, lv(5, 13))).out)

    const f = fakes()
    const b = await build(createVariantShare({ ...f, store: db.store }), base, lv(12, 13))
    expect(f.buildPuzzles).not.toHaveBeenCalled()
    expect(b.toMake).toEqual({ text: true, puzzles: 0 })
    const q = String(sceneOf(b.out.gameData, 's2').puzzle?.question)
    expect(q).toContain('אתגר ברמה 13')
    expect(hasPoints(q)).toBe(false)
  })

  it('טעינה שנכשלה לא עוצרת את הבקשה, ומנוסה שוב בבקשה הבאה', async () => {
    const db = memoryStore()
    const base = lesson()
    db.save('row-a', (await build(createVariantShare(fakes()), base, lv(12, 13))).out)
    const records = vi.fn(db.store.records).mockRejectedValueOnce(new Error('db down'))
    const log = vi.fn()
    const f = fakes()
    const share = createVariantShare({ ...f, store: { ...db.store, records }, log })
    const a = await build(share, base, lv(14, 15))
    expect(a.toMake).toEqual({ text: true, puzzles: 1 })
    expect(log).toHaveBeenCalledTimes(1)
    const b = await build(share, base, lv(12, 13))
    expect(records).toHaveBeenCalledTimes(2)
    expect(b.toMake).toEqual({ text: false, puzzles: 0 })
  })
})

describe('partsRecordOf', () => {
  it('קורא רישום תקין, ומתעלם משורות ישנות או פגומות', () => {
    expect(partsRecordOf({ textLevel: 5, parts: { v: 1, text: 't|a|5', puzzles: { s2: 'p|s2|b|wordSearch|6', bad: 7 } } })).toEqual({ v: 1, text: 't|a|5', puzzles: { s2: 'p|s2|b|wordSearch|6' } })
    expect(partsRecordOf({ textLevel: 5, perPuzzleLevel: {} })).toBeNull()
    expect(partsRecordOf({ parts: { v: 2, text: 'x' } })).toBeNull()
    expect(partsRecordOf(null)).toBeNull()
  })
})


it('does not register an invalid part as a successful rewrite', async () => {
  const f = fakes()
  f.buildPuzzles.mockResolvedValueOnce(new Map([['s2', { type: 'wordSearch', question: 'ריק', words: [] }]]))
  const { out } = await build(createVariantShare(f), lesson(), lv(10, 13))
  expect(out.made.puzzles).toBe(0)
  expect(out.parts.puzzles).toEqual({})
  expect(sceneOf(out.gameData, 's2').puzzle?.words).toEqual(['מים', 'ענן', 'גשם'])
})

it('shares three reading levels and two puzzle levels across 30 concurrent students', async () => {
  const f = fakes()
  const share = createVariantShare(f)
  const base = lesson()
  const cohort = Array.from({ length: 30 }, (_, n) => lv(11 + n % 3, 14 + n % 2))
  const start = async () => Promise.all(cohort.map(level => build(share, base, level)))
  const cold = await start()
  expect(f.buildText).toHaveBeenCalledTimes(3)
  expect(askedLevels(f).sort()).toEqual(['s2@14', 's2@15'])
  const warm = await start()
  expect(f.buildText).toHaveBeenCalledTimes(3)
  expect(askedLevels(f)).toHaveLength(2)
  for (const batch of [cold, warm]) {
    expect(batch).toHaveLength(30)
    batch.forEach(({ out }, i) => {
      expect(sceneOf(out.gameData, 's1').narrative).toContain('טקסט ברמה ' + cohort[i].textLevel)
      expect(sceneOf(out.gameData, 's2').puzzle?.question).toContain('אתגר ברמה ' + cohort[i].perPuzzleLevel.wordSearch)
    })
  }
})
