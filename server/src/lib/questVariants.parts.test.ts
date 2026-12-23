/* החלקים של גרסה אישית (lib/questVariants.ts): מה תלמיד צריך, כתיבת אתגרים וטקסט לרמה, ניקוד והרכבה.
   אין קריאה למודל ואין Dicta: שניהם מוחלפים. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  sonnet: vi.fn<(messages: { role: string; content: string }[], system?: string) => Promise<string>>(async () => '[]'),
  haiku: vi.fn<(messages: { role: string; content: string }[], max: number) => Promise<string>>(async () => '{}'),
  nakdan: vi.fn(async (t: string): Promise<string> => t.replace(/[א-ת]/g, (c) => c + 'ְ')),
}))

vi.mock('./claudeCalls.js', () => ({ callClaude: h.sonnet, callHaiku: h.haiku }))
vi.mock('./gemini.js', () => ({ callGeminiText: vi.fn(), callGeminiJSON: vi.fn() }))
vi.mock('./dicta.js', () => ({ nakdan: h.nakdan }))
/* בלי תלות בדגלי הסביבה (CONTENT_GEMINI): הבדיקה עוברת בנתיב של Claude */
vi.mock('./modelRouter.js', () => ({ engineFor: () => 'claude' }))

import {
  baseTextLevel, buildPuzzleParts, buildTextPart, composeVariant, isPointed, niqqudPuzzlePart, niqqudTextPart, puzzleNeeds, puzzleProofText, puzzleTextOf,
  storyTextOf, stripPuzzleNiqqud, stripTextNiqqud, withPuzzleProofText, type PuzzlePart,
} from './questVariants.js'
import type { GameData } from './questSchemas.js'

const MC = {
  type: 'multipleChoice', question: 'מה יורד מהענן?', difficulty: 10,
  choices: [{ id: 'a', text: 'גשם', isCorrect: true }, { id: 'b', text: 'חול', isCorrect: false }, { id: 'c', text: 'אבן', isCorrect: false }],
  explanationCorrect: 'נכון, גשם.', explanationIncorrect: 'התשובה היא גשם.',
}
const lesson = (): GameData => ({
  entrySceneId: 's1', readingScale: 10,
  scenes: [
    { id: 's1', title: 'פתיחה', narrative: 'הגענו אל המעבדה.', drHoloDialog: 'ברוכים הבאים.', nextSceneId: 's2', choices: [{ id: 'c1', text: 'נכנסים פנימה', nextSceneId: 's2' }] },
    { id: 's2', title: 'תפזורת', narrative: 'מצאנו לוח ישן.', nextSceneId: 's3', puzzle: { type: 'wordSearch', question: 'מצאו את המילים', words: ['מים', 'ענן', 'גשם'], difficulty: 10 } },
    { id: 's3', title: 'תמונה', narrative: 'התמונה התפרקה.', imageUrl: 'https://img/3.jpg', nextSceneId: 's4', puzzle: { type: 'slidingPuzzle', question: 'סדרו את התמונה', difficulty: 10 } },
    { id: 's4', title: 'שאלה', narrative: 'נשארה שאלה אחת.', nextSceneId: 's5', puzzle: MC },
    { id: 's5', title: 'דילמה', narrative: 'ומה עכשיו?', nextSceneId: 's6', puzzle: { type: 'moralDilemma', question: 'מה עושים?', situation: 'מצאנו ארנק.', moralChoices: [{ text: 'להחזיר', consequence: 'הבעלים שמח.' }, { text: 'להשאיר', consequence: 'הארנק נשאר.' }], difficulty: 10 } },
    { id: 's6', title: 'קוד', narrative: 'נשאר קוד.', nextSceneId: null, puzzle: { type: 'hangman', question: 'מה נופל מהשמיים?', answer: 'גשם', maxWrong: 6, difficulty: 10 } },
  ],
  endingGood: { narrative: 'הסיפור נסגר.' }, endingBad: { narrative: 'הסיפור נשאר פתוח.' },
}) as unknown as GameData

const LV = { textLevel: 8, perPuzzleLevel: { wordSearch: 6, tileSwap: 12, multipleChoice: 10 }, moralLevel: 7 }
const userOf = (call: unknown[]): string => (call[0] as { content: string }[])[0].content

beforeEach(() => {
  h.sonnet.mockReset().mockResolvedValue('[]')
  h.haiku.mockReset().mockResolvedValue('{}')
  h.nakdan.mockClear()
})

