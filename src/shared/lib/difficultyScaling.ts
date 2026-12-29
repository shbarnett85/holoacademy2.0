/* ──────────────────────────────────────────────────────────────────────────
   כיול קושי מרכזי ל-HoloAcademy — **סקאלת 1–20 מאוחדת** (מפרט scale_20).

   מנעד ענק על 20 רמות: רמה 1 = תחתית מוחלטת (טריוויאלי), רמה 20 = תקרה מוחלטת
   (גם תלמיד חזק מאוד לא עובר בקלות). שכבות הגיל ממופות גן=4 … י"ג=17 (ראו
   difficultyCalibration). שני פרופילי עקומה:
   - **חידות**: כל הפרמטרים נעים במרווחים שווים על פני 1–20, אחרי תרגום רמת השכבה לרמה של ילדים אמיתיים
     (realLevel.ts): כיתה ו׳ (רמה 10) מקבלת אתגרים בקושי 7, וי״ב (16) בקושי 12.
   - **כתיבה/קריאה — לא-ליניארי**: מרווחים גדולים בנמוך, צפופים בגבוה (התפתחות
     קריאה — קפיצה גדולה בהתחלה, רוויה בהמשך). ראו narrativeStyleSpec.

   הקובץ pure (ללא DOM/Node), משמש את הקליינט (פאזל/חיפוש מילים/השלמה) ואת
   questPrompt.ts בשרת.
   ────────────────────────────────────────────────────────────────────────── */

import { realLevel } from './realLevel'

export const SCALE_MIN = 1
export const SCALE_MAX = 20

export function clampLevel(level: number | undefined): number {
  const n = Math.round(Number(level))
  if (!Number.isFinite(n)) return 10
  return Math.max(SCALE_MIN, Math.min(SCALE_MAX, n))
}

/* פריסה ליניארית של ערך על פני 1–20 → [from..to]. בפרמטרי האתגרים הערך הוא הרמה בפועל (realLevel), ולא רמת השכבה */
function lerp20(level: number, from: number, to: number): number {
  const l = clampLevel(level)
  return from + ((l - 1) / (SCALE_MAX - 1)) * (to - from)
}

/* תווית לכותרת הפרומפט */
export function difficultyLabel(level: number): string {
  const l = clampLevel(level)
  const r = realLevel(l)
  const band = r <= 4 ? 'קל מאוד' : r <= 8 ? 'קל' : r <= 12 ? 'בינוני' : r <= 16 ? 'קשה' : 'קשה מאוד'
  return `${l}/20 (${band})`
}

/* ── תקציב פסילות/ניסיונות — **קבוע בכל הרמות** (לא תלוי-רמה) ──
   הרמה משנה רק את גודל/מורכבות האתגר (זוגות/חלקים/אורך רצף/קושי המילה), לא את
   מספר הפסילות — הוגנות נתפסת. הפסילות עדיין נספרות לכיול 60/80; רק התקרה קבועה.
   קבועים מרוכזים כאן לכיוונון קל. */
export const FAIL_BUDGET = {
  memoryMistakes: 10,
  matchPairsMistakes: 4,
  tileSwapBadSwaps: 5,
  wordCompletionAttempts: 3,
  sequenceOrderAttempts: 3,
  hangmanWrong: 6,
} as const

/* אורך משפט מרבי מומלץ (מילים) — **לוולידציה תוכנתית רכה בלבד**, לא מוזרק לפרומפט.
   לא-ליניארי: עולה מהר בנמוך, מתרווח בגבוה. */
export function maxSentenceWords(level: number): number {
  const l = clampLevel(level)
  if (l <= 5) return 8
  if (l <= 8) return 10
  if (l <= 10) return 12
  if (l <= 13) return 15
  if (l <= 16) return 18
  if (l <= 18) return 28
  return 40
}

/* ── קצב אפקט ההקלדה (typewriter) לפי רמת הקריאה (1–20) ──
   נמוך = איטי, גבוה = מהיר. רצפה/תקרה כדי שאף קצה לא יהיה קיצוני. */
/* השהיה **לתו** — ולכן מספר גדול יותר = הקלדה איטית יותר. הקצוות הם ה-baseline
   היחיד: כל הרמות שביניהן נגזרות מהם ב-lerp ומתכווננות איתם אוטומטית.
   כוונון אחרון: חצי מהמקור (45→90) ואז החשה של 15% (90→78, 24→21). */
export const TYPING_MS_SLOW = 78 /* רמה 1 — האיטי ביותר */
export const TYPING_MS_FAST = 21 /* רמה 20 — המהיר ביותר */
export function typingDelayMs(scale: number): number {
  return Math.round(lerp20(scale, TYPING_MS_SLOW, TYPING_MS_FAST))
}

