/* הגהה של חלקי הגרסאות האישיות לפני שהם משותפים (lib/variantCheck.ts): טקסט מוגה מול המקור של השיעור,
   ולכל אתגר נקבע תקין / תיקון / פסילה. אין קריאה למודל: הכתיבה, ההגהה והבדיקה מוחלפות לפי תחילת הפרומפט. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  type Call = { system: string; user: string }
  const state = {
    proofs: [] as Call[], reviews: [] as Call[], textWrites: [] as Call[], puzzleWrites: [] as Call[],
    proofReplies: [] as (string | Error)[], reviewReplies: [] as (string | Error)[], textReplies: [] as string[], puzzleReplies: [] as string[],
  }
  const next = (q: (string | Error)[], fallback: string): string => {
    const r = q.shift()
    if (r instanceof Error) throw r
    return r ?? fallback
  }
  const sonnet = async (messages: { content: string }[], system?: string): Promise<string> => {
    const call = { system: system ?? '', user: messages[0].content }
    if (call.system.startsWith('אתה מגיה')) { state.proofs.push(call); return next(state.proofReplies, '{}') }
    if (call.system.startsWith('אתה בודק אתגרים')) { state.reviews.push(call); return next(state.reviewReplies, '{}') }
    if (call.system.startsWith('אתה מתאים אתגרים')) { state.puzzleWrites.push(call); return next(state.puzzleReplies, '[]') }
    state.textWrites.push(call)
    return next(state.textReplies, '{}')
  }
  return { state, sonnet }
})

vi.mock('./supabase.js', () => ({ supabaseAdmin: {}, supabaseAnon: {} }))
vi.mock('./modelRouter.js', () => ({ engineFor: () => 'claude' }))
vi.mock('./gemini.js', () => ({ callGeminiText: vi.fn(), callGeminiJSON: vi.fn(), hasGeminiKey: () => false }))
vi.mock('./dicta.js', () => ({ nakdan: async (t: string) => t }))
vi.mock('./claudeCalls.js', () => ({ callClaude: h.sonnet, callHaiku: async () => '{}' }))

import { proofreadText, reviewPuzzles, writePuzzleParts, writeTextPart } from './variantCheck.js'
import { storyTextOf, type PuzzleJob, type PuzzlePart } from './questVariants.js'
import type { GameData } from './questSchemas.js'

const lesson = (): GameData => ({
  entrySceneId: 's1', readingScale: 10,
  scenes: [
    { id: 's1', title: 'פתיחה', narrative: 'הגענו אל המעבדה הגדולה והמוארת.', drHoloDialog: 'ברוכים הבאים למעבדה.', nextSceneId: 's2' },
    { id: 's2', title: 'שאלה', narrative: 'מצאנו לוח ישן על הקיר.', nextSceneId: 's3', puzzle: { type: 'multipleChoice', question: 'מה יורד מהענן?', choices: [{ id: 'a', text: 'גשם', isCorrect: true }, { id: 'b', text: 'חול', isCorrect: false }], explanationCorrect: 'נכון.', explanationIncorrect: 'לא.', difficulty: 10 } },
    { id: 's3', title: 'היגד', narrative: 'נשאר היגד אחד.', nextSceneId: null, puzzle: { type: 'trueFalse', question: 'השמש היא כוכב.', choices: [{ id: 't', text: 'נכון', isCorrect: true }, { id: 'f', text: 'לא נכון', isCorrect: false }], difficulty: 10 } },
  ],
  endingGood: { title: 'סיום', narrative: 'הסיפור נסגר.' },
}) as unknown as GameData

beforeEach(() => {
  for (const k of ['proofs', 'reviews', 'textWrites', 'puzzleWrites', 'proofReplies', 'reviewReplies', 'textReplies', 'puzzleReplies'] as const) (h.state[k] as unknown[]) = []
})
afterEach(() => { delete process.env.VARIANT_CHECK })

describe('proofreadText: הגהה של טקסט שנכתב לרמה, מול המקור של השיעור', () => {
  const written = () => ({ ...storyTextOf(lesson()), 's:s1:narrative': 'באנו אל המעבדה הגדול.' })

  it('אין מה לתקן: הטקסט נשאר כמו שנכתב, בקריאה אחת', async () => {
    const part = written()
    expect(await proofreadText(lesson(), part, 7)).toEqual(part)
    expect(h.state.proofs).toHaveLength(1)
  })

  it('המגיה מקבל את המקור (בחלק הקבוע) ואת הנוסח שנכתב, ורק את טקסט הסיפור', async () => {
    await proofreadText(lesson(), written(), 7)
    const { system, user } = h.state.proofs[0]
    expect(system).toContain('## המקור (נבדק ואושר)')
    expect(system).toContain('הגענו אל המעבדה הגדולה והמוארת.')
    expect(system).toContain('בספק: אל תתקן')
    expect(user).toContain('רמה 7/20')
    expect(user).toContain('באנו אל המעבדה הגדול.')
    expect(system + user).not.toContain('מה יורד מהענן')
    /* החלק הקבוע לא תלוי ברמה: ההגהה של הרמה הבאה קוראת אותו מהמטמון של המודל */
    await proofreadText(lesson(), written(), 8)
    expect(h.state.proofs[1].system).toBe(system)
  })

  it('מקטע שתוקן מוחלף, והשאר לא משתנה; החלק שנכנס לא משתנה', async () => {
    h.state.proofReplies = [JSON.stringify({ 's:s1:narrative': 'באנו אל המעבדה הגדולה.' })]
    const part = written()
    const out = await proofreadText(lesson(), part, 7)
    expect(out['s:s1:narrative']).toBe('באנו אל המעבדה הגדולה.')
    expect({ ...out, 's:s1:narrative': '' }).toEqual({ ...part, 's:s1:narrative': '' })
    expect(part['s:s1:narrative']).toBe('באנו אל המעבדה הגדול.')
  })

  it('תיקון למפתח שלא קיים, תיקון ריק ותיקון שמאריך מאוד את המקטע לא נכנסים', async () => {
    h.state.proofReplies = [JSON.stringify({
      's:nope:narrative': 'טקסט חדש.',
      's:s1:dlg': '   ',
      's:s2:narrative': 'מצאנו לוח ישן מאוד על הקיר הגדול של המעבדה, והוא היה מכוסה באבק סמיך שהצטבר עליו במשך שנים רבות מאוד.',
    })]
    const part = written()
    expect(await proofreadText(lesson(), part, 7)).toEqual(part)
  })

  it('ממצא של בדיקה אוטומטית (סיומת תלושה) נמסר למגיה כממצא ודאי', async () => {
    await proofreadText(lesson(), { ...written(), 's:s1:dlg': 'המעבדה נמצאת ליד כם.' }, 7)
    expect(h.state.proofs[0].user).toContain('ממצאים ודאיים של בדיקה אוטומטית')
    expect(h.state.proofs[0].user).toContain('[סצנה s1]')
    await proofreadText(lesson(), written(), 7)
    expect(h.state.proofs[1].user).not.toContain('ממצאים ודאיים')
  })

  it('המגיה לא זמין, או שהתשובה שלו אינה JSON תקין: הטקסט נשאר כמו שנכתב', async () => {
    const part = written()
    h.state.proofReplies = [new Error('model down'), 'not json', '["a"]']
    for (let i = 0; i < 3; i++) expect(await proofreadText(lesson(), part, 7)).toEqual(part)
  })
})