describe('puzzleNeeds: מה תלמיד צריך לכל אתגר', () => {
  it('לכל אתגר הרמה של הסוג שלו; פאזל התמונה ואתגר שכבר ברמה הזאת לא נכתבים', () => {
    const needs = puzzleNeeds(lesson(), LV)
    expect(needs).toEqual([
      { sceneId: 's2', type: 'wordSearch', level: 6, regen: true, fqCount: 0 },
      { sceneId: 's3', type: 'tileSwap', level: 12, regen: false, fqCount: 0 },
      { sceneId: 's4', type: 'multipleChoice', level: 10, regen: false, fqCount: 0 }, /* ברמה של השיעור */
      { sceneId: 's5', type: 'moralDilemma', level: 7, regen: true, fqCount: 0 },     /* עומק הדילמה, לא רמת סוג */
      { sceneId: 's6', type: 'hangman', level: 5, regen: true, fqCount: 0 },           /* אין רמה בפרופיל: נגזרת מרמת הטקסט */
    ])
  })

  it('פאזל תמונה בלי רמה בפרופיל: נשאר כמו בשיעור', () => {
    const needs = puzzleNeeds(lesson(), { textLevel: 8, perPuzzleLevel: {}, moralLevel: 10 })
    expect(needs.find((n) => n.sceneId === 's3')).toMatchObject({ level: null, regen: false })
  })

  it('רמת הטקסט של השיעור', () => {
    expect(baseTextLevel(lesson())).toBe(10)
    expect(baseTextLevel({ scenes: [] } as unknown as GameData)).toBeNull()
  })
})