/* ── רמת ניסוח הטקסט (1–20): איך מדברים אל ילדים אמיתיים בשכבה הזאת ──
   מכוון לתלמיד הטיפוסי בישראל של 2026 ולא לתלמיד של תוכנית הלימודים (realLevel.ts). אורך המשפט המרבי זהה ל-maxSentenceWords.
   הדוגמאות עצמן כתובות ברמה שהן מדגימות: המודל מחקה אותן יותר משהוא מציית להוראות. */
export function narrativeStyleSpec(level: number): string {
  const l = clampLevel(level)
  const max = maxSentenceWords(l)
  const base = `עברית תקנית, טבעית וברורה, כמו שמורה טובה מסבירה בעל פה. עד ${max} מילים במשפט, ורעיון אחד בכל משפט.`
  if (l <= 5)
    return `${base} לגן ולכיתה א': מילים שילד בן חמש או שש אומר בבית. רק דברים שאפשר לראות, לשמוע או לגעת בהם. דוגמת טון: "הזקן קם. הוא הראה לכם כד ישן. בתוך הכד יש סוד."`
  if (l <= 6)
    return `${base} לכיתה ב': מילים של יום-יום בלבד. דוגמת טון: "הזקן קם והלך אל כד גדול. הוא אמר בשקט: 'בתוך הכד יש מפה. אף אחד לא יודע עליה.'"`
  if (l <= 8)
    return `${base} לכיתות ג'–ד': מילים שהילדים אומרים בעצמם. דוגמת טון: "הזקן הלך אל הכד שמאחורי הספסל. 'יש פה מפה,' הוא אמר. 'היא מראה איפה החיילים מתחבאים.'"`
  if (l <= 10)
    return `${base} לכיתות ה'–ו': שפה פשוטה של שיחה, בלי מילים ספרותיות ("שקטה" לא "שוקטת", "הסתכל" לא "הביט", "עמד" לא "ניצב") ובלי מילים של ספר לימוד ("התרחש", "מהווה", "באמצעות", "בעקבות"). דוגמת טון: "הזקן התקרב אל הכד והוציא ממנו מפה. 'מי שמחזיק במפה הזאת יודע איפה האויב,' הוא אמר. 'אל תראו אותה לאף אחד.'"`
  if (l <= 13)
    return `${base} לחטיבת הביניים: עברית של היום, ישירה ועניינית. לא ילדותית, אבל גם לא גבוהה: מילה ספרותית או מילה של מאמר ("השלכות", "מהותי", "לנוכח", "רכיב") מוחלפת במילה פשוטה. דוגמת טון: "שלושה אנשים סיפרו לשופט שלושה סיפורים שונים. אחד מהם שיקר. השופט ידע שאם יטעה, אדם חף מפשע, כלומר מישהו שלא עשה כלום, ישב בכלא."`
  if (l <= 16)
    return `${base} לתיכון: עברית של היום, חדה וברורה, כמו כתבה טובה לבני נוער. מדברים אליהם כמו אל אנשים בוגרים, במילים פשוטות. רעיון מופשט מגיע תמיד עם דוגמה מהחיים. בלי סגנון מליצי ובלי שפה של מאמר. דוגמת טון: "למלכה היה כוח, אבל הכוח הזה היה תלוי באחרים. אם שני אצילים, כלומר אנשים עשירים עם צבא משלהם, היו עוזבים אותה, היא הייתה נשארת לבד."`
  return `${base} ללומדים בוגרים: עברית מדויקת, בהירה ועכשווית. הקושי הוא ברעיון ולא במילים, ומילה יומיומית עדיפה על ספרותית.
**אסור רגיסטר ארכאי-מליצי** — לא "קופאות אתכם", לא "חייה תלויים בשיער דק", לא "בהדר עתיק", לא "לבה דופקת מתוך טקס עגום".
**עמק ברעיון אחד — אל תדחוס אירועים רבים בפסקה אחת.**
דוגמת טון (מורכב אך עכשווי): "מי שמחזיק בכתר מחזיק בכוח — אבל גם בסכנה. כל בעל ברית באולם הזה יכול להפוך ליריב ברגע שהמאזן זז, ואליזבת מבינה את זה טוב מכולם."`
}

/* ── רב-ברירה / מבחן סיכום (ליניארי על 1–20) ── */
export interface ChoiceScale {
  optionCount: number
  guidance: string
}