describe('reviewPuzzles: בדיקה של אתגרים שנכתבו לרמה', () => {
  const mc = (): PuzzlePart => ({ type: 'multipleChoice', question: 'מה יורד מן העננים ביום גשום?', choices: [{ id: 'a', text: 'גשם', isCorrect: true }, { id: 'b', text: 'אבנים', isCorrect: false }], explanationCorrect: 'נכון מאוד.', explanationIncorrect: 'מהעננים יורד גשם.', retryHint: 'חשבו על חורף.', difficulty: 7 })
  const tf = (): PuzzlePart => ({ type: 'trueFalse', question: 'השמש היא כוכב לכת.', choices: [{ id: 't', text: 'נכון', isCorrect: false }, { id: 'f', text: 'לא נכון', isCorrect: true }], explanationCorrect: 'נכון מאוד, השמש היא כוכב.', explanationIncorrect: 'השמש היא כוכב, לא כוכב לכת.', difficulty: 7 })
  const memory = (): PuzzlePart => ({ type: 'memory', question: 'התאימו כל כוכב לכת לתיאור שלו.', pairs: [{ a: 'מאדים', b: 'כוכב האדום' }, { a: 'שבתאי', b: 'יש לו טבעות' }], difficulty: 7 })
  const jobs: PuzzleJob[] = [{ sceneId: 's2', type: 'multipleChoice', level: 7, fqCount: 0 }, { sceneId: 's3', type: 'trueFalse', level: 7, fqCount: 0 }]
  const made = () => new Map<string, PuzzlePart>([['s2', mc()], ['s3', tf()]])

  it('הכול תקין: כל האתגרים משותפים, בקריאה אחת, והבודק רואה את שדות הטקסט ואת התשובה המסומנת', async () => {
    const out = await reviewPuzzles(lesson(), made(), jobs)
    expect([...out.keys()]).toEqual(['s2', 's3'])
    expect(h.state.reviews).toHaveLength(1)
    const { system, user } = h.state.reviews[0]
    expect(system).toContain('היגד **שקרי** בחידת נכון/לא נכון שמסומן בו "לא נכון" הוא אתגר **תקין**')
    expect(user).toContain('### אתגר "s2" (סוג: multipleChoice')
    expect(user).toContain('"choice:b":"אבנים"')
    expect(user).toContain('"retryHint":"חשבו על חורף."')
    expect(user).toContain('התשובה המסומנת כנכונה: choice:a')
    expect(user).toContain('התשובה המסומנת כנכונה: "לא נכון"')
    expect(user).not.toContain('"choice:t"') /* "נכון" / "לא נכון" אינם טקסט להגהה */
    expect(user).not.toContain('מצאנו לוח ישן') /* טקסט הסיפור מוגה בנפרד */
  })

  it('התשובה המסומנת סותרת את ההסבר: האתגר לא משותף, והמודל לא נשאל עליו', async () => {
    const bad = tf()
    bad.explanationIncorrect = 'התשובה הנכונה היא נכון. השמש היא כוכב לכת.'
    const out = await reviewPuzzles(lesson(), new Map([['s2', mc()], ['s3', bad]]), jobs)
    expect([...out.keys()]).toEqual(['s2'])
    expect(h.state.reviews[0].user).not.toContain('"s3"')
  })

  it('תיקון של שדה טקסט (גם בזוג): האתגר משותף עם הנוסח המתוקן, המבנה לא משתנה, והמפה שנכנסה לא משתנה', async () => {
    h.state.reviewReplies = [JSON.stringify({ s9: { fix: { 'pair0:b': 'הכוכב האדום' } } })]
    const input = new Map<string, PuzzlePart>([['s9', memory()]])
    const out = await reviewPuzzles(lesson(), input, [{ sceneId: 's9', type: 'memory', level: 7, fqCount: 0 }])
    expect(out.get('s9')).toEqual({ ...memory(), pairs: [{ a: 'מאדים', b: 'הכוכב האדום' }, { a: 'שבתאי', b: 'יש לו טבעות' }] })
    expect(input.get('s9')).toEqual(memory())
    expect(h.state.reviews[0].user).toContain('כל זוג (a ו-b) מוצג לתלמידים כהתאמה נכונה')
  })

  it('פסילה: האתגר לא משותף, והשאר כן', async () => {
    h.state.reviewReplies = [JSON.stringify({ s2: { reject: 'גם "אבנים" יכולה להיחשב תשובה נכונה' } })]
    expect([...(await reviewPuzzles(lesson(), made(), jobs)).keys()]).toEqual(['s3'])
  })

  it('תיקון שיוצר סתירה בין התשובה המסומנת להסבר לא נכנס: האתגר נשאר כמו שנכתב', async () => {
    h.state.reviewReplies = [JSON.stringify({ s3: { fix: { explanationIncorrect: 'התשובה הנכונה היא נכון.' } } })]
    const out = await reviewPuzzles(lesson(), made(), jobs)
    expect(out.get('s3')).toEqual(tf())
  })

  it('תיקון לא משנה מבנה: מפתח לא מוכר, סימון התשובה, או משפט השלמה שאיבד חלל לא נכנסים', async () => {
    const wc: PuzzlePart = { type: 'wordCompletion', question: 'השלימו את המשפט', sentence: 'מהענן יורד ___ בחורף.', answers: ['גשם'], answer: 'גשם', difficulty: 7 }
    h.state.reviewReplies = [JSON.stringify({
      s2: { fix: { isCorrect: 'b', 'choice:zz': 'משהו', 'choice:b': 'סלעים' } },
      s8: { fix: { sentence: 'מהענן יורד גשם בחורף.', answer: 'שלג' } },
      nope: { reject: 'לא קיים' },
    })]
    const out = await reviewPuzzles(lesson(), new Map<string, PuzzlePart>([['s2', mc()], ['s8', wc]]), [...jobs, { sceneId: 's8', type: 'wordCompletion', level: 7, fqCount: 0 }])
    expect(out.get('s8')).toEqual(wc)
    const fixed = out.get('s2') as { choices: { id: string; text: string; isCorrect: boolean }[] }
    expect(fixed.choices).toEqual([{ id: 'a', text: 'גשם', isCorrect: true }, { id: 'b', text: 'סלעים', isCorrect: false }])
    expect(h.state.reviews[0].user).toContain('התשובות לחללים, לפי הסדר: גשם')
  })

  it('הבודק לא זמין, או שהתשובה שלו אינה JSON תקין: האתגרים נשארים כמו שנכתבו', async () => {
    h.state.reviewReplies = [new Error('model down'), 'not json']
    for (let i = 0; i < 2; i++) {
      const out = await reviewPuzzles(lesson(), made(), jobs)
      expect([...out.keys()]).toEqual(['s2', 's3'])
      expect(out.get('s2')).toEqual(mc())
    }
  })
})

