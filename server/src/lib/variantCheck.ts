import { checkAnswerConsistency, extractJson, lintDetachedClitics, lintHighRegister, lintKnownErrors, type GameData } from './questSchemas.js'
import { buildPuzzleParts, buildTextPart, puzzleProofText, storyOnly, storyTextOf, withPuzzleProofText, type PuzzleJob, type PuzzlePart, type TextPart } from './questVariants.js'
import { callClaude } from './claudeCalls.js'
import { callGeminiJSON } from './gemini.js'
import { engineFor } from './modelRouter.js'
import { STUDENT_ADDRESS_RULE } from '../prompts/questPrompt.js'
import { levelToGradeLabel } from '../../../src/shared/lib/difficultyCalibration.js'
import { info, error as logError } from './log.js'

/* ── הגהה של חלקי הגרסאות האישיות, לפני שהם משותפים ─────────────────────────
   חלק של גרסה אישית נכתב פעם אחת לרמה ומגיע לכל התלמידים באותה רמה, ואין מורה שעובר עליו.
   לכן כל חלק שנכתב עובר הגהה, פעם אחת, לפני שהוא נשמר ומשותף.

   למה לא הבודק של יצירת שיעור (runFactCheck): הוא נמדד כאן על חלקים אמיתיים, והוא רועש מדי למקום שאין בו
   מורה שמסנן: הוא סימן חידת נכון/לא נכון תקינה כ"שגיאה עובדתית" (ההיגד שקרי בכוונה), קבע ש"ים" נקבה,
   והתיקון הממוקד שינה משמעות של משפט. ההגהה כאן היא קריאה ייעודית ב-Sonnet, עם כלל "בספק: לא לגעת".

   · טקסט הסיפור: המגיה מקבל את הנוסח שנכתב לרמה ואת הטקסט המקורי של השיעור (שנבדק ואושר). המקור קובע
     את המשמעות, הנוסח קובע את רמת הניסוח. מוחזרים רק מקטעים שתוקנו.
   · אתגר: לכל אתגר אחד משלושה: תקין, תיקון של שדות טקסט, או פסילה (התשובה המסומנת שגויה, זוג שלא מתאים).
     אתגר שנפסל, או שהתשובה המסומנת שלו סותרת את ההסבר (בדיקה בלי מודל), לא משותף: התלמידים מקבלים את
     האתגר של השיעור, שנבדק ביצירה ועבר את עיני המורה. תיקון לא משנה מבנה, מזהים או תשובה מסומנת.
   · הלינטים הדטרמיניסטיים (סיומת תלושה, משלב ספרותי, שגיאות ידועות) נמסרים למגיה כממצאים ודאיים.

   המגיה לא זמין או שהתשובה שלו לא תקינה: החלק נשאר כמו שנכתב, ונרשם בלוג.
   כיבוי: VARIANT_CHECK=0. */

const enabled = (): boolean => process.env.VARIANT_CHECK !== '0'
const msg = (err: unknown): string => (err instanceof Error ? err.message : String(err))
const words = (s: string): number => s.trim().split(/\s+/).filter(Boolean).length
/* תיקון לא מאריך: הטקסט צריך להמשיך להיכנס במסך של התלמיד */
const tooLong = (before: string, after: string): boolean => words(after) > Math.ceil(words(before) * 1.3) + 3

const call = async (role: 'variantText' | 'variantPuzzles', system: string, user: string): Promise<Record<string, unknown>> => {
  const raw = engineFor(role) === 'gemini' ? await callGeminiJSON(system, user, 12000) : await callClaude([{ role: 'user', content: user }], system)
  const json = extractJson(raw)
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('התשובה אינה אובייקט JSON')
  return json as Record<string, unknown>
}

type Lint = { sceneId: string; problem: string; correction?: string }
const lintsOf = (gd: GameData, level: number): Lint[] => [...lintDetachedClitics(gd), ...lintHighRegister(gd, level), ...lintKnownErrors(gd)]
const lintLine = (l: Lint): string => `• ${l.problem}${l.correction ? ` → ${l.correction}` : ''}`
const levelLabel = (level: number): string => `שכבת ${levelToGradeLabel(level)}, רמה ${level}/20`