export function scaleMultipleChoice(level: number): ChoiceScale {
  const l = realLevel(level)
  const optionCount = l <= 4 ? 3 : l <= 12 ? 4 : l <= 16 ? 5 : 6
  const guidance =
    l <= 4
      ? 'שאלה על דבר אחד שהשיעור אמר במפורש. התשובות השגויות שגויות בבירור למי שקרא את העמוד.'
      : l <= 8
        ? 'שאלה על רעיון אחד שהשיעור הסביר, במקרה דומה או במילים אחרות. תשובה שגויה אחת נשמעת סבירה, והאחרות נפסלות בקלות אחרי קריאה.'
        : l <= 12
          ? 'שאלה על סיבה ותוצאה שהשיעור הסביר, או על יישום של כלל אחד במקרה חדש. התשובות השגויות הן טעויות שתלמידים באמת עושים, ומי שהבין את ההסבר פוסל אותן.'
          : l <= 16
            ? 'רעיון מופשט הדורש ניתוח/יישום/השוואה בין מושגים. מסיחים מתעתעים הקרובים לתשובה (טעויות תפיסה נפוצות).'
            : 'הרעיון בשיא עומקו — מתח/ניואנס/חשיבה ביקורתית בין מושגים קרובים. מסיחים שכמעט נכונים, הבחנה דקה מאוד שגם תלמיד חזק עלול לפספס.'
  return { optionCount, guidance }
}

export function scaleFinalQuiz(level: number): ChoiceScale {
  const base = scaleMultipleChoice(level)
  return { optionCount: base.optionCount, guidance: base.guidance + (realLevel(level) <= 12 ? ' כל שאלה בודקת רעיון מרכזי אחד שהשיעור לימד, במילים אחרות.' : ' השאלות אינטגרטיביות ומחברות בין נושאים שונים בשיעור.') }
}

/* ── נכון / לא נכון ── */
export function scaleTrueFalse(level: number): { guidance: string } {
  const l = realLevel(level)
  const guidance =
    l <= 4
      ? 'משפט קצר על דבר אחד שהשיעור אמר במפורש. קל מאוד להחליט.'
      : l <= 8
        ? 'משפט קצר על רעיון שהשיעור הסביר. בלי שלילה כפולה ובלי מלכודות ניסוח.'
        : l <= 12
          ? 'משפט על סיבה ותוצאה שהשיעור הסביר, או טעות נפוצה שהשיעור תיקן. בלי מלכודות ניסוח.'
          : l <= 16
            ? 'הצהרה רב-שכבתית עם ניואנס — חלקה נכון וחלקה לא, דורשת הבחנה מושגית.'
            : 'ניואנס עדין מאוד: טעות תפיסה נפוצה שנשמעת נכונה לחלוטין, או דיוק מושגי שגם תלמיד חזק עלול לפספס.'
  return { guidance }
}

/* ── פאזל הזזה — ליניארי: 2x2 (רמה 1) → 6x6 (רמה 20). תקציב "החלפות גרועות" יורד. */
export function scaleTileSwap(level: number): { gridSize: number; maxBadSwaps: number } {
  const l = realLevel(level)
  const gridSize = Math.round(lerp20(l, 2, 6)) /* 2 → 6 — הרמה משנה רק את גודל הרשת */
  return { gridSize, maxBadSwaps: FAIL_BUDGET.tileSwapBadSwaps } /* פסילות קבועות */
}

/* ── חיפוש מילים (ליניארי) ── */
export type WordSearchDir = 'horizontal' | 'vertical' | 'reverse' | 'diagonal'
export interface WordSearchScale {
  gridSize: number
  wordCount: number
  directions: WordSearchDir[]
  timeSec: number
  decoyBias: number
  guidance: string
}

export function scaleWordSearch(level: number): WordSearchScale {
  const l = realLevel(level)
  const gridSize = Math.round(lerp20(l, 6, 18)) /* 6 → 18 */
  const wordCount = Math.round(lerp20(l, 3, 14)) /* 3 → 14 */
  const timeSec = Math.round(lerp20(l, 300, 45)) /* 300 → 45 */
  const decoyBias = Math.round(lerp20(l, 0, 0.85) * 100) / 100 /* 0 → 0.85 */
  const directions: WordSearchDir[] =
    l <= 4
      ? ['horizontal']
      : l <= 8
        ? ['horizontal', 'vertical']
        : l <= 12
          ? ['horizontal', 'vertical', 'reverse']
          : ['horizontal', 'vertical', 'reverse', 'diagonal']
  const guidance =
    l <= 6
      ? 'מילות מפתח בסיסיות, קצרות ובולטות מחומר הלימוד.'
      : l <= 12
        ? 'מילים מרכזיות מחומר הלימוד, חלקן ארוכות יותר.'
        : 'מילים ארוכות/נדירות ומדויקות מחומר הלימוד — מושגי ליבה, לא מילות קישור.'
  return { gridSize, wordCount, directions, timeSec, decoyBias, guidance }
}

