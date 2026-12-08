import { describe, it, expect } from 'vitest'
import {
  lintKnownErrors as lintShekels,
  findForeignScriptWords,
  applyForeignWordReplacements,
  restoreGameDataSchema,
  healStaleGeneration,
} from './questSchemas.js'
import { resolveDifficultyLevels } from '../prompts/questPrompt.js'
import { factCheckContent } from './factCheck.js'

describe('lintKnownErrors: שקלים', () => {
  const lint = (narrative: string, choice = 'x') => lintShekels({ entrySceneId: 's', scenes: [{ id: 's', title: 't', narrative, puzzle: { type: 'multipleChoice', question: 'q', choices: [{ id: 'a', text: choice, isCorrect: true }] } }] } as never)
    .filter((f) => f.problem.includes('שקלים'))
  it('תופס מספר עם "שקל", גם בתשובה', () => {
    expect(lint('החולצה עולה 80 שקל')).toHaveLength(1)
    expect(lint('הנחה של 20 שקל על הכול')).toHaveLength(1)
    expect(lint('טקסט', '60 שקל')).toHaveLength(1)
    expect(lint('המחיר 2.5 שקל')).toHaveLength(1)
  })
  it('לא תופס את הצורה הנכונה, שקל אחד או שקל בלי מספר', () => {
    expect(lint('החולצה עולה 80 שקלים')).toHaveLength(0)
    expect(lint('עלה 1 שקל')).toHaveLength(0)
    expect(lint('כל שקל חשוב')).toHaveLength(0)
  })
})
import {
  assertedTrueFalseAnswer,
  markedTrueFalseAnswer,
  mcExplanationMismatch,
  checkAnswerConsistency,
  healStaleFactCheck,
  collectOpenWarnings,
  shuffleAnswerPositions,
  lintHighRegister,
  lintKnownErrors,
  lintRepetition,
  FACT_CHECK_STALE_MS,
  type FactCheckMeta,
  type GameData,
} from './questSchemas.js'

/* בונה GameData מינימלי עם סצנה-חידה אחת */
function gdWith(puzzle: Record<string, unknown>): GameData {
  return { scenes: [{ id: 's1', title: 'בדיקה', puzzle }], entrySceneId: 's1' } as unknown as GameData
}
const tf = (correctIsTrue: boolean, ec?: string, ei?: string, question = 'היגד כלשהו.') => ({
  type: 'trueFalse', question,
  choices: [
    { id: 'a', text: 'נכון', isCorrect: correctIsTrue },
    { id: 'b', text: 'לא נכון', isCorrect: !correctIsTrue },
  ],
  explanationCorrect: ec, explanationIncorrect: ei,
})

describe('markedTrueFalseAnswer', () => {
  it('מסומן נכון → true, לא נכון → false', () => {
    expect(markedTrueFalseAnswer([{ text: 'נכון', isCorrect: true }, { text: 'לא נכון', isCorrect: false }])).toBe('true')
    expect(markedTrueFalseAnswer([{ text: 'נכון', isCorrect: false }, { text: 'לא נכון', isCorrect: true }])).toBe('false')
  })
  it('אין isCorrect / טקסט לא-סטנדרטי → null', () => {
    expect(markedTrueFalseAnswer([{ text: 'נכון', isCorrect: false }, { text: 'לא נכון', isCorrect: false }])).toBeNull()
    expect(markedTrueFalseAnswer([{ text: 'אולי', isCorrect: true }, { text: 'בכלל לא', isCorrect: false }])).toBeNull()
  })
})

describe('assertedTrueFalseAnswer — "לא נכון" לא נקרא בטעות כ"נכון"', () => {
  it('explanationIncorrect "התשובה הנכונה היא לא נכון" → false', () => {
    expect(assertedTrueFalseAnswer(undefined, 'התשובה הנכונה היא לא נכון. כי...')).toBe('false')
  })
  it('explanationIncorrect "התשובה הנכונה היא נכון" → true', () => {
    expect(assertedTrueFalseAnswer(undefined, 'התשובה הנכונה היא נכון. כי...')).toBe('true')
  })
  it('עם נקודתיים אחרי "היא" (כך הוחמץ היפוך בשיעור האחוזים)', () => {
    expect(assertedTrueFalseAnswer(undefined, 'התשובה הנכונה היא: נכון. 25% הם רבע')).toBe('true')
    expect(assertedTrueFalseAnswer(undefined, 'התשובה הנכונה היא: לא נכון.')).toBe('false')
  })
  it('explanationCorrect "נכון מאוד שזה לא נכון" → false', () => {
    expect(assertedTrueFalseAnswer('נכון מאוד שזה לא נכון! השמש היא כוכב', undefined)).toBe('false')
  })
  it('ללא תבנית מזוהה → null (אפס false-positive)', () => {
    expect(assertedTrueFalseAnswer('הסבר כללי בלי הצהרת תשובה', 'עוד הסבר')).toBeNull()
    expect(assertedTrueFalseAnswer(undefined, undefined)).toBeNull()
  })
})