const TEXT_RULES = `אתה מגיה עברית של טקסט לימודי לילדים. לפניך טקסט של שיעור שנכתב מחדש לרמת קריאה אחרת ("הנוסח לבדיקה"), ולצידו הטקסט המקורי של השיעור, שכבר נבדק ואושר ("המקור"). שניהם JSON של key→מקטע, עם אותם keys.

מצא במקטעים של הנוסח לבדיקה **שגיאות ודאיות** ותקן אותן. שגיאה ודאית היא רק אחת מאלה:
1. מילה שאינה קיימת, צורת פועל מומצאת, או מילה שנשמעת דומה אך משמעותה אחרת.
2. אי-התאמה במין, במספר או בזמן (למשל משפט בהווה שפועל אחד בו בעבר: "הירח משך את המים, וזה מה שגורם לגאות" → "מושך").
3. צירוף שאינו עברית: כינוי שלא חובר למילת היחס ("מול אתכם" → "מולכם", "סביב אתכם" → "סביבכם"), ניב שבור, פועל שלא מתאים למושא שלו ("זורחת אור" → "מפיצה אור"), תרגום מילולי.
4. משפט שבור, חסר נושא, או לא מובן בקריאה ראשונה.
5. משמעות שהשתנתה לעומת המקור: מי מדבר אל מי, מי עושה מה, עובדה, מספר, שם, או מונח מקצועי שהתעוות.
6. פנייה אל התלמידים שאינה בלשון רבים.

כללים:
• המקור קובע את **המשמעות**; הנוסח לבדיקה קובע את **רמת הניסוח**. התיקון אומר את מה שהמקור אומר, במילים פשוטות כמו בנוסח לבדיקה. אל תחזיר את הניסוח המורכב של המקור.
• שנה רק את מה ששגוי, ורק במקטע שבו השגיאה. אל תשפר סגנון, אל תחליף מילה תקינה במילה אחרת, ואל תאריך את המקטע.
• פישוט, קיצור או ניסוח אחר מהמקור אינם שגיאה. מקטע תקין לא מוחזר. **בספק: אל תתקן.**
• אל תוסיף ניקוד ואל תסיר ניקוד קיים.
• ${STUDENT_ADDRESS_RULE}

החזר JSON בלבד, בלי טקסט נוסף: { "<key>": "<המקטע המתוקן, במלואו>" } ובו רק המקטעים שתיקנת. אין מה לתקן: {}`

/* הגהה של טקסט סיפור שנכתב לרמה, מול הטקסט המקורי של השיעור. מחזיר את הטקסט אחרי התיקונים (או כמו שהוא) */
export async function proofreadText(base: GameData, part: TextPart, level: number): Promise<TextPart> {
  const lints = lintsOf(storyOnly(base, part), level)
  /* המקור בחלק הקבוע של הפרומפט: זהה בכל הרמות של אותו שיעור, ולכן ההגהה של הרמה הבאה קוראת אותו מהמטמון של המודל */
  const system = `${TEXT_RULES}\n\n## המקור (נבדק ואושר)\n${JSON.stringify(storyTextOf(base), null, 0)}`
  const hints = lints.length > 0 ? `\n\n## ממצאים ודאיים של בדיקה אוטומטית בנוסח לבדיקה (תקן אותם)\n${lints.map((l) => `${lintLine(l)} [סצנה ${l.sceneId}]`).join('\n')}` : ''
  const user = `## הנוסח לבדיקה (רמת הקריאה: ${levelLabel(level)})\n${JSON.stringify(part, null, 0)}${hints}`
  try {
    const fix = await call('variantText', system, user)
    const out = { ...part }
    let fixed = 0
    for (const [k, v] of Object.entries(fix)) {
      if (!(k in part) || typeof v !== 'string' || !v.trim()) continue
      const next = v.trim()
      if (next === part[k] || tooLong(part[k], next)) continue
      out[k] = next
      fixed++
    }
    info(`[variant:check] טקסט ברמה ${level}: תוקנו ${fixed} מקטעים מתוך ${Object.keys(part).length}`)
    return out
  } catch (err) {
    logError(`[variant:check] הגהת הטקסט ברמה ${level} נכשלה, הטקסט נשאר כמו שנכתב:`, msg(err))
    return part
  }
}

