/* ──────────────────────────────────────────────────────────────────────────
   plainWords: קריאה אחת של השיעור "בעיניים של תלמיד/ה בשכבה", אחרי היצירה ולפני כל שאר הבדיקות.
   שתי שאלות בלבד:
   1. יש מילה או מונח שרוב הילדים בשכבה לא מכירים, ושלא הוסברו? ← מחליפים במילה פשוטה או מוסיפים הסבר קצר.
   2. יש שאלה שהתשובה שלה לא נלמדה בשיעור לפניה? ← מוסיפים את הידע החסר לעמוד (בלי לגלות את התשובה).
   הפרומפט כבר דורש את שניהם; זו רשת הביטחון. הכותב לא רואה את המילים שהוא רגיל אליהן, וקורא נפרד כן.
   תשובות, אפשרויות, זוגות ומילות המשחק לא נערכים כאן (הם קשורים למנגנון האתגר): מונח קשה בתשובה מוסבר בעמוד.
   best-effort: כשל משאיר את השיעור כמו שהוא. מה שלא תוקן חוזר כאזהרה למורה.
   ────────────────────────────────────────────────────────────────────────── */
import type { GameData } from './questSchemas.js'
import { checkAnswerConsistency, extractJson } from './questSchemas.js'
import { countStudentViolations, listTextSlots, type TextSlot } from './studentAddress.js'
import { STUDENT_ADDRESS_RULE } from '../prompts/questPrompt.js'
import { hardWordsRule, realStudent } from '../../../src/shared/lib/realLevel.js'
import { maxSentenceWords } from '../../../src/shared/lib/difficultyScaling.js'
import { levelToGradeLabel } from '../../../src/shared/lib/difficultyCalibration.js'
import { callClaude, generationModel } from './claudeCalls.js'
import { callGeminiJSON } from './gemini.js'
import { engineFor } from './modelRouter.js'
import { error as logError } from './log.js'

const EDITABLE = new Set(['title', 'narrative', 'dialog', 'question', 'explanation', 'quiz', 'situation', 'consequence', 'unlockText'])
const PUZZLE_FIELDS = new Set(['question', 'explanation', 'quiz'])

export interface PlainWordsResult {
  changed: number
  rejected: number
  /* מילים שלא הוסברו, ושאלות שלא נלמדו, שהקריאה לא הצליחה לתקן */
  left: string[]
  failed: boolean
}

const words = (t: string): number => t.split(/\s+/).filter(Boolean).length
const plain = (t: string): string => t.replace(/[\u0591-\u05C7]/g, '')

/* מה שהתלמיד צריך לענות, בלי עריכה: כדי שהקורא ידע איזה ידע נדרש */
function answersOf(gd: GameData, sceneId: string): string | undefined {
  const p = gd.scenes.find((s) => s.id === sceneId)?.puzzle as Record<string, unknown> | undefined
  if (!p) return undefined
  const { type, choices, answer, answers, sentence, words: hidden, pairs, items, correctOrder, questions } = p
  const quiz = Array.isArray(questions) ? (questions as { options?: string[]; correctIndex?: number }[]).map((q) => ({ options: q.options, correctIndex: q.correctIndex })) : undefined
  return JSON.stringify({ type, choices, answer, answers, sentence, words: hidden, pairs, items, correctOrder, quiz })
}

export function buildPlainWordsPrompt(gd: GameData, level: number): string {
  const grade = levelToGradeLabel(level)
  const slots = listTextSlots(gd)
  const pages = [...gd.scenes.map((s) => s.id), '__endingGood__', '__endingBad__'].map((id) => ({
    page: id,
    text: Object.fromEntries(slots.filter((s) => s.sceneId === id && EDITABLE.has(s.field)).map((s) => [s.key, s.get()])),
    answers: answersOf(gd, id),
  })).filter((p) => Object.keys(p.text).length > 0)
  return `קראו את השיעור הבא, עמוד אחרי עמוד לפי הסדר, בעיניים של תלמיד/ה טיפוסי/ת בשכבת ${grade} בישראל של 2026.
מי התלמיד: ${realStudent(level).reads}

${hardWordsRule(grade)}

תקנו **רק** שני דברים:
1. **מילה, מונח, שם או ביטוי שרוב הילדים בשכבה לא מכירים, ושלא הוסברו עד לנקודה הזאת בשיעור.** לפי הסדר הזה: (א) שם, תואר או פרט שאף שאלה לא צריכה אותו: מוחקים אותו או אומרים אותו במילים פשוטות. (ב) מילה רגילה שיש לה מקבילה פשוטה: מחליפים. (ג) רק מונח שהשיעור באמת מלמד: מוסיפים הסבר קצר (עד 10 מילים) בפעם הראשונה שהוא מופיע. מונח שמופיע רק בתשובות: מסבירים אותו בעמוד ("narrative") שלפני השאלה או בעמוד שלה.
2. **שאלה שמי שקרא את השיעור עד אליה לא יכול לענות עליה**, כי הידע לא נאמר. מוסיפים משפט קצר אחד עם הידע החסר ל-"narrative" של עמוד קודם או של אותו עמוד. מלמדים את הרעיון, **בלי** להעתיק את התשובה הנכונה כמו שהיא כתובה.

כללים:
- כל מה שלא צריך תיקון לא מוחזר. לא משפרים סגנון ולא משנים את הסיפור או את הסדר.
- פוגשים מילה שגויה שנשמעת דומה למילה הנכונה ("פרצו למבצע" במקום "פרצו למבצר")? מתקנים אותה.
- מוסיפים רק מידע שבטוח שהוא נכון. לא משנים מה נכון ומה לא נכון, ולא נוגעים ב-"answers" (הן לקריאה בלבד).
- מילים מעולם המשחק, שהתלמידים פוגשים בכל שיעור, לא מחליפים ולא מסבירים: פורטל, מעבדה, קריסטלים, גבישים, מכשיר הקריסטלים, ד״ר הולו.
- "drHoloDialog" (מפתחות שמסתיימים ב-dlg) לא מגלה תשובה.
- עד ${maxSentenceWords(level)} מילים במשפט: הסבר שמאריך משפט הופך למשפט נפרד. עמוד לא מתארך ביותר מ-15 מילים. עברית תקינה, עם התאמת מין ומספר.
${STUDENT_ADDRESS_RULE}

החזירו JSON תקין בלבד:
{ "changes": { "<key>": "הטקסט המלא של המקטע אחרי התיקון" }, "left": ["דבר שלא הצלחתם לתקן, במשפט קצר למורה"] }
אין מה לתקן? החזירו { "changes": {}, "left": [] }.

${JSON.stringify(pages)}`
}