describe('checkAnswerConsistency — נכון/לא-נכון (חוסם)', () => {
  it('חידה עקבית (מסומן נכון + הסבר מצהיר נכון) — אין חסימה', () => {
    const r = checkAnswerConsistency(gdWith(tf(true, 'נכון מאוד!', 'התשובה הנכונה היא נכון.')))
    expect(r.blocking).toHaveLength(0)
  })
  it('הבאג האמיתי (הדפוס): מסומן "לא נכון" אך ההסבר מצהיר "נכון" → חסימה', () => {
    const r = checkAnswerConsistency(gdWith(tf(false, "נכון מאוד שבחרתם 'נכון'!", 'התשובה הנכונה היא נכון. תנך גוטנברג...')))
    expect(r.blocking).toHaveLength(1)
    expect(r.blocking[0]).toContain('סותרת את ההסבר')
  })
  it('היפוך הפוך: מסומן "נכון" אך ההסבר מצהיר "לא נכון" → חסימה', () => {
    const r = checkAnswerConsistency(gdWith(tf(true, undefined, 'התשובה הנכונה היא לא נכון.')))
    expect(r.blocking).toHaveLength(1)
  })
  it('כשאי-אפשר לחלץ תשובה מההסבר — לא חוסם (שמרני)', () => {
    const r = checkAnswerConsistency(gdWith(tf(false, 'הסבר יפה', 'הסבר אחר')))
    expect(r.blocking).toHaveLength(0)
  })
  it('היגד נכון/לא-נכון המנוסח כשאלת WH ("מה…?") → אזהרה (הבאג של מערכת השמש)', () => {
    const r = checkAnswerConsistency(gdWith(tf(false, undefined, 'התשובה הנכונה היא לא נכון.', 'מה ההבדל בין כוכב לכוכב לכת?')))
    expect(r.warnings.some((w) => w.includes('מנוסח כשאלת'))).toBe(true)
  })
  it('שאלת כן/לא לגיטימית ("…נכון או לא נכון?" / "האם…?") — לא מדגל', () => {
    expect(checkAnswerConsistency(gdWith(tf(true, undefined, 'התשובה הנכונה היא נכון.', 'האם שמינית קטנה מרבע?'))).warnings).toHaveLength(0)
    expect(checkAnswerConsistency(gdWith(tf(true, undefined, 'התשובה הנכונה היא נכון.', '25% מ-200 שווה חצי מ-100. נכון או לא נכון?'))).warnings).toHaveLength(0)
  })
})

describe('checkAnswerConsistency — רב-ברירה + מבחן (אזהרה)', () => {
  it('MC שבו ההסבר מצטט אפשרות אחרת בדיוק → אזהרה', () => {
    const r = checkAnswerConsistency(gdWith({
      type: 'multipleChoice', question: 'ש?',
      choices: [
        { id: 'a', text: 'ברלין', isCorrect: true },
        { id: 'b', text: 'פריז', isCorrect: false },
      ],
      explanationIncorrect: 'התשובה הנכונה היא פריז.',
    }))
    expect(r.warnings).toHaveLength(1)
    expect(r.warnings[0]).toContain('השונה מהאפשרות המסומנת')
  })
  it('MC עקבי (ההסבר מצטט את המסומנת) — אין אזהרה', () => {
    const r = checkAnswerConsistency(gdWith({
      type: 'multipleChoice', question: 'ש?',
      choices: [
        { id: 'a', text: 'ברלין', isCorrect: true },
        { id: 'b', text: 'פריז', isCorrect: false },
      ],
      explanationIncorrect: 'התשובה הנכונה היא ברלין.',
    }))
    expect(r.warnings).toHaveLength(0)
  })
  it('MC עם פרפרזה חלקית בהסבר — לא מדגל (דיוק גבוה, לא recall)', () => {
    const r = checkAnswerConsistency(gdWith({
      type: 'multipleChoice', question: 'ש?',
      choices: [
        { id: 'a', text: 'בגלל חום השמש שמאדה את המים', isCorrect: true },
        { id: 'b', text: 'בגלל הרוח', isCorrect: false },
      ],
      explanationIncorrect: 'התשובה הנכונה היא שהשמש מחממת.',
    }))
    expect(r.warnings).toHaveLength(0)
  })
})

