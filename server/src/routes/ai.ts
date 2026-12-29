import { Router } from 'express'
import { z } from 'zod'
import { claude } from '../lib/claude.js'
import { AppError } from '../middleware/errors.js'
import { requireStaff } from '../middleware/staffAuth.js'
import { callHaiku } from '../lib/claudeCalls.js'
import { extractJson } from '../lib/questSchemas.js'
import { useGeminiForFacts, callGeminiText, callGeminiMultimodal, hasGeminiKey } from '../lib/gemini.js'
import { SUBJECTS, isSubjectCode } from '../../../src/shared/lib/subjects.js'
import { engineFor } from '../lib/modelRouter.js'
import { warn } from '../lib/log.js'
import { requireCreator } from '../lib/creatorAccess.js'
import { rateLimitByUser } from '../middleware/rateLimit.js'
import { chargePaid } from '../lib/paidBudget.js'
import { assertCanCreate } from '../lib/billing/subscriptions.js'
import { LESSON_TITLE_MAX, LESSON_CONTENT_MAX, TITLE_TOO_LONG, CONTENT_TOO_LONG } from '../../../src/shared/lib/lessonLimits.js'
import { levelToGradeLabel } from '../../../src/shared/lib/difficultyCalibration.js'
import { clampLevel, narrativeStyleSpec } from '../../../src/shared/lib/difficultyScaling.js'
import { hardWordsRule, realStudent } from '../../../src/shared/lib/realLevel.js'

/* שדה ארוך מדי מקבל הודעה למורה; כל שגיאה אחרת בגוף הבקשה היא שגיאת לקוח */
function badRequest(error: z.ZodError): AppError {
  const tooBig = error.issues.find((i) => i.code === 'too_big')
  return new AppError(400, tooBig ? tooBig.message : 'בקשה לא תקינה')
}

export const aiRouter = Router()

const enhanceSchema = z.object({
  title: z.string().max(LESSON_TITLE_MAX, TITLE_TOO_LONG).optional(),
  content: z.string().max(LESSON_CONTENT_MAX, CONTENT_TOO_LONG),
  writingLevel: z.number().int().min(1).max(20).optional(),
  questType: z.string().optional(),
})

/* תרגום סקלת רמת הכתיבה 1-20 לשכבת גיל + הנחיית עומק (תואם ל-questPrompt) */
function ageTierGuidance(level: number): string {
  const clamped = clampLevel(level)
  const grade = levelToGradeLabel(clamped)
  const style = narrativeStyleSpec(clamped)
  const student = realStudent(clamped)
  return `${grade} (רמה ${clamped}/20). תלמיד טיפוסי בישראל של 2026, לא מצטיין: ${student.reads}
${style}
${hardWordsRule(grade)}`
}

/* הנחיית זווית ההעשרה לפי סוג ההדמיה */
function questTypeGuidance(type?: string): string {
  if (type === 'tour')
    return 'סוג השיעור הוא **שיעור קלאסי**: הצגה ישירה של חומר הלימוד בלי סיפור. סדר את הרעיונות מהפשוט למורכב, ולכל רעיון תן הסבר קצר ודוגמה אחת מחיי היום-יום של התלמידים. בלי עלילה, בלי דמויות ובלי משימה.'
  return 'סוג השיעור הוא **הרפתקה** (adventure): בחר את הרעיונות שאפשר להסתיר בתוך סיפור אחד: מי רוצה מה, מה מפריע לו, ומה צריך להבין כדי לעזור לו.'
}