const PUZZLE_RULES = `אתה בודק אתגרים של שיעור לילדים לפני שהם מגיעים לתלמידים. כל אתגר נכתב מחדש לרמת קושי אחרת, ואין מורה שיעבור עליו. לכל אתגר מוצגים שדות הטקסט שלו (JSON של key→טקסט) ומה שמסומן בו כתשובה הנכונה.

לכל אתגר קבע אחד משלושה:
• **תקין**: אל תחזיר אותו.
• **"fix"**: יש **שגיאת לשון ודאית** בשדה טקסט: מילה שגויה או מומצאת, אי-התאמה במין/במספר/בזמן, צירוף שאינו עברית ("כוכב האדום" במקום "הכוכב האדום"), משפט שבור, הוראה שלא מתאימה לסוג האתגר (למשל "התאימו בין העמודות" במשחק זיכרון, שאין בו עמודות), או פנייה אל התלמידים שאינה בלשון רבים. החזר רק את השדות שתיקנת.
• **"reject"**: האתגר **שגוי במהותו**, ואי אפשר לתקן אותו בניסוח: התשובה המסומנת כנכונה אינה נכונה, יש יותר מתשובה נכונה אחת, זוג שהצדדים שלו לא מתאימים זה לזה, או שאלה שאי אפשר לענות עליה.

חשוב:
• היגד **שקרי** בחידת נכון/לא נכון שמסומן בו "לא נכון" הוא אתגר **תקין**: זו בדיוק מטרת החידה.
• תיאור חלקי אך נכון ("שבתאי — יש לו טבעות") תקין. מסיח שגוי בכוונה תקין. שאלה קלה תקינה.
• אל תשפר סגנון ואל תחליף מילה תקינה במילה אחרת. **בספק: תקין.**
• תיקון לא משנה איזו תשובה נכונה, לא משנה עובדות ולא מאריך את הטקסט.
• אל תוסיף ניקוד ואל תסיר ניקוד קיים.
• ${STUDENT_ADDRESS_RULE}

החזר JSON בלבד, בלי טקסט נוסף, ובו רק אתגרים שאינם תקינים:
{ "<מזהה האתגר>": { "fix": { "<key>": "<הטקסט המתוקן, במלואו>" } } }  או  { "<מזהה האתגר>": { "reject": "<הסיבה, במשפט אחד>" } }
הכול תקין: {}`

/* מה מסומן באתגר כתשובה הנכונה, כדי שהבודק יוכל לשפוט אותה */
function markedAnswer(puzzle: PuzzlePart): string {
  const p = puzzle as {
    type?: string; choices?: { id: string; text: string; isCorrect?: boolean }[]; questions?: { correctIndex?: number }[]
    pairs?: unknown[]; answer?: string; answers?: string[]; words?: string[]; correctOrder?: string[]; moralChoices?: unknown[]
  }
  const correct = p.choices?.find((c) => c.isCorrect)
  if (p.type === 'trueFalse' && correct) return `התשובה המסומנת כנכונה: "${correct.text}"`
  if (correct) return `התשובה המסומנת כנכונה: choice:${correct.id}`
  if (p.questions?.length) return `התשובות המסומנות כנכונות: ${p.questions.map((q, i) => `quiz${i}:option${q.correctIndex}`).join(', ')}`
  if (p.pairs?.length) return 'כל זוג (a ו-b) מוצג לתלמידים כהתאמה נכונה'
  if (p.correctOrder?.length) return `הסדר הנכון: ${p.correctOrder.map((id) => `item:${id}`).join(' ← ')}`
  if (p.answers?.length) return `התשובות לחללים, לפי הסדר: ${p.answers.join(', ')}`
  if (p.answer) return `התשובה: ${p.answer}`
  if (p.words?.length) return `המילים למציאה: ${p.words.join(', ')}`
  if (p.moralChoices?.length) return 'דילמה: אין תשובה נכונה, כל בחירה מתקבלת'
  return ''
}