describe('mcExplanationMismatch', () => {
  it('null כשאין תבנית "התשובה הנכונה היא"', () => {
    expect(mcExplanationMismatch([{ text: 'א', isCorrect: true }, { text: 'ב', isCorrect: false }], 'סתם הסבר')).toBeNull()
  })
})

describe('collectOpenWarnings — שער האיכות לשיתוף', () => {
  const withMeta = (gd: GameData, meta: Record<string, unknown>): GameData => Object.assign(gd as object, meta) as GameData

  it('שיעור נקי → אין אזהרות', () => {
    expect(collectOpenWarnings(gdWith(tf(true, undefined, 'התשובה הנכונה היא נכון.')))).toHaveLength(0)
  })
  it('fact-check שעדיין רץ → אזהרת "טרם הסתיימה"', () => {
    const gd = withMeta(gdWith(tf(true)), { factCheck: { status: 'pending', startedAt: new Date().toISOString() } })
    expect(collectOpenWarnings(gd).some((w) => w.includes('טרם הסתיימה'))).toBe(true)
  })
  it('אזהרות fact-check + genMeta נאספות ומאוחדות (dedup)', () => {
    const gd = withMeta(gdWith(tf(true)), {
      factCheck: { status: 'done', warnings: ['אזהרה א', 'אזהרה משותפת'] },
      genMeta: { warnings: ['אזהרה משותפת', 'אזהרה ב'] },
    })
    const out = collectOpenWarnings(gd)
    expect(out).toContain('אזהרה א')
    expect(out).toContain('אזהרה ב')
    expect(out.filter((w) => w === 'אזהרה משותפת')).toHaveLength(1)
  })
  it('אזהרת עקביות חיה (עריכת מורה שיצרה ציטוט-אפשרות-אחרת) נתפסת בזמן השיתוף', () => {
    const gd = gdWith({
      type: 'multipleChoice', question: 'ש?',
      choices: [{ id: 'a', text: 'ברלין', isCorrect: true }, { id: 'b', text: 'פריז', isCorrect: false }],
      explanationIncorrect: 'התשובה הנכונה היא פריז.',
    })
    expect(collectOpenWarnings(gd).some((w) => w.includes('השונה מהאפשרות המסומנת'))).toBe(true)
  })
})