function buildEnhancePrompt(p: { title?: string; content: string; writingLevel?: number; questType?: string }): string {
  const level = p.writingLevel ?? 10
  return `אתה עוזר פדגוגי המסייע למורה להעשיר תיאור של חומר לימוד, כבסיס ליצירת משחק לומדה אינטראקטיבי בעברית.

## הקשר
- כותרת השיעור: ${p.title?.trim() || '(ללא כותרת — הסק מהתוכן)'}
- התיאור הגולמי שהמורה כתב: ${p.content.trim() || '(ריק — הסק נושא לימודי סביר מהכותרת)'}

## רמת הכתיבה (קריטי!)
התאם את עומק התוכן, אוצר המילים והמורכבות המושגית במדויק ל:
${ageTierGuidance(level)}

## זווית ההעשרה
${questTypeGuidance(p.questType)}

## דיוק עובדתי (קריטי — גובר על "זווית ההעשרה")
אם הנושא הוא דמות, מקום או אירוע היסטורי/אמיתי ספציפי — השתמש **אך ורק בעובדות שאתה בטוח בהן**. אם אינך מכיר בוודאות את הדמות/הנושא הספציפי הזה — **אל תמציא ביוגרפיה, דמות, תאריכים, מקומות או סיפור**. במקרה כזה העשר בזהירות רק במה שבטוח, או הישאר כללי — **עדיף העשרה דלה ונכונה מאשר סיפור מומצא**. לעולם אל תבדה שמות, שנים, מקצועות, מקומות או אירועים כדי "למלא" תוכן, וזאת גם כשמבוקש להדגיש דרמה ומתח. **אל תשנה את תחום העיסוק/הפעילות המרכזי של הדמות** (פעיל שוק-חופשי אינו פעיל סביבתי; כלכלן אינו אמן) — הצג אותה בעיסוקה האמיתי גם אם תחום אחר "דרמטי" יותר.

## הפלט — בעברית בלבד, בדיוק במבנה הבא וללא שום הקדמה או טקסט נוסף:
1. שורה ראשונה: עד ${realStudent(level).newTerms + 1} מילות מפתח / מושגי ליבה שהשיעור צריך לכסות, רק כאלה שתלמידים בשכבה יכולים להבין בשיעור אחד, מופרדות בפסיקים (רק המילים, בשורה אחת, ללא כותרת).
2. שורה ריקה.
3. פסקה לימודית שמסבירה את הנושא: ${realStudent(level).ideas}, כל רעיון עם הסבר פשוט ודוגמה, ועובדה מסקרנת אחת או שתיים. כל מונח מוסבר כשהוא מופיע — **מותאמת לרמת הכתיבה ולסוג השיעור שלמעלה** (גם בעומק וגם באוצר המילים).
אל תוסיף כותרות, מספור, סימני רשימה או טקסט מעבר לשני החלקים האלה.`
}

/* POST /api/ai/enhance-content — העשרת תוכן הלימוד הגולמי, מותאם לרמה ולסוג ההדמיה.
   פתוח כמו היצירה עצמה (מורה, או מבקר עם עוגיית הדפדפן), עם הגבלת קצב ותקרה יומית: כל קריאה היא קריאה למודל. */
aiRouter.post('/enhance-content', requireCreator, rateLimitByUser('enhance-content', 10), async (req, res, next) => {
  try {
    const parsed = enhanceSchema.safeParse(req.body)
    if (!parsed.success) throw badRequest(parsed.error)
    await assertCanCreate(req)
    const prompt = buildEnhancePrompt(parsed.data)
    await chargePaid(req, 'enhance')

    /* "שפר עם AI" מבקש "עובדות מסקרנות" על הנושא — ולכן על נושא אזוטרי Claude יבדה
       (כמו ביצירה). כשהעיגון מופעל (GROUNDING=1) — Gemini מעשיר (כיסוי זנב-ארוך);
       כבוי/כשל → Claude Sonnet כרגיל (fallback graceful, לא שובר את הפיצ'ר). */
    let enhanced = ''
    if (useGeminiForFacts()) {
      try { enhanced = (await callGeminiText(prompt, 8000, false, { googleSearch: true })).trim() } catch (e) {
        warn('[enhance] Gemini נכשל → Claude:', e instanceof Error ? e.message : e)
      }
    }
    if (!enhanced) {
      const response = await claude.messages.create({
        model: 'claude-sonnet-4-6', /* היה claude-sonnet-4-5, שכבר לא זמין ב-API (404): הנתיב הזה נכשל בכל פעם ש-Gemini לא ענה */
        max_tokens: 1500,
        messages: [{ role: 'user', content: prompt }],
      })
      const block = response.content.find((b) => b.type === 'text')
      enhanced = block && block.type === 'text' ? block.text.trim() : ''
    }
    if (!enhanced) throw new AppError(502, 'תשובה ריקה')

    res.json({ enhanced })
  } catch (err) {
    next(err)
  }
})