describe('buildPuzzleParts: כתיבת אתגרים לרמה', () => {
  const newMc = (level: number) => ({ ...MC, question: `שאלה ברמה ${level}`, difficulty: 1 })

  it('מבקש רק את האתגרים שחסרים, והחלק הקבוע של הפרומפט זהה בכל הקריאות לאותו שיעור', async () => {
    const base = lesson()
    h.sonnet.mockResolvedValueOnce(JSON.stringify([newMc(13)]))
    await buildPuzzleParts(base, [{ sceneId: 's4', type: 'multipleChoice', level: 13, fqCount: 0 }])
    h.sonnet.mockResolvedValueOnce(JSON.stringify([{ type: 'wordSearch', question: 'מצאו', words: ['מים', 'ענן', 'גשם', 'ברד'] }]))
    await buildPuzzleParts(base, [{ sceneId: 's2', type: 'wordSearch', level: 6, fqCount: 0 }])

    const [first, second] = h.sonnet.mock.calls
    /* system: כל האתגרים שיש להם תוכן (בלי פאזל התמונה), זהה בשתי הקריאות */
    expect(first[1]).toBe(second[1])
    expect(first[1]).toContain('### אתגר 0 (type="wordSearch")')
    expect(first[1]).toContain('### אתגר 1 (type="multipleChoice")')
    expect(first[1]).not.toContain('סדרו את התמונה')
    /* user: רק מה שביקשו, עם רמת היעד ורמת הקריאה של אותה רמה */
    expect(userOf(first)).toContain('### אתגר 1 → רמת יעד 13/20')
    expect(userOf(first)).not.toContain('### אתגר 0 →')
    expect(userOf(first)).toContain('• רמת יעד 13/20:')
    expect(userOf(first)).toContain('באורך 1 בדיוק')
    expect(userOf(second)).toContain('### אתגר 0 → רמת יעד 6/20')
  })

  it('מחזיר לכל אתגר את מה שנכתב, עם הסוג ורמת הקושי של היעד', async () => {
    h.sonnet.mockResolvedValueOnce(JSON.stringify([
      { type: 'wordSearch', question: 'מצאו', words: ['מים', 'ענן', 'גשם', 'ברד'] },
      { ...newMc(13), type: 'trueFalse' },
      { type: 'hangman', question: 'רמז', answer: 'ברד' },
    ]))
    const made = await buildPuzzleParts(lesson(), [
      { sceneId: 's2', type: 'wordSearch', level: 6, fqCount: 0 },
      { sceneId: 's4', type: 'multipleChoice', level: 13, fqCount: 0 },
      { sceneId: 's6', type: 'hangman', level: 4, fqCount: 0 },
    ])
    expect([...made.keys()]).toEqual(['s2', 's4', 's6'])
    expect(made.get('s2')).toMatchObject({ type: 'wordSearch', difficulty: 6, words: ['מים', 'ענן', 'גשם', 'ברד'] })
    expect(made.get('s4')).toMatchObject({ type: 'multipleChoice', difficulty: 13, question: 'שאלה ברמה 13' }) /* הסוג לא משתנה גם אם המודל שינה אותו */
    expect(made.get('s6')).toMatchObject({ type: 'hangman', difficulty: 4, answer: 'ברד' })
    expect(typeof made.get('s6')?.maxWrong).toBe('number')
  })

  it('מיקומי התשובות מעורבבים פעם אחת, בכתיבה (המודל נוטה לשים את הנכונה באותו מקום)', async () => {
    const rand = vi.spyOn(Math, 'random').mockReturnValue(0)
    h.sonnet.mockResolvedValueOnce(JSON.stringify([newMc(13)]))
    const made = await buildPuzzleParts(lesson(), [{ sceneId: 's4', type: 'multipleChoice', level: 13, fqCount: 0 }])
    rand.mockRestore()
    const choices = made.get('s4')?.choices as { id: string; isCorrect: boolean }[]
    expect(choices.map((c) => c.id)).toEqual(['b', 'c', 'a'])
    expect(choices.filter((c) => c.isCorrect).map((c) => c.id)).toEqual(['a'])
  })

  it('אתגר שלא עבר ולידציה לא מוחזר, והשאר כן', async () => {
    const twoCorrect = { ...newMc(13), choices: MC.choices.map((c) => ({ ...c, isCorrect: true })) }
    h.sonnet.mockResolvedValueOnce(JSON.stringify([{ type: 'wordSearch', question: 'מצאו', words: ['מים', 'ענן', 'גשם'] }, twoCorrect]))
    const made = await buildPuzzleParts(lesson(), [
      { sceneId: 's2', type: 'wordSearch', level: 6, fqCount: 0 },
      { sceneId: 's4', type: 'multipleChoice', level: 13, fqCount: 0 },
    ])
    expect([...made.keys()]).toEqual(['s2'])
  })

  it('תשובה שאינה מערך, או קריאה שנכשלה: שום אתגר לא מוחזר, ואין שגיאה', async () => {
    const job = [{ sceneId: 's4', type: 'multipleChoice', level: 13, fqCount: 0 }]
    h.sonnet.mockResolvedValueOnce('{"oops":true}')
    expect((await buildPuzzleParts(lesson(), job)).size).toBe(0)
    h.sonnet.mockRejectedValueOnce(new Error('model down'))
    expect((await buildPuzzleParts(lesson(), job)).size).toBe(0)
  })

  it('בלי אתגרים לכתוב (או פאזל תמונה בלבד): אין קריאה למודל', async () => {
    expect((await buildPuzzleParts(lesson(), [])).size).toBe(0)
    expect((await buildPuzzleParts(lesson(), [{ sceneId: 's3', type: 'tileSwap', level: 12, fqCount: 0 }])).size).toBe(0)
    expect(h.sonnet).not.toHaveBeenCalled()
  })

  it('משפט ארוך מדי לרמת הקריאה של האתגר: מתוקן מול הרמה של האתגר עצמו', async () => {
    const long = 'זאת שאלה ארוכה מאוד מאוד שיש בה הרבה מאוד מילים בלי שום נקודה באמצע המשפט והיא ממשיכה עוד ועוד בלי סוף'
    h.sonnet.mockResolvedValueOnce(JSON.stringify([{ ...newMc(3), question: long }]))
    h.haiku.mockResolvedValueOnce(JSON.stringify({ 's:s4:q': 'שאלה קצרה?' }))
    const made = await buildPuzzleParts(lesson(), [{ sceneId: 's4', type: 'multipleChoice', level: 3, fqCount: 0 }])
    expect(h.haiku).toHaveBeenCalledTimes(1)
    expect(made.get('s4')?.question).toBe('שאלה קצרה?')
  })
})