/* בדיקה של אתגרים שנכתבו לרמה. מחזיר רק את האתגרים שאפשר לשתף (אחרי תיקון); מי שלא מוחזר נשאר אצל התלמידים כמו בשיעור */
export async function reviewPuzzles(base: GameData, made: Map<string, PuzzlePart>, jobs: PuzzleJob[]): Promise<Map<string, PuzzlePart>> {
  const out = new Map(made)
  const titles = new Map((base.scenes as unknown as { id: string; title?: string }[]).map((s) => [s.id, s.title ?? '']))
  const levelOf = (id: string): number => jobs.find((j) => j.sceneId === id)?.level ?? 10
  const view = (id: string, puzzle: PuzzlePart): GameData => ({ entrySceneId: id, scenes: [{ id, title: titles.get(id) ?? '', puzzle }] }) as unknown as GameData
  const consistent = (id: string, puzzle: PuzzlePart): boolean => {
    const c = checkAnswerConsistency(view(id, puzzle))
    return c.blocking.length === 0 && c.warnings.length === 0
  }
  const drop = (id: string, why: string): void => { out.delete(id); info(`[variant:check] אתגר ${id} לא משותף (${why}); התלמידים מקבלים את האתגר של השיעור`) }

  /* 1. בלי מודל: התשובה המסומנת סותרת את ההסבר, או היגד נכון/לא נכון שמנוסח כשאלה פתוחה */
  for (const [id, puzzle] of [...out]) if (!consistent(id, puzzle)) drop(id, 'התשובה המסומנת וההסבר לא מתאימים')
  if (out.size === 0) return out

  /* 2. הבודק: תקין, תיקון או פסילה לכל אתגר */
  const blocks = [...out].map(([id, puzzle]) => {
    const level = levelOf(id)
    const lints = lintsOf(view(id, puzzle), level)
    return [
      `### אתגר "${id}" (סוג: ${String(puzzle.type)}, רמת הקריאה: ${levelLabel(level)})`,
      JSON.stringify(puzzleProofText(puzzle), null, 0),
      markedAnswer(puzzle),
      ...(lints.length > 0 ? ['ממצאים ודאיים של בדיקה אוטומטית (תקן אותם):', ...lints.map(lintLine)] : []),
    ].filter(Boolean).join('\n')
  })
  try {
    const verdicts = await call('variantPuzzles', PUZZLE_RULES, `## האתגרים לבדיקה\n\n${blocks.join('\n\n')}`)
    let fixed = 0
    for (const [id, verdict] of Object.entries(verdicts)) {
      const puzzle = out.get(id)
      if (!puzzle || !verdict || typeof verdict !== 'object') continue
      const v = verdict as { reject?: unknown; fix?: unknown }
      if (typeof v.reject === 'string' && v.reject.trim()) { drop(id, v.reject.trim()); continue }
      if (!v.fix || typeof v.fix !== 'object') continue
      const before = puzzleProofText(puzzle)
      const fix: Record<string, string> = {}
      for (const [k, t] of Object.entries(v.fix as Record<string, unknown>)) {
        if (!(k in before) || typeof t !== 'string' || !t.trim() || t.trim() === before[k] || tooLong(before[k], t)) continue
        fix[k] = t.trim()
      }
      if (Object.keys(fix).length === 0) continue
      const next = withPuzzleProofText(puzzle, fix)
      /* תיקון שיצר סתירה בין התשובה המסומנת להסבר לא נכנס: האתגר נשאר כמו שנכתב */
      if (consistent(id, next)) { out.set(id, next); fixed++ }
    }
    info(`[variant:check] אתגרים: נבדקו ${blocks.length}, תוקנו ${fixed}, משותפים ${out.size}`)
  } catch (err) {
    logError('[variant:check] בדיקת האתגרים נכשלה, האתגרים נשארים כמו שנכתבו:', msg(err))
  }
  return out
}

/* כתיבה ואז הגהה: מה ש-variantShare משתף */
export async function writeTextPart(base: GameData, textLevel: number): Promise<TextPart | null> {
  const part = await buildTextPart(base, textLevel)
  return part && enabled() ? proofreadText(base, part, textLevel) : part
}

export async function writePuzzleParts(base: GameData, jobs: PuzzleJob[]): Promise<Map<string, PuzzlePart>> {
  const made = await buildPuzzleParts(base, jobs)
  return made.size > 0 && enabled() ? reviewPuzzles(base, made, jobs) : made
}