/* POST /api/ai/extract-objectives — חילוץ 3-5 יעדי למידה מנוסחים ממוקד-תלמיד מתוך
   הנושא ותוכן הלימוד (haiku — משימת חילוץ זולה). משמש את כפתור "חלץ אוטומטית"
   בטופס היצירה; המורה עורך את התוצאה לפני היצירה. */
const extractObjectivesSchema = z.object({
  title: z.string().max(LESSON_TITLE_MAX, TITLE_TOO_LONG).optional(),
  curriculum: z.string().max(LESSON_CONTENT_MAX, CONTENT_TOO_LONG).default(''),
  writingLevel: z.number().int().min(1).max(20).optional(),
})

aiRouter.post('/extract-objectives', requireStaff, rateLimitByUser('extract-objectives', 10), async (req, res, next) => {
  try {
    const parsed = extractObjectivesSchema.safeParse(req.body)
    if (!parsed.success) throw badRequest(parsed.error)
    const { title, curriculum, writingLevel } = parsed.data
    if (!title?.trim() && !curriculum.trim()) throw new AppError(400, 'נדרש נושא או תוכן לימוד')
    await assertCanCreate(req)
    await chargePaid(req, 'objectives')

    const instruction = `אתה יועץ פדגוגי. חלץ מהנושא ותוכן הלימוד הבאים 3-5 יעדי למידה מדידים.

כללים:
- כל יעד במשפט אחד קצר בעברית, מנוסח כיכולת של התלמיד ("התלמיד יסביר/יזהה/ישווה/ימיין...").
- יעדים נבדלים זה מזה — לא ניסוחים שונים של אותו רעיון.
- ברמת הליבה של החומר (לא טריוויה שולית).${writingLevel ? `
- מותאמים לתלמידים אמיתיים בשכבת ${levelToGradeLabel(writingLevel)}: ${realStudent(writingLevel).reads} יעד שרוב התלמידים בשכבה יכולים להגיע אליו בשיעור אחד, במילים פשוטות.` : ''}
- החזר JSON תקין בלבד: { "objectives": ["יעד 1", "יעד 2", ...] } — ללא טקסט נוסף.

נושא: ${title?.trim() || '(לא סופק)'}
תוכן הלימוד:
${curriculum.trim() || '(לא סופק — הסק מהנושא)'}`

    const text = engineFor('objectives') === 'gemini' ? await callGeminiText(instruction, 4000, true) : await callHaiku([{ role: 'user', content: instruction }], 800)
    const json = extractJson(text) as { objectives?: unknown }
    const objectives = (Array.isArray(json.objectives) ? json.objectives : [])
      .filter((o): o is string => typeof o === 'string' && o.trim().length > 0)
      .map((o) => o.trim())
      .slice(0, 5)
    if (objectives.length === 0) throw new AppError(502, 'לא הצלחתי לחלץ יעדים — נסו להרחיב את תוכן הלימוד')
    res.json({ objectives })
  } catch (err) {
    next(err)
  }
})

/* POST /api/ai/extract-source — חילוץ תוכן לימודי, נושא, מקצוע ויעדים מ-PDF או צילום דף ספר לימוד (Gemini Multimodal) */
const ALLOWED_SOURCE_MIMES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
const MAX_SOURCE_BASE64_LEN = 8_500_000 /* ~6.3MB קובץ גולמי */