/* ── זיכרון: רק כמויות זוגות שיוצרות ריבוע או מלבן שלם ומאוזן (יחס צלעות ≤ 2, בלי שורה חלקית) ──
   2→2×2, 3→3×2, 4→4×2, 6→4×3, 8→4×4, 9→6×3, 10→5×4, 12→6×4, 14→7×4 */
export const VALID_MEMORY_PAIR_COUNTS = [2, 3, 4, 6, 8, 9, 10, 12, 14] as const

export function isRectangularMemoryPairCount(pairCount: number): boolean {
  if (pairCount <= 1) return pairCount >= 0
  const cards = pairCount * 2
  let short = 1
  for (let d = 1; d * d <= cards; d++) if (cards % d === 0) short = d
  return (cards / short) / short <= 2
}

/* בשיעורים קיימים עם מספר זוגות שיוצר שורה חלקית (למשל 7→14 קלפים, 5→10 קלפים) —
   מצמצמים בזוג אחד למלבן השלם הקרוב כדי שהלוח תמיד יהיה מלבן או ריבוע מלא */
export function fitRectangularMemoryPairs<T>(pairs: readonly T[]): T[] {
  let n = pairs.length
  while (n > 2 && !isRectangularMemoryPairCount(n)) n--
  return n === pairs.length ? [...pairs] : pairs.slice(0, n)
}

export function scaleMemory(level: number): { pairCount: number; maxMistakes: number; guidance: string } {
  const l = realLevel(level)
  const target = lerp20(l, 2, 14) /* 2 → 14 — הרמה משנה רק את מספר הזוגות */
  /* הצמדה לערך הקרוב ביותר שיוצר ריבוע או מלבן שלם ומאוזן */
  let pairCount: number = VALID_MEMORY_PAIR_COUNTS[0]
  for (const cand of VALID_MEMORY_PAIR_COUNTS) {
    if (Math.abs(cand - target) < Math.abs(pairCount - target)) pairCount = cand
  }
  const maxMistakes = FAIL_BUDGET.memoryMistakes /* פסילות קבועות */
  const guidance =
    l <= 6
      ? 'התאמת מושג↔הגדרה קצרה וברורה מאוד; הזוגות שונים זה מזה בעליל.'
      : l <= 12
        ? 'התאמת מושג להסבר קצר במילים פשוטות. כל מושג כבר הוסבר בשיעור.'
        : 'התאמת מושג↔הגדרה הדורשת ידע אמיתי — לא זיכרון מיקום בלבד. כלול מושגים קרובים/דומים מאוד כך שצריך להבין לעומק את ההגדרה כדי להתאים נכון.'
  return { pairCount, maxMistakes, guidance }
}

/* ── התאמת זוגות (ליניארי): 3 זוגות שונים בעליל → 6 זוגות קרובים (6 שורות הן מה שנכנס בלי גלילה). הכול גלוי, ולכן הקושי הוא בידע ובמספר הזוגות ── */
export function scaleMatchPairs(level: number): { pairCount: number; maxMistakes: number; guidance: string } {
  const l = realLevel(level)
  const pairCount = Math.round(lerp20(l, 3, 6))
  const maxMistakes = FAIL_BUDGET.matchPairsMistakes
  const guidance =
    l <= 6
      ? 'המושגים שונים זה מזה בעליל, וההסבר פשוט וקונקרטי.'
      : l <= 12
        ? 'כל מושג כבר הוסבר בשיעור. ההסבר מנוסח במילים פשוטות אחרות ולא חוזר על המושג.'
        : 'מושגים קרובים מאוד שקל להתבלבל ביניהם, כך שצריך להבין לעומק את ההבדל כדי להתאים נכון.'
  return { pairCount, maxMistakes, guidance }
}

/* ── השלמת מילים (ליניארי): חלל אחד + בנק 8 → 3 חללים + ללא בנק ── */
export function scaleWordCompletion(level: number): { wordBankSize: number; blankCount: number; maxAttempts: number; guidance: string } {
  const l = realLevel(level)
  const wordBankSize = l <= 4 ? 8 : l <= 8 ? 6 : l <= 10 ? 5 : l <= 12 ? 4 : l <= 16 ? 3 : 0
  const blankCount = l <= 8 ? 1 : l <= 14 ? 2 : 3
  const maxAttempts = FAIL_BUDGET.wordCompletionAttempts /* ניסיונות קבועים */
  const guidance =
    l <= 6
      ? 'חלל אחד על מילת ליבה קלה, ובנק מילים נדיב ובולט.'
      : l <= 14
        ? 'חלל על מילה מרכזית שהשיעור לימד, ובנק מילים קצר. רק מילה אחת מתאימה למשפט.'
        : 'מספר חללים על מושגים מדויקים/נדירים הדורשים שליטה עמוקה, ללא בנק מילים כלל (הקלדה חופשית).'
  return { wordBankSize, blankCount, maxAttempts, guidance }
}