describe('shuffleAnswerPositions — נטרול הטיית "הנכונה ראשונה"', () => {
  /* rand דטרמיניסטי מסדרה קבועה — הבדיקות יציבות */
  const seqRand = (seq: number[]) => { let i = 0; return () => seq[i++ % seq.length] }

  it('multipleChoice: הבחירות מעורבבות וה-isCorrect נודד עם הטקסט שלו', () => {
    const gd = gdWith({
      type: 'multipleChoice', question: 'ש?',
      choices: [
        { id: 'a', text: 'נכונה', isCorrect: true },
        { id: 'b', text: 'מסיח1', isCorrect: false },
        { id: 'c', text: 'מסיח2', isCorrect: false },
      ],
    })
    const n = shuffleAnswerPositions(gd, seqRand([0.9, 0.1]))
    const choices = (gd.scenes[0].puzzle as { choices: { text: string; isCorrect: boolean }[] }).choices
    expect(n).toBe(1)
    expect(choices).toHaveLength(3)
    expect(choices.filter((c) => c.isCorrect)).toHaveLength(1)
    expect(choices.find((c) => c.isCorrect)!.text).toBe('נכונה')
    expect(choices[0].isCorrect).toBe(false) /* עם הסדרה הזו הנכונה לא נשארת ראשונה */
  })
  it('finalQuiz: options מעורבבות ו-correctIndex מעודכן לטקסט הנכון', () => {
    const gd = gdWith({
      type: 'finalQuiz', question: 'מבחן',
      questions: [{ question: 'ש?', options: ['נכונה', 'א', 'ב', 'ג'], correctIndex: 0 }],
    })
    shuffleAnswerPositions(gd, seqRand([0.99, 0.5, 0.2]))
    const q = (gd.scenes[0].puzzle as { questions: { options: string[]; correctIndex: number }[] }).questions[0]
    expect(q.options).toHaveLength(4)
    expect(q.options[q.correctIndex]).toBe('נכונה')
  })
  it('trueFalse ו-moralDilemma לא מעורבבים', () => {
    const tfGd = gdWith(tf(true, undefined, 'התשובה הנכונה היא נכון.'))
    expect(shuffleAnswerPositions(tfGd, seqRand([0.9]))).toBe(0)
    const tfChoices = (tfGd.scenes[0].puzzle as { choices: { text: string }[] }).choices
    expect(tfChoices[0].text).toBe('נכון') /* נכון נשאר ראשון */
  })
  it('על פני הרבה הרצות — הנכונה לא ראשונה ברוב המקרים (ההטיה מנוטרלת)', () => {
    let firstCount = 0
    for (let i = 0; i < 200; i++) {
      const gd = gdWith({
        type: 'multipleChoice', question: 'ש?',
        choices: [
          { id: 'a', text: 'נכונה', isCorrect: true },
          { id: 'b', text: 'ב', isCorrect: false },
          { id: 'c', text: 'ג', isCorrect: false },
          { id: 'd', text: 'ד', isCorrect: false },
        ],
      })
      shuffleAnswerPositions(gd)
      if ((gd.scenes[0].puzzle as { choices: { isCorrect: boolean }[] }).choices[0].isCorrect) firstCount++
    }
    /* צפוי ~25% (50/200); גבול רחב נגד flakiness */
    expect(firstCount).toBeGreaterThan(20)
    expect(firstCount).toBeLessThan(90)
  })
})

describe('healStaleFactCheck — watchdog ל-pending תקוע', () => {
  const NOW = Date.parse('2026-07-06T12:00:00Z')
  const gdWithMeta = (factCheck?: FactCheckMeta): GameData => {
    const gd = { scenes: [{ id: 's1', title: 'בדיקה' }], entrySceneId: 's1' } as unknown as GameData
    if (factCheck) (gd as unknown as { factCheck?: FactCheckMeta }).factCheck = factCheck
    return gd
  }
  const metaOf = (gd: GameData) => (gd as unknown as { factCheck?: FactCheckMeta }).factCheck

  it('pending טרי (בתוך חלון הריצה) — לא נוגע', () => {
    const gd = gdWithMeta({ status: 'pending', startedAt: new Date(NOW - 60_000).toISOString() })
    expect(healStaleFactCheck(gd, NOW)).toBe(false)
    expect(metaOf(gd)?.status).toBe('pending')
  })
  it('pending בן יותר מ-10 דקות (ריסטרט באמצע) → done+stale+אזהרה', () => {
    const gd = gdWithMeta({ status: 'pending', startedAt: new Date(NOW - FACT_CHECK_STALE_MS - 1000).toISOString() })
    expect(healStaleFactCheck(gd, NOW)).toBe(true)
    const m = metaOf(gd)
    expect(m?.status).toBe('done')
    expect(m?.stale).toBe(true)
    expect(m?.warnings?.some((w) => w.includes('לא הושלמה'))).toBe(true)
  })
  it('pending ללא startedAt (רשומה מלפני השדה) → נרפא מיד', () => {
    const gd = gdWithMeta({ status: 'pending' })
    expect(healStaleFactCheck(gd, NOW)).toBe(true)
    expect(metaOf(gd)?.status).toBe('done')
  })
  it('done / ללא מטא — לא נוגע', () => {
    const done = gdWithMeta({ status: 'done', warnings: ['קיים'] })
    expect(healStaleFactCheck(done, NOW)).toBe(false)
    expect(metaOf(done)?.warnings).toEqual(['קיים'])
    expect(healStaleFactCheck(gdWithMeta(undefined), NOW)).toBe(false)
  })
  it('אזהרות שנצברו לפני הריצה נשמרות בריפוי', () => {
    const gd = gdWithMeta({ status: 'pending', warnings: ['אזהרת יצירה קודמת'] })
    healStaleFactCheck(gd, NOW)
    expect(metaOf(gd)?.warnings?.[0]).toBe('אזהרת יצירה קודמת')
    expect(metaOf(gd)?.warnings).toHaveLength(2)
  })
})