describe('buildTextPart: כתיבת טקסט הסיפור לרמת קריאה', () => {
  const rewrite = (texts: Record<string, string>, tag: string) => JSON.stringify(Object.fromEntries(Object.entries(texts).map(([k, v]) => [k, `${v} ${tag}`])))

  it('מחזיר את כל טקסט הסיפור (נרטיב, דברי ד"ר הולו, בחירות וסיומים) בלי טקסט של אתגרים, ולא משנה את השיעור', async () => {
    const base = lesson()
    const before = JSON.stringify(base)
    const story = storyTextOf(base)
    h.sonnet.mockResolvedValueOnce(rewrite(story, '(פשוט)'))
    const part = await buildTextPart(base, 6)
    expect(Object.keys(part ?? {})).toEqual(Object.keys(story))
    expect(Object.keys(story)).toEqual(expect.arrayContaining(['s:s1:narrative', 's:s1:dlg', 's:s1:ch:c1', 'end:good:narrative', 'end:bad:narrative']))
    expect(Object.keys(story).some((k) => k.endsWith(':q'))).toBe(false)
    expect(part?.['s:s1:narrative']).toBe('הגענו אל המעבדה. (פשוט)')
    expect(JSON.stringify(base)).toBe(before)
    expect(h.sonnet).toHaveBeenCalledTimes(1)
    expect(userOf(h.sonnet.mock.calls[0])).not.toContain('מה יורד מהענן')
    expect(h.nakdan).not.toHaveBeenCalled() /* הניקוד הוא צעד נפרד */
  })

  it('מקטע שהמודל השמיט נשלח שוב, לבדו; מקטע שחזר זהה למקור נשאר (משפט פשוט לא צריך ניסוח אחר)', async () => {
    const story = storyTextOf(lesson())
    const partial = { ...story }
    delete partial['end:bad:narrative']
    h.sonnet.mockResolvedValueOnce(JSON.stringify({ ...Object.fromEntries(Object.entries(partial).map(([k, v]) => [k, v + ' (פשוט)'])), 's:s1:dlg': story['s:s1:dlg'] }))
    h.sonnet.mockResolvedValueOnce(JSON.stringify({ 'end:bad:narrative': 'הסיפור עוד פתוח.' }))
    const part = await buildTextPart(lesson(), 6)
    expect(h.sonnet).toHaveBeenCalledTimes(2)
    expect(userOf(h.sonnet.mock.calls[1])).toContain('כל 1 ה-keys בדיוק')
    expect(part?.['s:s1:dlg']).toBe(story['s:s1:dlg'])
    expect(part?.['end:bad:narrative']).toBe('הסיפור עוד פתוח.')
  })

  it('המודל לא שינה דבר, או שהקריאה נכשלה: null (זו לא גרסה של הרמה)', async () => {
    const story = storyTextOf(lesson())
    h.sonnet.mockResolvedValue(JSON.stringify(story))
    expect(await buildTextPart(lesson(), 6)).toBeNull()
    h.sonnet.mockReset().mockRejectedValue(new Error('model down'))
    expect(await buildTextPart(lesson(), 6)).toBeNull()
  })

  it('שיעור בלי טקסט: null, בלי קריאה למודל', async () => {
    expect(await buildTextPart({ scenes: [{ id: 's1', title: 'x' }] } as unknown as GameData, 6)).toBeNull()
    expect(h.sonnet).not.toHaveBeenCalled()
  })
})

describe('ניקוד', () => {
  it('isPointed: ניקוד מלא כן, סימן בודד או טקסט בלי ניקוד לא', () => {
    expect(isPointed({ a: 'שָׁלוֹם לְכֻלָּם' })).toBe(true)
    expect(isPointed({ a: 'שלום לכולם' })).toBe(false)
    expect(isPointed({ a: 'מִספר גדול מאוד של מילים בלי ניקוד' })).toBe(false)
    expect(isPointed({})).toBe(false)
  })

  it('niqqudTextPart ו-niqqudPuzzlePart מנקדים את שדות הטקסט בלבד, ולא משנים את המקור', async () => {
    const text = await niqqudTextPart({ a: 'שלום', b: 'ענן' })
    expect(isPointed(text)).toBe(true)
    const src = JSON.parse(JSON.stringify(MC)) as PuzzlePart
    const pointed = await niqqudPuzzlePart(src)
    expect(src).toEqual(MC)
    expect(isPointed(puzzleTextOf(pointed))).toBe(true)
    expect(pointed.choices).toEqual(MC.choices) /* אפשרויות התשובה לא מנוקדות (כמו קודם) */
    expect(pointed.difficulty).toBe(10)
  })

  it('הסרת ניקוד מחזירה את הטקסט שלפני הניקוד, ומשאירה מקף', async () => {
    const pointed = await niqqudPuzzlePart(JSON.parse(JSON.stringify(MC)) as PuzzlePart)
    expect(stripPuzzleNiqqud(pointed)).toEqual(MC)
    expect(stripTextNiqqud({ a: 'בֵּית־סֵפֶר' })).toEqual({ a: 'בית־ספר' })
  })
})