/* האם מותר לקבל את הנוסח החדש של מקטע */
function acceptable(gd: GameData, slot: TextSlot, next: string): boolean {
  const before = slot.get()
  const extra = slot.field === 'title' ? 3 : slot.field === 'narrative' ? 22 : 12
  if (!next.trim() || words(next) > words(before) + extra) return false
  if (countStudentViolations(next, slot.voice) > countStudentViolations(before, slot.voice)) return false
  if (/[A-Za-z]{3,}/.test(next) && !/[A-Za-z]{3,}/.test(before)) return false
  /* רמז של "זיהוי קוד" או של השלמת מילים לא יכיל את התשובה עצמה */
  const p = gd.scenes.find((s) => s.id === slot.sceneId)?.puzzle
  const answer = plain(String((p as { answer?: unknown } | undefined)?.answer ?? '')).trim()
  if (slot.field === 'question' && answer.length > 1 && plain(next).includes(answer) && !plain(before).includes(answer)) return false
  return true
}

export async function fixHardWords(gd: GameData, opts: { level: number; call?: (prompt: string) => Promise<string> }): Promise<PlainWordsResult> {
  const result: PlainWordsResult = { changed: 0, rejected: 0, left: [], failed: false }
  try {
    const prompt = buildPlainWordsPrompt(gd, opts.level)
    const read = opts.call ?? ((p: string) => engineFor('phrasing') === 'gemini'
      ? callGeminiJSON('', p, 16000)
      : callClaude([{ role: 'user', content: p }], undefined, { model: generationModel() }))
    /* תשובה שאינה JSON תקין (גרשיים בתוך טקסט עברי): ניסיון אחד נוסף, הקריאה קצרה */
    const parse = async (p: string) => extractJson(await read(p)) as { changes?: unknown; left?: unknown } | null
    const parsed = await parse(prompt).catch((err: unknown) => {
      if (!(err instanceof SyntaxError)) throw err
      return parse(`${prompt}\n\nשימו לב: JSON תקין בלבד. גרשיים בתוך טקסט נכתבים כ-׳ או כ-\\".`)
    })
    const changes = parsed?.changes && typeof parsed.changes === 'object' ? (parsed.changes as Record<string, unknown>) : {}
    const slots = new Map(listTextSlots(gd).filter((s) => EDITABLE.has(s.field)).map((s) => [s.key, s]))
    const blockedBefore = checkAnswerConsistency(gd).blocking.length
    const undo: { slot: TextSlot; before: string }[] = []
    for (const [key, value] of Object.entries(changes)) {
      const slot = slots.get(key)
      if (!slot || typeof value !== 'string' || !acceptable(gd, slot, value)) { result.rejected++; continue }
      const before = slot.get()
      if (before === value.trim()) continue
      slot.set(value.trim())
      undo.push({ slot, before })
    }
    /* שאלה או הסבר שנוסחו מחדש וסותרים עכשיו את התשובה: חוזרים לנוסח המקורי של כל האתגרים */
    if (checkAnswerConsistency(gd).blocking.length > blockedBefore) {
      for (const u of undo) if (PUZZLE_FIELDS.has(u.slot.field)) { u.slot.set(u.before); result.rejected++ }
    }
    result.changed = undo.filter((u) => u.slot.get() !== u.before).length
    result.left = (Array.isArray(parsed?.left) ? parsed.left : []).filter((x): x is string => typeof x === 'string' && !!x.trim()).slice(0, 4)
  } catch (err) {
    result.failed = true
    logError('[plain] קריאת השיעור בעיניים של תלמיד נכשלה:', err instanceof Error ? err.message : err)
  }
  return result
}