describe('lintHighRegister — משלב ספרותי עם חלופה יומיומית', () => {
  const gdNarr = (narrative: string): GameData =>
    ({ scenes: [{ id: 's1', title: 'בדיקה', narrative }], entrySceneId: 's1' }) as unknown as GameData

  it('תופס את המילים המדווחות, כולל הטיות ותחיליות', () => {
    const hits = lintHighRegister(gdNarr('המעבדה שוקטת. ד"ר הולו מביט במסך ומביטים בו כולם. שומר ניצב בפתח, והחל לצעוד. הדברים הללו חשובים.'))
    const words = hits.map((h) => h.problem.match(/"([^"]+)"/)?.[1]).sort()
    expect(words).toEqual(['שוקטת', 'מביט', 'מביטים', 'ניצב', 'החל', 'הללו'].sort())
    expect(hits[0].problem).toContain('שקט/שקטה')
  })

  it('סובלני לניקוד (רץ אחרי Dicta ברמות נמוכות)', () => {
    expect(lintHighRegister(gdNarr('הוא נִצַּב שם.'))).toHaveLength(0) /* ניצב חסר = נִצב? כתיב חסר לא ברשימה */
    expect(lintHighRegister(gdNarr('הוא נִיצָּב שם.'))).toHaveLength(1)
  })

  it('לא מדגל מילים מכילות או צירופים לגיטימיים', () => {
    const clean = 'הבהלה גדולה. הנטל כבד. ההחלטה קשה. החל מ-1948. הוא נבהל. במאחז רחוק. שחר עולה. משחק שח-מט אינו כאן.'
    expect(lintHighRegister(gdNarr(clean))).toHaveLength(0)
  })

  it('ברמה 14+ נשארות רק המובהקות-ספרותיות', () => {
    const t = 'המעבדה שוקטת. הוא מביט במסך וניצב ליד הדלת.'
    expect(lintHighRegister(gdNarr(t), 15).map((h) => h.problem.match(/"([^"]+)"/)?.[1])).toEqual(['שוקטת'])
    expect(lintHighRegister(gdNarr(t), 10)).toHaveLength(3)
  })

  it('סורק גם דיאלוג, חידות וסיומים', () => {
    const gd = {
      scenes: [{ id: 's1', title: 'ב', drHoloDialog: 'הוא נטל את הכד.', puzzle: { type: 'multipleChoice', question: 'מי הרהר בתשובה?' } }],
      entrySceneId: 's1',
      endingGood: { narrative: 'הזקן פסע החוצה.' },
    } as unknown as GameData
    const hits = lintHighRegister(gd)
    expect(hits.map((h) => h.sceneId)).toEqual(['s1', 's1', '__endingGood__'])
  })
})

describe('lintKnownErrors — רשימת שגיאות-ידועות מצטברת', () => {
  const gdNarr2 = (narrative: string): GameData =>
    ({ scenes: [{ id: 's1', title: 'בדיקה', narrative }], entrySceneId: 's1' }) as unknown as GameData

  it('תופס את הכשלים שנצפו בשטח', () => {
    expect(lintKnownErrors(gdNarr2('וולא יש הגנה מפני הקלע.'))[0]?.problem).toContain('וולא')
    expect(lintKnownErrors(gdNarr2('אתם פוגשים מחשבים כמו פרידריך האייק.'))[0]?.correction).toContain('הוגים')
    expect(lintKnownErrors(gdNarr2('לפתע {DR_HOLO} מופיע מולכם.'))[0]?.problem).toContain('placeholder')
    expect(lintKnownErrors(gdNarr2('אחת אבן הספיקה לי.'))[0]?.correction).toBe('אבן אחת')
  })

  it('המינוח: "הדמיה" (כל הצורות) נתפסת; "הדמיון" ו"מרי הדמים" לא', () => {
    for (const bad of ['ההדמיה נשלחה אליכם.', 'בשתי הדמיות כאלה', 'שיעור ההדמיית חזרה', 'ברוכים הבאים להדמיה']) {
      const hit = lintKnownErrors(gdNarr2(bad))[0]
      expect(hit?.problem, bad).toContain('מינוח')
      expect(hit?.correction, bad).toContain('שיעור')
    }
    for (const ok of ['הדמיון של השברים דומה מאוד.', 'מרי הדמים עלתה לשלטון.', 'עולם דמיוני ומרתק']) expect(lintKnownErrors(gdNarr2(ok)), ok).toHaveLength(0)
  })

  it('לא מדגל שימוש לגיטימי', () => {
    const clean = 'המחשבים במעבדה עובדים מהר. מחשבים ניידים יקרים. היא אמרה שלא ולא ויתרה. אבן אחת נפלה.'
    expect(lintKnownErrors(gdNarr2(clean))).toHaveLength(0)
  })

  it('תופס הבלעת מ׳ השימוש לפני מקום שמתחיל ב-מ׳ ("אות חדש מקדש" → "ממקדש")', () => {
    expect(lintKnownErrors(gdNarr2('למעבדה הגיע הרגע אות חדש מקדש עתיק בסּפָּרְטָה.'))[0]?.problem).toContain('מ׳ השימוש')
    expect(lintKnownErrors(gdNarr2('למעבדה הגיע הרגע אות חדש ממקדש עתיק בסּפָּרְטָה.'))).toHaveLength(0)
  })

  it('תופס דליפת כתב זר לתוך מילה עברית (ערבית/יוונית) ולא פוגע בשיעורי ערבית או ב-π מבודד', () => {
    expect(lintKnownErrors(gdNarr2('אך ת\u064A\u064A\u05B0אוֹס בודק את הבאר.'))[0]?.problem).toContain('כתב זר')
    expect(lintKnownErrors(gdNarr2('הצבעת האוסטρακיזמוס באתונה.'))[0]?.problem).toContain('כתב זר')
    expect(lintKnownErrors(gdNarr2('בערבית אומרים مرحبا לשלום. הערך של π הוא בערך 3.14.'))).toHaveLength(0)
  })
})

describe('lintRepetition — חזרתיות חוצת-סצנות', () => {
  it('אותו פתיח ביטוי-חתימה בשתי סצנות → דגל על המאוחרת בלבד', () => {
    const gd = {
      entrySceneId: 's1',
      scenes: [
        { id: 's1', title: 'א', drHoloDialog: 'תנו לי להסביר את זה בעברית פשוטה: החומה מגנה על העיר.' },
        { id: 's2', title: 'ב', drHoloDialog: 'תנו לי להסביר את זה בעברית פשוטה: בשוק החליפו סחורות.' },
      ],
    } as unknown as GameData
    const hits = lintRepetition(gd)
    expect(hits).toHaveLength(1)
    expect(hits[0].sceneId).toBe('s2')
    expect(hits[0].problem).toContain('פתיח')
  })

  it('פתיחים שונים — אין דגל (הפיצ׳ר של ביטויי-החתימה נשמר)', () => {
    const gd = {
      entrySceneId: 's1',
      scenes: [
        { id: 's1', title: 'א', drHoloDialog: 'תנו לי להסביר את זה בעברית פשוטה: החומה מגנה.' },
        { id: 's2', title: 'ב', drHoloDialog: 'דמיינו את זה: שוק ענק ורועש.' },
        { id: 's3', title: 'ג', drHoloDialog: 'השורה התחתונה היא: המסחר בנה את העיר.' },
      ],
    } as unknown as GameData
    expect(lintRepetition(gd)).toHaveLength(0)
  })

  it('משפט שלם זהה (≥6 מילים) בשתי סצנות → דגל אחד על המאוחרת', () => {
    const rep = 'החיילים שמרו על החומה כל הלילה בלי לזוז'
    const gd = {
      entrySceneId: 's1',
      scenes: [
        { id: 's1', title: 'א', narrative: `${rep}. היה קר מאוד.` },
        { id: 's2', title: 'ב', narrative: `בבוקר גיליתם: ${rep}. עכשיו תורכם.` },
      ],
    } as unknown as GameData
    const hits = lintRepetition(gd)
    expect(hits).toHaveLength(1)
    expect(hits[0].sceneId).toBe('s2')
  })

  it('משפטים קצרים או חזרה בתוך אותה סצנה — לא מדוגלים', () => {
    const gd = {
      entrySceneId: 's1',
      scenes: [
        { id: 's1', title: 'א', narrative: 'קדימה, לדרך. הפתעה גדולה מחכה לכם שם למטה. הפתעה גדולה מחכה לכם שם למטה.' },
        { id: 's2', title: 'ב', narrative: 'קדימה, לדרך.' },
      ],
    } as unknown as GameData
    expect(lintRepetition(gd)).toHaveLength(0)
  })
})

describe('lintKnownErrors — ביטויי-הכרזה קלישאתיים (הנוסחאות שבוטלו)', () => {
  const gdDialog = (drHoloDialog: string): GameData =>
    ({ scenes: [{ id: 's1', title: 'בדיקה', drHoloDialog }], entrySceneId: 's1' }) as unknown as GameData

  it('כל ארבעת ביטויי-ההכרזה מדוגלים, בכל הטיה', () => {
    for (const bad of [
      'תן לי להסביר את זה בעברית פשוטה: המקדש היה מרכז.',
      'תני לי להסביר את זה בעברית פשוטה: הכוורת חיה.',
      'השורה התחתונה היא שהמסחר ניצח.',
      'הנה למה זה חשוב לכם: גם היום מצביעים.',
      'הנה למה זה חשוב לך: גם היום מצביעים.',
      'הנה מה שאני רוצה שתזכרו: אמון הוא הבסיס.',
      'הנה מה שאני רוצה שתזכור: אמון הוא הבסיס.',
    ]) {
      expect(lintKnownErrors(gdDialog(bad)).some((h) => h.problem.includes('הכרזה')), bad).toBe(true)
    }
  })

  it('פניות מזמינות-תגובה ומהלכים ישירים — לא מדוגלים', () => {
    for (const ok of [
      'מה אתם הייתם עושים במקומו? לפעמים אין בחירה קלה.',
      'דמיינו רגע: כיכר עמוסה באלפי אנשים.',
      'האקלסיה היא פשוט האסיפה של כל האזרחים.',
      'איך תסבירו את זה לכיתה? נסו במילים שלכם.',
      'זה חשוב לכם כי גם היום, בבחירות לכיתה, כל קול נספר.',
    ]) {
      expect(lintKnownErrors(gdDialog(ok)), ok).toHaveLength(0)
    }
  })
})

describe('findForeignScriptWords + applyForeignWordReplacements — תיקון דליפות כתב זר', () => {
  it('מאתר מילים משובשות בכל שדות השיעור (כולל תשובות/זוגות/סיומים) ומחליף בבטחה', () => {
    const gd = {
      entrySceneId: 's1',
      scenes: [
        {
          id: 's1',
          title: 'ליד הפورتל',
          narrative: 'ד"ר הולו מורה על הפورتל שמרצד באור רך.',
          puzzle: {
            type: 'multipleChoice',
            question: 'מה תיעד דגה?',
            choices: [{ id: 'c1', text: 'את החיים האורбаני של פריז', isCorrect: true }],
          },
        },
      ],
      endingGood: { title: 'סיום', narrative: 'חזרתם דרך הפورتל.' },
    } as unknown as GameData

    const found = findForeignScriptWords(gd)
    expect(found.map((f) => f.word).sort()).toEqual(['האורбаני', 'הפورتל'])

    /* דוחה החלפה שעדיין מכילה תו זר, ומחיל רק החלפות עבריות תקינות */
    const changed = applyForeignWordReplacements(gd, {
      'הפورتל': 'הפורטל',
      'האורбаני': 'האורבני',
      'הפورتל2': 'הפورتל',
    })
    expect(changed.sort()).toEqual(['__endingGood__', 's1'])
    expect(gd.scenes[0].title).toBe('ליד הפורטל')
    expect(gd.scenes[0].narrative).toBe('ד"ר הולו מורה על הפורטל שמרצד באור רך.')
    expect(gd.scenes[0].puzzle?.choices?.[0].text).toBe('את החיים האורבני של פריז')
    expect((gd as unknown as { endingGood: { narrative: string } }).endingGood.narrative).toBe('חזרתם דרך הפורטל.')
    expect(findForeignScriptWords(gd)).toHaveLength(0)
  })
})

describe('resolveDifficultyLevels: הפרדת שכבת גיל וקושי חידות', () => {
  it('שומר על שני המחוונים נפרדים כששניהם הוגדרו', () => {
    expect(resolveDifficultyLevels({ writingLevel: 6, puzzleDifficulty: 12 })).toEqual({ readingLevel: 6, puzzleLevel: 12 })
  })
  it('נופל לשני אם רק אחד הוגדר (תאימות לאחור)', () => {
    expect(resolveDifficultyLevels({ puzzleDifficulty: 8 })).toEqual({ readingLevel: 8, puzzleLevel: 8 })
    expect(resolveDifficultyLevels({ writingLevel: 5 })).toEqual({ readingLevel: 5, puzzleLevel: 5 })
  })
})

describe('restoreGameDataSchema: אבטחת שחזור סנאפשוט', () => {
  it('מאשר gameData תקין ושומר שדות מטא של זמן ריצה', () => {
    const res = restoreGameDataSchema.safeParse({
      entrySceneId: 's1',
      readingScale: 7,
      factCheck: { status: 'done' },
      scenes: [{ id: 's1', title: 'פתיחה', narrative: 'טקסט', imageUrl: 'https://res.cloudinary.com/x.png' }],
    })
    expect(res.success).toBe(true)
    if (res.success) {
      expect((res.data as Record<string, unknown>).readingScale).toBe(7)
      expect((res.data as Record<string, unknown>).factCheck).toEqual({ status: 'done' })
    }
  })
  it('דוחה אובייקט חסר entrySceneId או בלי סצנות', () => {
    expect(restoreGameDataSchema.safeParse({ scenes: [] }).success).toBe(false)
    expect(restoreGameDataSchema.safeParse({ scenes: [{ id: 's1' }] }).success).toBe(false)
  })
})

describe('factCheckContent: כיסוי הסברים ושדות תשובה', () => {
  it('כולל explanationCorrect/Incorrect, אפשרויות, מבחן סיכום, השלמה ורצף', () => {
    const out = factCheckContent({
      entrySceneId: 's1',
      scenes: [
        {
          id: 's1',
          title: 'מחזור המים',
          narrative: 'הענן מתמלא.',
          puzzle: {
            type: 'multipleChoice',
            question: 'מהו משקע?',
            choices: [
              { id: 'a', text: 'גשם', isCorrect: true },
              { id: 'b', text: 'ערפל', isCorrect: false },
            ],
            explanationCorrect: 'גשם נופל מהענן.',
            explanationIncorrect: 'ערפל אינו משקע.',
          },
        },
        {
          id: 's2',
          title: 'סידור',
          narrative: 'סדרו.',
          puzzle: {
            type: 'sequenceOrder',
            question: 'סדרו שלבים',
            items: [
              { id: 'i1', text: 'התאדות' },
              { id: 'i2', text: 'התעבות' },
            ],
            correctOrder: ['i1', 'i2'],
          },
        },
      ],
    } as unknown as GameData)
    expect(out).toContain('הסבר לתשובה נכונה: גשם נופל מהענן.')
    expect(out).toContain('הסבר לתשובה שגויה: ערפל אינו משקע.')
    expect(out).toContain('אפשרות: ערפל')
    expect(out).toContain('סדר מסומן כנכון: 1. התאדות → 2. התעבות')
  })
})

describe('healStaleGeneration: ריפוי יצירה תקועה אחרי ריסטרט', () => {
  it('מרפא שיעור שתקוע על generating מעל 6 דקות ל-genError', () => {
    const now = Date.parse('2026-12-08T12:10:00Z')
    const gd: Record<string, unknown> = { generating: true, startedAt: '2026-12-08T12:00:00Z' }
    expect(healStaleGeneration(gd, 6 * 60_000, now)).toBe(true)
    expect(gd.generating).toBeUndefined()
    expect(typeof gd.genError).toBe('string')
  })
  it('לא נוגע ביצירה פעילה צעירה או בשיעור שכבר מוכן', () => {
    const now = Date.parse('2026-12-08T12:02:00Z')
    const fresh: Record<string, unknown> = { generating: true, startedAt: '2026-12-08T12:00:00Z' }
    expect(healStaleGeneration(fresh, 6 * 60_000, now)).toBe(false)
    expect(fresh.generating).toBe(true)
    const ready: Record<string, unknown> = { scenes: [{ id: 's1' }] }
    expect(healStaleGeneration(ready, 6 * 60_000, now)).toBe(false)
  })
})