describe('שדות ההגהה של אתגר', () => {
  it('puzzleProofText: כל מה שהתלמיד קורא, בלי מה שהמשחק נבנה ממנו ובלי "נכון" / "לא נכון"', () => {
    expect(puzzleProofText({ ...MC, retryHint: 'רמז' })).toEqual({ question: MC.question, explanationCorrect: MC.explanationCorrect, explanationIncorrect: MC.explanationIncorrect, retryHint: 'רמז', 'choice:a': 'גשם', 'choice:b': 'חול', 'choice:c': 'אבן' })
    expect(Object.keys(puzzleProofText({ type: 'trueFalse', question: 'היגד.', choices: [{ id: 't', text: 'נכון', isCorrect: true }, { id: 'f', text: 'לא נכון', isCorrect: false }] }))).toEqual(['question'])
    expect(puzzleProofText({ type: 'memory', question: 'התאימו', pairs: [{ a: 'מאדים', b: 'אדום' }] })).toEqual({ question: 'התאימו', 'pair0:a': 'מאדים', 'pair0:b': 'אדום' })
    expect(puzzleProofText({ type: 'finalQuiz', question: 'מבחן', questions: [{ question: 'ש1', options: ['א', 'ב'], correctIndex: 1, explanationCorrect: 'כן', explanationIncorrect: 'לא' }] })).toEqual({ question: 'מבחן', 'quiz0:question': 'ש1', 'quiz0:option0': 'א', 'quiz0:option1': 'ב', 'quiz0:explanationCorrect': 'כן', 'quiz0:explanationIncorrect': 'לא' })
    expect(Object.keys(puzzleProofText({ type: 'wordSearch', question: 'מצאו', words: ['מים', 'ענן'] }))).toEqual(['question'])
    expect(Object.keys(puzzleProofText({ type: 'hangman', question: 'רמז', answer: 'גשם' }))).toEqual(['question'])
    expect(puzzleProofText({ type: 'sequenceOrder', question: 'סדרו', items: [{ id: 'i1', text: 'ראשון' }], correctOrder: ['i1'] })).toEqual({ question: 'סדרו', 'item:i1': 'ראשון' })
  })

  it('withPuzzleProofText: מחליף רק שדות טקסט מוכרים, ולא משנה מבנה, מזהים או תשובה מסומנת', () => {
    const fixed = withPuzzleProofText(MC, { question: 'מה יורד מהעננים?', 'choice:b': 'סלע', 'choice:zz': 'x', isCorrect: 'b', difficulty: '3' })
    expect(fixed).toEqual({ ...MC, question: 'מה יורד מהעננים?', choices: [MC.choices[0], { id: 'b', text: 'סלע', isCorrect: false }, MC.choices[2]] })
    expect(MC.choices[1].text).toBe('חול')
    const quiz = { type: 'finalQuiz', question: 'מבחן', questions: [{ question: 'ש1', options: ['א', 'ב'], correctIndex: 1 }] }
    expect(withPuzzleProofText(quiz, { 'quiz0:option1': 'בֿ' })).toEqual({ ...quiz, questions: [{ question: 'ש1', options: ['א', 'בֿ'], correctIndex: 1 }] })
  })

  it('withPuzzleProofText: משפט של השלמת מילים חייב לשמור על מספר החללים', () => {
    const wc = { type: 'wordCompletion', question: 'השלימו', sentence: 'מהענן יורד ___ בחורף.', answers: ['גשם'] }
    expect(withPuzzleProofText(wc, { sentence: 'מהענן יורד גשם בחורף.' })).toEqual(wc)
    expect(withPuzzleProofText(wc, { sentence: 'מן הענן יורד ___ בחורף.' }).sentence).toBe('מן הענן יורד ___ בחורף.')
  })
})