export const extractSourceSchema = z.object({
  mimeType: z.string().refine((m) => ALLOWED_SOURCE_MIMES.has(m), 'יש להעלות קובץ PDF או תמונה (JPG / PNG / WebP)'),
  dataBase64: z.string().min(32, 'הקובץ ריק או פגום').max(MAX_SOURCE_BASE64_LEN, 'הקובץ גדול מדי (עד 6MB)'),
  fileName: z.string().max(160).optional(),
  writingLevel: z.number().int().min(1).max(20).optional(),
})

export function parseExtractedSource(raw: unknown): {
  title: string
  subjectCode: string | null
  curriculum: string
  objectives: string[]
} {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, LESSON_TITLE_MAX) : ''
  const rawSub = typeof obj.subjectCode === 'string' ? obj.subjectCode.trim().toLowerCase() : ''
  const subjectCode = isSubjectCode(rawSub) ? rawSub : null
  const curriculum = typeof obj.curriculum === 'string' ? obj.curriculum.trim().slice(0, LESSON_CONTENT_MAX) : ''
  const objectives = (Array.isArray(obj.objectives) ? obj.objectives : [])
    .filter((o): o is string => typeof o === 'string' && o.trim().length > 0)
    .map((o) => o.trim())
    .slice(0, 4)
  return { title, subjectCode, curriculum, objectives }
}

aiRouter.post('/extract-source', requireCreator, rateLimitByUser('extract-source', 10), async (req, res, next) => {
  try {
    if (!hasGeminiKey()) throw new AppError(503, 'חילוץ מקובץ אינו זמין כרגע (מפתח Gemini חסר)')
    const parsed = extractSourceSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0]?.message ?? 'קובץ לא תקין')
    const { mimeType, dataBase64, writingLevel } = parsed.data
    await assertCanCreate(req)
    await chargePaid(req, 'enhance')

    const cleanBase64 = dataBase64.replace(/^data:[^;]+;base64,/, '').trim()
    const subjectCodesList = SUBJECTS.map((s) => `${s.code} (${s.nameHe})`).join(', ')
    const levelNote = writingLevel ? ageTierGuidance(writingLevel) : 'בית ספר יסודי'

    const prompt = `אתה עוזר פדגוגי במערכת HoloAcademy. קיבלת קובץ PDF או צילום של דף ספר לימוד / דף עבודה.
קרא בעיון את כל הטקסט והמידע הלימודי שמופיעים בקובץ וחלץ מהם בסיס מדויק ומסודר ליצירת שיעור אינטראקטיבי בעברית.

## כללים חשובים
1. **נאמנות מוחלטת למקור**: חלץ אך ורק עובדות, מושגים, שמות, תאריכים ורעיונות שמופיעים בקובץ. אל תמציא מידע שלא כתוב בו.
2. **התאמת ניסוח**: נסח בעברית ברורה ומסודרת המותאמת ל-${levelNote}.
3. **curriculum**: כתוב תקציר לימודי עשיר ומסודר (מושגי מפתח + פסקאות תמציתיות של עיקר החומר מהקובץ, עד ${Math.min(LESSON_CONTENT_MAX, 2400)} תווים) שניתן יהיה לבנות ממנו שיעור ושאלות.
4. **title**: הצע כותרת קצרה ומושכת לשיעור בעברית (3–7 מילים).
5. **subjectCode**: בחר קוד מקצוע אחד בלבד מהרשימה המדויקת: ${subjectCodesList}.
6. **objectives**: חלץ 3–4 יעדי למידה מדידים במשפט אחד כל אחד ("התלמיד יסביר/יזהה/ישווה...").

החזר JSON תקין בלבד, ללא טקסט נוסף:
{ "title": "...", "subjectCode": "...", "curriculum": "...", "objectives": ["...", "..."] }`

    const text = await callGeminiMultimodal(prompt, { mimeType, dataBase64: cleanBase64 }, 4000, true)
    const extracted = parseExtractedSource(extractJson(text))
    if (!extracted.curriculum && !extracted.title) {
      throw new AppError(422, 'לא הצלחנו לקרוא טקסט לימודי ברור מהקובץ — נסו צילום חד יותר או קובץ PDF אחר')
    }
    res.json(extracted)
  } catch (err) {
    next(err)
  }
})