describe('writeTextPart / writePuzzleParts: כתיבה ואז הגהה', () => {
  const rewritten = () => JSON.stringify(Object.fromEntries(Object.entries(storyTextOf(lesson())).map(([k, v]) => [k, `${v} כן.`])))
  const newMc = JSON.stringify([{ type: 'multipleChoice', question: 'מה יורד מהעננים?', choices: [{ id: 'a', text: 'גשם', isCorrect: true }, { id: 'b', text: 'אבנים', isCorrect: false }] }])
  const job: PuzzleJob[] = [{ sceneId: 's2', type: 'multipleChoice', level: 7, fqCount: 0 }]

  it('טקסט שנכתב עובר הגהה, והתיקון שלה הוא מה שמוחזר; כתיבה שנכשלה לא מוגהת', async () => {
    h.state.textReplies = [rewritten()]
    h.state.proofReplies = [JSON.stringify({ 's:s3:narrative': 'נשאר היגד אחד בלבד.' })]
    const part = await writeTextPart(lesson(), 7)
    expect(part?.['s:s1:narrative']).toBe('הגענו אל המעבדה הגדולה והמוארת. כן.')
    expect(part?.['s:s3:narrative']).toBe('נשאר היגד אחד בלבד.')
    expect(h.state.proofs).toHaveLength(1)

    h.state.proofs = []
    expect(await writeTextPart(lesson(), 7)).toBeNull() /* המודל החזיר {} */
    expect(h.state.proofs).toHaveLength(0)
  })

  it('אתגרים שנכתבו עוברים בדיקה; בלי אתגרים שנכתבו אין בדיקה', async () => {
    h.state.puzzleReplies = [newMc]
    expect([...(await writePuzzleParts(lesson(), job)).keys()]).toEqual(['s2'])
    expect(h.state.reviews).toHaveLength(1)

    h.state.reviews = []
    expect((await writePuzzleParts(lesson(), job)).size).toBe(0)
    expect(h.state.reviews).toHaveLength(0)
  })

  it('VARIANT_CHECK=0: כתיבה בלי הגהה', async () => {
    process.env.VARIANT_CHECK = '0'
    h.state.textReplies = [rewritten()]
    h.state.puzzleReplies = [newMc]
    expect(await writeTextPart(lesson(), 7)).not.toBeNull()
    expect((await writePuzzleParts(lesson(), job)).size).toBe(1)
    expect(h.state.proofs).toHaveLength(0)
    expect(h.state.reviews).toHaveLength(0)
  })
})