/* ── חידת סדר (ליניארי): 3 פריטים → 9 פריטים ── */
export function scaleSequenceOrder(level: number): { itemCount: number; maxAttempts: number; guidance: string } {
  const l = realLevel(level)
  const itemCount = Math.round(lerp20(l, 3, 9)) /* 3 → 9 — הרמה משנה רק את אורך הרצף */
  const maxAttempts = FAIL_BUDGET.sequenceOrderAttempts /* ניסיונות קבועים */
  const guidance =
    l <= 6
      ? 'מעט פריטים עם הבדלים גדולים וברורים ביניהם (קל מאוד למקם).'
      : l <= 12
        ? 'סדר שהשיעור סיפר עליו במפורש, עם הבדל ברור בין פריט לפריט.'
        : 'הרבה פריטים עם הבדלים עדינים מאוד (פרקי זמן קרובים/שלבים סמוכים) — גם תלמיד חזק עלול לטעות.'
  return { itemCount, maxAttempts, guidance }
}

/* ── שאלת מוסר (moralDilemma) — אין כיול 60/80. עומק נגזר מ-moralDilemmaDepth. ── */
export function scaleMoralDilemma(level: number): { choiceCount: number; guidance: string } {
  const l = realLevel(level)
  const choiceCount = l <= 6 ? 2 : l <= 14 ? 3 : 4
  const guidance =
    l <= 6
      ? 'דילמה פשוטה וברורה — בחירה אחת "טובה" ואחת פחות, ברמה רגשית בסיסית (לחלוק/לא לחלוק, לעזור/להתעלם). ההשלכות ישירות ומובנות.'
      : l <= 14
        ? 'דילמה מהחיים שבה לכל בחירה יש מחיר ברור. המצב מוסבר בשניים-שלושה משפטים פשוטים, והתלמידים מבינים מיד מה מפסידים בכל בחירה.'
        : 'קונפליקט ערכי עמוק (נאמנות מול צדק, הכלל מול הפרט, אמת מול חמלה) — טרייד-אופים אמיתיים ללא מוצא נקי. ההשלכות עשירות ולעיתים הבחירה ה"נכונה מוסרית" גובה את המחיר הגבוה ביותר.'
  return { choiceCount, guidance }
}

/* עומק הדילמה = min(רמת הגיל, רמת הטקסט) — שניהם כבר על 1–20. שני הצירים נדרשים
   (בשלות רגשית מהגיל + יכולת קוגניטיבית מהטקסט) — הנמוך קובע. עקיפת מורה גוברת. */
export function moralDilemmaDepth(ageLevel: number | undefined, textLevel: number | undefined, override?: number): number {
  if (override != null && Number.isFinite(override)) return clampLevel(override)
  const age = Number.isFinite(Number(ageLevel)) ? Number(ageLevel) : 8
  const text = Number.isFinite(Number(textLevel)) ? Number(textLevel) : 10
  return clampLevel(Math.min(age, text))
}

/* ── זיהוי קוד / hangman (ליניארי): 10 ניחושים + מושג מוכר → 2 ניחושים + מושג נדיר ── */
export function scaleHangman(level: number): { maxWrong: number; guidance: string } {
  const l = realLevel(level)
  const maxWrong = FAIL_BUDGET.hangmanWrong /* ניסיונות קבועים (6); הרמה משנה רק את קושי המילה */
  const guidance =
    l <= 4
      ? 'מושג קצר ומוכר מאוד (3-5 אותיות), והרמז ישיר וכמעט חושף את התשובה.'
      : l <= 8
        ? 'מילה שהשיעור לימד והילדים כבר ראו כתובה, ורמז ברור במילים פשוטות.'
        : l <= 12
          ? 'מושג שהשיעור לימד והסביר, ורמז שמתאר אותו במילים אחרות.'
          : l <= 16
            ? 'מושג ארוך/פחות שכיח, ורמז עקיף שדורש חשיבה.'
            : 'מושג נדיר/ארוך מאוד, ורמז עקיף ומאתגר שגם תלמיד חזק יתקשה בו.'
  return { maxWrong, guidance }
}