describe('composeVariant: הרכבת הגרסה של תלמיד', () => {
  it('הטקסט של רמת הטקסט, האתגרים שנכתבו ברמה שלהם, ורמת קושי לכל השאר; השיעור לא משתנה', () => {
    const base = lesson()
    const before = JSON.stringify(base)
    const text = { 's:s1:narrative': 'באנו למעבדה.', 'end:good:narrative': 'הסיפור נסגר יפה.' }
    const placed = new Map<string, { part: PuzzlePart; level: number | null }>([
      ['s2', { part: { type: 'wordSearch', question: 'מצאו', words: ['מים', 'ענן', 'גשם', 'ברד'], difficulty: 99 }, level: 6 }],
      ['s6', { part: { type: 'hangman', question: 'רמז', answer: 'ברד' }, level: 4 }],
    ])
    const v = composeVariant(base, LV, text, placed) as unknown as { readingScale: number; endingGood: { narrative: string }; scenes: { id: string; narrative?: string; drHoloDialog?: string; imageUrl?: string; puzzle?: Record<string, unknown> }[] }
    const s = (id: string) => v.scenes.find((x) => x.id === id)!
    expect(v.readingScale).toBe(8)
    expect(s('s1').narrative).toBe('באנו למעבדה.')
    expect(s('s1').drHoloDialog).toBe('ברוכים הבאים.') /* מקטע שאין בחלק נשאר כמו בשיעור */
    expect(v.endingGood.narrative).toBe('הסיפור נסגר יפה.')
    expect(s('s2').puzzle).toMatchObject({ words: ['מים', 'ענן', 'גשם', 'ברד'], difficulty: 6 })
    expect(s('s3').puzzle).toMatchObject({ question: 'סדרו את התמונה', difficulty: 12 }) /* פאזל התמונה: רק הרמה */
    expect(s('s3').imageUrl).toBe('https://img/3.jpg')
    expect(s('s4').puzzle).toEqual(MC)
    expect(s('s6').puzzle).toMatchObject({ answer: 'ברד', difficulty: 4 })
    expect(typeof s('s6').puzzle?.maxWrong).toBe('number')
    expect(JSON.stringify(base)).toBe(before)
  })

  it('בלי חלקים: השיעור עם רמות הקושי של התלמיד', () => {
    const v = composeVariant(lesson(), LV, null, new Map()) as unknown as { scenes: { id: string; narrative?: string; puzzle?: Record<string, unknown> }[] }
    expect(v.scenes[0].narrative).toBe('הגענו אל המעבדה.')
    expect(v.scenes[1].puzzle).toMatchObject({ words: ['מים', 'ענן', 'גשם'], difficulty: 6 })
  })
})

describe('challenge integrity after personalization', () => {
  it('keeps the teacher quiz if a rewrite or a cached copy drops questions', async () => {
    const base = lesson()
    const questions = ['א', 'ב', 'ג'].map(question => ({
      question, options: ['כן', 'לא'], correctIndex: 0,
      explanationCorrect: 'נכון', explanationIncorrect: 'נסו שוב',
    }))
    const quiz = { type: 'finalQuiz', question: 'מבחן', questions }
    base.scenes[5].puzzle = quiz
    const short = { ...quiz, questions: questions.slice(0, 1) }
    const job = [{ sceneId: 's6', type: 'finalQuiz', level: 8, fqCount: questions.length }]
    h.sonnet.mockResolvedValueOnce(JSON.stringify([short]))
    expect((await buildPuzzleParts(base, job)).size).toBe(0)
    const variant = composeVariant(base, LV, null, new Map([['s6', { part: short, level: 8 }]]))
    expect(variant.scenes[5].puzzle?.questions).toEqual(questions)
    h.sonnet.mockResolvedValueOnce(JSON.stringify([quiz]))
    expect((await buildPuzzleParts(base, job)).size).toBe(1)
  })
  it('drops only the unusable variants in a batch', async () => {
    h.sonnet.mockResolvedValueOnce(JSON.stringify([
      { type: 'wordSearch', question: 'תפזורת', words: ['גשם', 'גֶשֶם', 'ענן'] },
      { ...MC, choices: MC.choices.map(c => ({ ...c, id: 'same' })) },
      { type: 'hangman', question: 'עננים', answer: 'ברד' },
    ]))
    const parts = await buildPuzzleParts(lesson(), [
      { sceneId: 's2', type: 'wordSearch', level: 6, fqCount: 0 },
      { sceneId: 's4', type: 'multipleChoice', level: 10, fqCount: 0 },
      { sceneId: 's6', type: 'hangman', level: 4, fqCount: 0 },
    ])
    expect([...parts.keys()]).toEqual(['s6'])
  })
})
