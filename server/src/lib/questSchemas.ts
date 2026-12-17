import { z } from 'zod'
import { isSafeStoredImageUrl } from './storage.js'
import { labMoodsOf } from '../../../src/shared/lib/holoMoods.js'
import { isSubjectCode, MAX_LESSON_SUBJECTS } from '../../../src/shared/lib/subjects.js'
import { LESSON_TITLE_MAX, LESSON_CONTENT_MAX, LESSON_LENGTH_MAX, TITLE_TOO_LONG, CONTENT_TOO_LONG } from '../../../src/shared/lib/lessonLimits.js'

/* ── סכמות zod לולידציה של ה-GameData המוחזר מ-Claude ── */

const collectableItemSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/, 'id חייב להיות snake_case באנגלית'),
  name: z.string().min(1),
  imagePrompt: z.string().min(1),
  icon: z.string().min(1),
  imageUrl: z.string().optional(),
})

const choiceSchema = z.object({
  id: z.string(),
  text: z.string().min(1),
  isCorrect: z.boolean(),
})

/* בחירת ניווט ברמת הסצנה — מבנה Hub */
const navChoiceSchema = z.object({
  id: z.string(),
  text: z.string().min(1),
  nextSceneId: z.string().nullable().optional(),
  requiredItemIds: z.array(z.string()).optional(),
  /* טקסט הפתיחה — מוצג כשהבחירה הנעולה נפתחת */
  unlockText: z.string().optional(),
})

export const puzzleObjectSchema = z.object({
  type: z.string().optional(),
  question: z.string(),
  choices: z.array(choiceSchema).optional(),
  explanationCorrect: z.string().optional(),
  explanationIncorrect: z.string().optional(),
  /* רמז אחרי טעות ראשונה, בלי לגלות את התשובה (ניסיון שני בבחירה מרובה) */
  retryHint: z.string().optional(),
  /* tileSwap — גודל הרשת */
  gridSize: z.number().int().min(2).max(4).optional(),
  /* wordSearch — מילים בעברית */
  words: z.array(z.string().min(2)).optional(),
  /* memory — זוגות מושג↔הגדרה */
  pairs: z.array(z.object({ a: z.string().min(1), b: z.string().min(1) })).optional(),
  /* wordCompletion — משפט עם ___ , תשובה, ובנק מילים אופציונלי.
     answers = רשימת התשובות לפי סדר החללים (רמות גבוהות: כמה חללים). answer לתאימות לאחור. */
  sentence: z.string().optional(),
  answer: z.string().optional(),
  answers: z.array(z.string().min(1)).optional(),
  wordBank: z.array(z.string().min(1)).optional(),
  /* sequenceOrder — סידור פריטים ברצף הנכון */
  items: z.array(z.object({ id: z.string().min(1), text: z.string().min(1), imagePrompt: z.string().optional() })).optional(),
  correctOrder: z.array(z.string().min(1)).optional(),
  orderType: z.enum(['chronological', 'logical', 'hierarchical']).optional(),
  /* hangman — מספר טעויות מותר */
  maxWrong: z.number().int().min(3).max(10).optional(),
  /* רמת הקושי שהוזרקה בעת היצירה */
  difficulty: z.number().int().min(1).max(20).optional(),
  /* יעד הלמידה שהאתגר בוחן (מזהה מתוך game_data.objectives) — מזין את דיווח השליטה */
  objectiveId: z.string().optional(),
  /* finalQuiz — רצף שאלות סיכום */
  questions: z
    .array(
      z.object({
        question: z.string().min(1),
        options: z.array(z.string().min(1)).min(2),
        correctIndex: z.number().int().min(0),
        explanationCorrect: z.string().optional(),
        explanationIncorrect: z.string().optional(),
        retryHint: z.string().optional(),
        /* יעד הלמידה שהשאלה בוחנת — תיוג פר-שאלה במבחן הסיכום */
        objectiveId: z.string().optional(),
      }),
    )
    .optional(),
  /* moralDilemma — דילמה ערכית ללא תשובה נכונה; כל בחירה עם ההשלכה שלה */
  situation: z.string().optional(),
  moralChoices: z
    .array(z.object({ text: z.string().min(1), consequence: z.string().min(1) }))
    .optional(),
})

const sceneSchema = z.object({
  id: z.string(),
  title: z.string().min(1),
  narrative: z.string().optional(),
  imagePrompt: z.string().optional(),
  imageUrl: z.string().optional(),
  audioUrl: z.string().optional(),
  /* דיאלוג ד"ר הולו בסצנה (טקסט מדובר המוצג לתלמיד) */
  drHoloDialog: z.string().optional(),
  /* הבעת הפנים של ד"ר הולו בסצנה זו — תואמת לטון הנרטיב (רק כשהוא מופיע ויזואלית) */
  drHoloExpression: z.string().optional(),
  puzzle: puzzleObjectSchema.optional(),
  collectableItem: collectableItemSchema.optional(),
  choices: z.array(navChoiceSchema).optional(),
  requiresItemId: z.string().nullable().optional(),
  unlockText: z.string().optional(),
  nextSceneId: z.string().nullable().optional(),
})

/* סצנת סיום במעבדה — הסיפור נסגר / הסיפור נשאר פתוח.
   ב-"endingGood" (שלושה גבישים ומעלה) שדה takeaway מחזיק מוסר השכל / משפט מסכם מעורר מחשבה. */
const endingSchema = z.object({
  title: z.string().min(1),
  narrative: z.string().min(1),
  drHoloDialog: z.string().optional(),
  takeaway: z.string().optional(),
  imagePrompt: z.string().optional(),
  imageUrl: z.string().optional(),
  audioUrl: z.string().optional(),
  drHoloExpression: z.string().optional(),
})

/* ולידציה לשחזור סנאפשוט (PATCH /:id/restore): מאמתת את מבנה הסצנות, החידות והסיומים
   תוך שימור שדות-מטא שהוזרקו בזמן ריצה (factCheck, genMeta, readingScale, narration וכו'),
   וחוסמת כתובות imageUrl זרות/פנימיות (הגנת SSRF). */
const safeImageUrlField = z.string().refine(
  (u) => !u || isSafeStoredImageUrl(u),
  'כתובת תמונה אינה מורשית',
).optional()

const restoreSceneSchema = sceneSchema.extend({
  imageUrl: safeImageUrlField,
  collectableItem: collectableItemSchema.extend({ imageUrl: safeImageUrlField }).optional(),
}).passthrough()

const restoreEndingSchema = endingSchema.extend({
  imageUrl: safeImageUrlField,
}).passthrough()

export const restoreGameDataSchema = z
  .object({
    scenes: z.array(restoreSceneSchema).min(1).max(30),
    entrySceneId: z.string().min(1),
    isHistorical: z.boolean().optional(),
    endingGood: restoreEndingSchema.optional(),
    endingBad: restoreEndingSchema.optional(),
    holoMoods: z.unknown().optional(),
    cover: z.object({ imagePrompt: z.string().optional(), imageUrl: safeImageUrlField }).passthrough().optional(),
    subjectCodes: z.array(z.string()).optional(),
  })
  .passthrough()

export const gameDataSchema = z
  .object({
    scenes: z.array(sceneSchema).min(1),
    entrySceneId: z.string(),
    /* האם ההדמיה מתרחשת בעבר — משפיע על negative prompt בתמונות */
    isHistorical: z.boolean().optional(),
    endingGood: endingSchema.optional(),
    endingBad: endingSchema.optional(),
    /* מצבי הרוח של ד"ר הולו במסכי המעבדה. לא מפיל ולידציה: ערך לא תקין הופך ל"רגיל" (applyLabPolicy) */
    holoMoods: z.unknown().optional(),
    /* תמונת העטיפה של השיעור (lib/lessonCover.ts): נוצרת עם שאר התמונות, ולא בפרומפט היצירה */
    cover: z.object({ imagePrompt: z.string().optional(), imageUrl: z.string().optional() }).optional(),
    /* מקצועות השיעור (רב-תחומי) — הראשון הוא המקצוע הראשי (subject_id) */
    subjectCodes: z.array(z.string()).optional(),
  })
  .superRefine((data, ctx) => {
    const add = (message: string) => ctx.addIssue({ code: 'custom', message })

    /* ── נגישות: כל סצנה חייבת להיות נגישה מסצנת הכניסה דרך nextSceneId/choices ──
       מונע את הבאג שבו סצנת הכניסה (scene_lab) נשארת ללא קישור (next=null, ללא choices)
       והשרשרת מנותקת → המשחק "קופץ" מהסצנה הראשונה ישר לסיום. */
    const byId = new Map(data.scenes.map((s) => [s.id, s]))
    if (!byId.has(data.entrySceneId)) {
      add(`entrySceneId "${data.entrySceneId}" אינו קיים ברשימת הסצנות`)
    } else if (data.scenes.length > 1) {
      const seen = new Set<string>()
      const stack = [data.entrySceneId]
      while (stack.length) {
        const id = stack.pop()!
        if (seen.has(id) || !byId.has(id)) continue
        seen.add(id)
        const s = byId.get(id)!
        if (s.nextSceneId) stack.push(s.nextSceneId)
        for (const c of s.choices ?? []) if (c.nextSceneId) stack.push(c.nextSceneId)
      }
      const unreachable = data.scenes.filter((s) => !seen.has(s.id))
      if (unreachable.length > 0) {
        add(`סצנות לא נגישות מסצנת הכניסה (${data.entrySceneId}) — ודא שכל סצנה מקושרת קדימה דרך nextSceneId או choices. מנותקות: ${unreachable.map((s) => s.id).join(', ')}`)
      }
    }

    for (const scene of data.scenes) {
      const p = scene.puzzle
      if (!p) continue
      const where = `בסצנה "${scene.title}"`
      switch (p.type) {
        case 'multipleChoice':
        case 'trueFalse':
          if (!p.choices || p.choices.length < 2) add(`${where}: חידת ${p.type} חייבת מערך "choices" עם לפחות 2 תשובות`)
          else if (!p.choices.some((c) => c.isCorrect)) add(`${where}: אין תשובה נכונה (isCorrect: true) בחידה`)
          if (!p.explanationCorrect?.trim() || !p.explanationIncorrect?.trim())
            add(`${where}: חסרים explanationCorrect/explanationIncorrect — שניהם חובה ברב-ברירה ונכון/לא נכון`)
          break
        case 'wordSearch':
          if (!p.words || p.words.length < 3) add(`${where}: חיפוש מילים חייב מערך "words" עם לפחות 3 מילים בעברית`)
          break
        case 'memory':
          if (!p.pairs || p.pairs.length < 2) add(`${where}: זיכרון חייב מערך "pairs" עם לפחות 2 זוגות {a,b}`)
          break
        case 'matchPairs': {
          if (!p.pairs || p.pairs.length < 3) add(`${where}: התאמת זוגות חייבת מערך "pairs" עם לפחות 3 זוגות {a,b}`)
          const norm = (s: string) => s.trim().replace(/\s+/g, ' ')
          if (p.pairs && (new Set(p.pairs.map((x) => norm(x.a))).size !== p.pairs.length || new Set(p.pairs.map((x) => norm(x.b))).size !== p.pairs.length))
            add(`${where}: בהתאמת זוגות כל מושג וכל הסבר חייבים להיות שונים זה מזה, אחרת יש יותר מתשובה נכונה אחת`)
          break
        }
        case 'wordCompletion': {
          const blanks = (p.sentence?.match(/___/g) ?? []).length
          if (blanks === 0) add(`${where}: השלמת מילים חייבת "sentence" המכיל את הסימן ___ במקום החסר`)
          /* answers (כמה חללים) או answer בודד — חייב להתאים למספר החללים */
          const answersList = p.answers && p.answers.length > 0 ? p.answers : p.answer?.trim() ? [p.answer.trim()] : []
          if (answersList.length === 0) add(`${where}: השלמת מילים חייבת "answer"/"answers" — המילה/ים החסרה/ות`)
          else if (blanks > 0 && answersList.length !== blanks)
            add(`${where}: מספר התשובות (${answersList.length}) חייב להתאים למספר החללים ___ במשפט (${blanks})`)
          if (p.wordBank && answersList.length > 0 && !answersList.every((a) => p.wordBank!.includes(a)))
            add(`${where}: "wordBank" חייב לכלול את כל התשובות (answers)`)
          break
        }
        case 'hangman': {
          const ans = (p.answer ?? '').trim()
          if (!ans) add(`${where}: זיהוי קוד חייב "answer" — המילה לניחוש`)
          else if (!/^[א-ת ]+$/.test(ans)) add(`${where}: ה-"answer" בזיהוי קוד חייב להכיל אותיות עבריות בלבד (ללא ניקוד/מספרים)`)
          else if (ans.replace(/ /g, '').length < 2 || ans.length > 14) add(`${where}: אורך ה-"answer" בזיהוי קוד חייב להיות סביר (2-14 אותיות)`)
          break
        }
        case 'sequenceOrder': {
          if (!p.items || p.items.length < 3) add(`${where}: חידת סדר חייבת "items" עם לפחות 3 פריטים`)
          if (!p.orderType) add(`${where}: חידת סדר חייבת "orderType" (chronological/logical/hierarchical)`)
          const itemIds = new Set((p.items ?? []).map((i) => i.id))
          if (!p.correctOrder || p.correctOrder.length !== itemIds.size)
            add(`${where}: "correctOrder" חייב לכלול בדיוק את כל מזהי הפריטים פעם אחת`)
          else if (!p.correctOrder.every((id) => itemIds.has(id)) || new Set(p.correctOrder).size !== p.correctOrder.length)
            add(`${where}: "correctOrder" חייב להכיל את אותם id-ים של items, ללא כפילויות`)
          /* ייחודיות ערך-הסידור: שני פריטים זהים בטקסט, או החולקים אותה שנה (4 ספרות) →
             אין סדר חד-משמעי (כמו 1554 פעמיים) → פסול, retry. */
          const seqTexts = (p.items ?? []).map((i) => i.text.trim())
          if (new Set(seqTexts).size !== seqTexts.length)
            add(`${where}: חידת סדר — שני פריטים זהים בטקסט; כל פריט חייב להיות ייחודי`)
          const seqYears = (p.items ?? []).map((i) => i.text.match(/\b\d{4}\b/)?.[0]).filter((y): y is string => !!y)
          if (new Set(seqYears).size !== seqYears.length)
            add(`${where}: חידת סדר — שני פריטים חולקים אותה שנה/ערך סידור; הסדר חייב להיות חד-משמעי ונבדל`)
          break
        }
        case 'finalQuiz':
          if (!p.questions || p.questions.length < 3 || p.questions.length > 10)
            add(`${where}: מבחן סיכום חייב מערך "questions" באורך 3-10`)
          else
            p.questions.forEach((q, i) => {
              if (q.correctIndex >= q.options.length)
                add(`${where}: בשאלה ${i + 1} במבחן הסיכום correctIndex מחוץ לטווח options`)
              if (!q.explanationCorrect?.trim() || !q.explanationIncorrect?.trim())
                add(`${where}: בשאלה ${i + 1} במבחן הסיכום חסר explanationCorrect/explanationIncorrect`)
            })
          break
        case 'moralDilemma': {
          if (!p.situation?.trim()) add(`${where}: שאלת מוסר חייבת "situation" — תיאור הדילמה`)
          const ch = p.moralChoices ?? []
          if (ch.length < 2 || ch.length > 4) add(`${where}: שאלת מוסר חייבת "moralChoices" עם 2-4 אפשרויות`)
          else if (!ch.every((c) => c.text?.trim() && c.consequence?.trim()))
            add(`${where}: כל אפשרות בשאלת מוסר חייבת "text" + "consequence"`)
          break
        }
        /* tileSwap — אין נתונים חובה (משתמש בתמונת הסצנה); gridSize אופציונלי */
      }
    }
  })

export type GameData = z.infer<typeof gameDataSchema>

export const generateRequestSchema = z.object({
  turnstileToken: z.string().optional(), /* אימות אנושי בלתי-נראה — נבדק בשרת */
  title: z.string().min(1).max(LESSON_TITLE_MAX, TITLE_TOO_LONG),
  curriculum: z.string().max(LESSON_CONTENT_MAX, CONTENT_TOO_LONG).default(''),
  questLength: z.number().int().positive().max(LESSON_LENGTH_MAX),
  puzzlePreferences: z
    .object({
      types: z.record(z.string(), z.boolean()).optional(),
      counts: z.record(z.string(), z.number().int().min(1).max(10)).optional(),
    })
    .optional(),
  difficultySettings: z.record(z.string(), z.unknown()).optional(),
  includeDrHolo: z.boolean().optional(),
  artStyle: z.string().optional(),
  questType: z.string().optional(),
  /* מקצוע ראשי — שדה חובה (קוד מהרשימה המשותפת). משפיע על הפרומפט ועל סיווג השיעור. */
  subjectCode: z.string({ error: 'יש לבחור מקצוע' }).refine(isSubjectCode, 'יש לבחור מקצוע מהרשימה'),
  /* בחירה מרובה של מקצועות (רב-תחומי, עד 3) — הראשון הוא המקצוע הראשי */
  subjectCodes: z.array(z.string().refine(isSubjectCode, 'יש לבחור מקצוע מהרשימה')).min(1).max(MAX_LESSON_SUBJECTS).optional(),
  /* legacy — מחרוזת חופשית מקליינטים ישנים; מתעלמים (לא מנחשים מקצוע ממנה) */
  subject: z.string().optional(),
  /* פנייה לתלמיד: תמיד לשון רבים. קליינטים ישנים עוד עשויים לשלוח male/female — מתעלמים ומכריחים plural. */
  formOfAddress: z.enum(['male', 'female', 'plural']).optional().transform(() => 'plural' as const),
  /* יעדי למידה (טקסט חופשי מהמורה / חילוץ AI) — השרת מקצה מזהים ומזריק לפרומפט */
  objectives: z.array(z.string().min(1).max(300)).max(8).optional(),
  /* שיעור ממוקד (מסך סיכום שיעור): התפיסה השגויה שבגללה נוצר. אחרי היצירה נרשם קישור ב-misconception_content_links (best-effort) */
  focusedMisconceptionId: z.string().uuid().optional(),
})

/* חילוץ JSON מתשובת Claude (כולל ניקוי גדרות קוד אם יש).
   סובלני: אם הפרסינג הישיר נכשל (המודל הוסיף טקסט לפני/אחרי ה-JSON — קורה
   לעיתים בפלטים ארוכים), מחלץ את הקטע מה-{ הראשון עד ה-} האחרון ומנסה שוב —
   אותה טכניקה שכבר הוכיחה את עצמה ב-extractSafetyJson של בדיקת הבטיחות. */
export function extractJson(text: string): unknown {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
  try {
    return JSON.parse(cleaned)
  } catch (err) {
    const first = cleaned.indexOf('{')
    const last = cleaned.lastIndexOf('}')
    if (first !== -1 && last > first) {
      return JSON.parse(cleaned.slice(first, last + 1))
    }
    throw err
  }
}

/* ולידציה מלאה: סכמה + מספר מפתחות תואם */
export function validateGameData(
  raw: unknown,
  expectedKeys: number,
): { ok: true; data: GameData } | { ok: false; reason: string; actualKeys?: number } {
  const parsed = gameDataSchema.safeParse(raw)
  if (!parsed.success) {
    return { ok: false, reason: parsed.error.message }
  }
  const actualKeys = parsed.data.scenes.filter((s) => s.collectableItem).length
  if (actualKeys !== expectedKeys) {
    return { ok: false, reason: 'key count mismatch', actualKeys }
  }
  return { ok: true, data: parsed.data }
}

/* ── בדיקת עקביות-עצמית של תשובות (דטרמיניסטית, ללא AI וללא ידע חיצוני) ──
   חידת נכון/לא-נכון ורב-ברירה מקודדות את התשובה **פעמיים**: ב-isCorrect וגם בטקסט
   ההסבר. כשהשניים סותרים — משהו הפך ערך-אמת (המודל או המתקן האוטומטי), והתלמיד
   ייכשל על תשובה נכונה. הבדיקה מזהה סתירה בין שני שדות שהמודל עצמו כתב, בלי לדעת מי
   צודק. trueFalse → **חוסם** (retry ואז אזהרה); multipleChoice/finalQuiz → **אזהרה**.
   ה-parsers שמרניים בכוונה: מחזירים null כשלא ניתן לחלץ בוודאות → אפס false-positives. */

const stripQuotes = (s?: string): string => (s ?? '').replace(/["'`׳״]/g, '').replace(/\s+/g, ' ').trim()

/* התשובה שההסבר מצהיר עליה כנכונה בחידת נכון/לא-נכון. null אם לא ניתן לחלץ בוודאות.
   חובה לבדוק "לא נכון" לפני "נכון" — "לא נכון" מכיל את "נכון" כתת-מחרוזת. */
export function assertedTrueFalseAnswer(explanationCorrect?: string, explanationIncorrect?: string): 'true' | 'false' | null {
  const ei = stripQuotes(explanationIncorrect)
  const m = ei.match(/התשובה הנכונה היא:?\s+(לא נכון|נכון)/)
  if (m) return m[1] === 'לא נכון' ? 'false' : 'true'
  const ec = stripQuotes(explanationCorrect)
  /* "נכון מאוד שזה לא נכון" / "נכון מאוד שבחרתם לא נכון" → מצהיר על "לא נכון" */
  if (/נכון מאוד\s+ש\S*\s*לא נכון/.test(ec)) return 'false'
  return null
}

/* התשובה המסומנת (isCorrect) בחידת נכון/לא-נכון. null אם הטקסט אינו נכון/לא-נכון ברור. */
export function markedTrueFalseAnswer(choices?: { text: string; isCorrect: boolean }[]): 'true' | 'false' | null {
  const correct = choices?.find((c) => c.isCorrect)
  if (!correct) return null
  const t = stripQuotes(correct.text)
  if (t.startsWith('לא נכון') || t === 'לא') return 'false'
  if (t.startsWith('נכון') || t === 'כן') return 'true'
  return null
}

/* התשובה שההסבר "מצטט" כנכונה ברב-ברירה (מתוך explanationIncorrect: "התשובה הנכונה היא: X").
   מוחזר רק כשהוא **תואם בדיוק** (אחרי נרמול) לטקסט של אפשרות שאינה המסומנת — התאמה
   מדויקת = דיוק גבוה, כמעט אפס false-positives (פרפרזה חלקית לא מדגלת). */
export function mcExplanationMismatch(
  choices?: { text: string; isCorrect: boolean }[],
  explanationIncorrect?: string,
): string | null {
  if (!choices || choices.length < 2) return null
  const correct = choices.find((c) => c.isCorrect)
  if (!correct) return null
  const m = stripQuotes(explanationIncorrect).match(/התשובה הנכונה היא:?\s+([^.!?\n]+)/)
  if (!m) return null
  const key = (s: string) => stripQuotes(s).replace(/[.,:]/g, '')
  const named = key(m[1])
  if (named.length < 3) return null
  const correctKey = key(correct.text)
  /* עקבי — ההסבר מצטט את המסומנת (זהות/הכלה) */
  if (named.includes(correctKey) || correctKey.includes(named)) return null
  /* ההסבר מצטט אפשרות *אחרת* → סתירה */
  const other = choices.find((c) => !c.isCorrect && (key(c.text).includes(named) || named.includes(key(c.text))))
  if (other) return `ההסבר מצהיר על תשובה נכונה ("${m[1].trim().slice(0, 40)}") השונה מהאפשרות המסומנת — בדוק את הסימון`
  return null
}

export function checkAnswerConsistency(gd: GameData): { blocking: string[]; warnings: string[] } {
  const blocking: string[] = []
  const warnings: string[] = []
  for (const s of gd.scenes) {
    const p = s.puzzle
    if (!p) continue
    const where = `בסצנה "${s.title}"`
    if (p.type === 'trueFalse') {
      const asserted = assertedTrueFalseAnswer(p.explanationCorrect, p.explanationIncorrect)
      const marked = markedTrueFalseAnswer(p.choices)
      if (asserted && marked && asserted !== marked) {
        blocking.push(`${where}: בחידת נכון/לא-נכון התשובה המסומנת ("${marked === 'true' ? 'נכון' : 'לא נכון'}") סותרת את ההסבר (שמצהיר "${asserted === 'true' ? 'נכון' : 'לא נכון'}"). התאם ביניהם — או ההיגד או הסימון.`)
      }
      /* היגד נכון/לא-נכון חייב להיות **קביעה** שאפשר לשפוט כאמת/שקר. שאלת-פתיחה (WH:
         מה/מדוע/כיצד/איזה/מי/כמה) שהוגדרה כ-trueFalse היא הבאג של "מסע בין כוכבים" —
         "מה ההבדל...?" לא ניתן לענות עליו נכון/לא-נכון. **לא** מדגלים שאלות כן/לא לגיטימיות
         ("האם...?", "...נכון או לא נכון?") — רק WH. אזהרה לבדיקה ידנית. */
      const q = (p.question ?? '').trim()
      if (q.endsWith('?') && /(^|[\s"'(])(מה|מדוע|למה|כיצד|איך|איזו|איזה|מי|כמה)([\s"'?]|$)/.test(q)) {
        warnings.push(`${where}: היגד נכון/לא-נכון מנוסח כשאלת "מה/מדוע/איך" ולא כקביעה — ודא שהתשובה נכון/לא-נכון מתייחסת להיגד ברור.`)
      }
    } else if (p.type === 'multipleChoice') {
      const w = mcExplanationMismatch(p.choices, p.explanationIncorrect)
      if (w) warnings.push(`${where}: ${w}`)
    }
    for (const q of p.questions ?? []) {
      const opts = q.options.map((text, i) => ({ text, isCorrect: i === q.correctIndex }))
      const w = mcExplanationMismatch(opts, q.explanationIncorrect)
      if (w) warnings.push(`${where} (מבחן סיכום): ${w}`)
    }
  }
  return { blocking, warnings }
}

/* הוראת ברירת-מחדל ל-question בחידות מבוססות-משחק (שבהן question הוא הוראה גנרית, לא תוכן לימודי) */
const PUZZLE_DEFAULT_QUESTION: Record<string, string> = {
  tileSwap: 'השלימו את התמונה',
  slidingPuzzle: 'השלימו את התמונה',
  wordSearch: 'מצאו את כל המילים המוסתרות',
  memory: 'התאימו בין הזוגות',
  matchPairs: 'התאימו כל מושג להסבר שלו',
  sequenceOrder: 'סדרו את הפריטים בסדר הנכון',
  wordCompletion: 'השלימו את המילים החסרות',
  hangman: 'נחשו את המילה',
  finalQuiz: 'מבחן הסיכום',
}

/* ── עמידות: תיקון חידות פגומות לפני הולידציה הקשיחה ──
   חידה בודדת חסרת "question" (שדה חובה בסכמה) מפילה את כל ה-safeParse עם שגיאה סתומה
   ואת כל ההדמיה. כאן מתקנים נקודתית כדי שלא ייפול הכול: חידה מבוססת-משחק (tileSwap/
   wordSearch/...) מקבלת הוראה גנרית; שאלת מוסר גוזרת question מה-situation; חידת-תוכן
   (multipleChoice/trueFalse) חסרת-שאלה — מסירים את החידה מהסצנה (סצנה בלי חידה עדיפה על
   כשל מלא) ומדגלים למורה. מחזיר אזהרות; מוטציה על raw. */
export function repairRawPuzzles(raw: unknown): string[] {
  const warnings: string[] = []
  const scenes = (raw as { scenes?: unknown })?.scenes
  if (!Array.isArray(scenes)) return warnings
  scenes.forEach((sc, idx) => {
    const scene = sc as { title?: string; puzzle?: Record<string, unknown> | null }
    const p = scene?.puzzle
    if (!p || typeof p !== 'object') return
    const where = scene.title ? `"${scene.title}"` : `סצנה ${idx + 1}`
    const q = typeof p.question === 'string' ? p.question.trim() : ''
    if (q) return /* יש שאלה — תקין */
    const type = typeof p.type === 'string' ? p.type : ''
    /* שאלת מוסר — גזור question מה-situation */
    if (type === 'moralDilemma') {
      const sit = typeof p.situation === 'string' ? p.situation.trim() : ''
      if (sit) { p.question = 'מה תבחר?' }
      else { delete scene.puzzle; warnings.push(`חידה הוסרה ב${where}: שאלת מוסר ללא תיאור דילמה`) }
      return
    }
    /* חידה מבוססת-משחק — הוראה גנרית מספיקה (question הוא הוראה, לא תוכן) */
    const fallback = PUZZLE_DEFAULT_QUESTION[type]
    if (fallback) { p.question = fallback; warnings.push(`הושלמה הוראת ברירת-מחדל לחידה ב${where} (חסרה "question")`); return }
    /* חידת-תוכן (multipleChoice/trueFalse או סוג לא מוכר) ללא שאלה — הסר את החידה ודגל.
       (קודם לכן רץ recoverMissingQuestions שמנסה לשחזר את ה-question; כאן רק מה שלא שוחזר.) */
    delete scene.puzzle
    warnings.push(`חידה הוסרה ב${where}: חסרה שאלה (question) ולא ניתן לשחזר את התוכן`)
  })
  return warnings
}

export type PuzzleObj = z.infer<typeof puzzleObjectSchema>

/* ── ערבוב מיקומי תשובות ──
   LLM נוטה לשים את התשובה הנכונה ראשונה (נמדד בספרייה הרשמית: 58% מול ~29% צפוי,
   וכמעט אף פעם במקום 3+). ערבוב Fisher-Yates אחרי הוולידציה מנטרל את ההטיה:
   multipleChoice — ערבוב מערך choices (ה-isCorrect נודד עם הבחירה, ההסברים מצטטים
   טקסט ולא מיקום); finalQuiz — ערבוב options + עדכון correctIndex. לא נוגע
   ב-trueFalse (סדר נכון/לא-נכון קבוע בממשק) ולא ב-moralDilemma (אין תשובה נכונה).
   rand ניתן להזרקה לבדיקות דטרמיניסטיות. מחזיר כמה חידות עורבבו. */
export function shuffleAnswerPositions(gameData: GameData, rand: () => number = Math.random): number {
  let shuffled = 0
  const fy = <T,>(arr: T[]) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1))
      ;[arr[i], arr[j]] = [arr[j], arr[i]]
    }
  }
  for (const s of gameData.scenes) {
    const p = s.puzzle
    if (!p) continue
    if (p.type === 'multipleChoice' && Array.isArray(p.choices) && p.choices.length > 1) {
      fy(p.choices)
      shuffled++
    }
    if (p.type === 'finalQuiz' && Array.isArray(p.questions)) {
      for (const q of p.questions) {
        if (!Array.isArray(q.options) || q.options.length < 2 || typeof q.correctIndex !== 'number' || !q.options[q.correctIndex]) continue
        const correct = q.options[q.correctIndex]
        fy(q.options)
        q.correctIndex = q.options.indexOf(correct)
        shuffled++
      }
    }
  }
  return shuffled
}

/* ── מטא בדיקת עובדות (נשמר בתוך game_data, ללא מיגרציה) ── */

export interface FactCheckMeta {
  status: 'pending' | 'done'
  startedAt?: string
  warnings?: string[]
  correctedSceneIds?: string[]
  error?: boolean
  stale?: boolean
}

/* ── שער איכות לשיתוף ציבורי (draft-by-default) ──
   אוסף את כל האזהרות הפתוחות של הדמיה לקראת חשיפה בספרייה הציבורית: מטא היצירה
   (genMeta.warnings), בדיקת העובדות (warnings, או pending שטרם הסתיים), ואזהרות
   עקביות **חיות** (checkAnswerConsistency על המצב הנוכחי — תופס גם עריכות-מורה
   שאחרי היצירה). השיתוף דורש שהמורה יראה ויאשר אותן במפורש. */
export function collectOpenWarnings(gameData: GameData): string[] {
  const meta = gameData as unknown as { factCheck?: FactCheckMeta; genMeta?: { warnings?: string[] } }
  const out: string[] = []
  if (meta.factCheck?.status === 'pending') out.push('בדיקת העובדות ברקע טרם הסתיימה — מומלץ להמתין לסיומה לפני השיתוף.')
  for (const w of meta.factCheck?.warnings ?? []) if (typeof w === 'string' && w.trim()) out.push(w)
  for (const w of meta.genMeta?.warnings ?? []) if (typeof w === 'string' && w.trim()) out.push(w)
  for (const w of checkAnswerConsistency(gameData).warnings) out.push(w)
  return [...new Set(out)]
}

/* watchdog ל-fact-check תקוע: אם השרת מופעל מחדש (deploy/קריסה) באמצע factCheckInBackground,
   הסטטוס נשאר 'pending' לנצח והקליינט מציג "בודק עובדות…" בלי סוף. ריפוי עצלן בקריאה
   (GET /:id, בלי cron): pending בן יותר מ-10 דקות — או ללא startedAt (נכתב לפני שהשדה
   נוסף, כלומר לפחות בן-deploy) — מסומן done+stale עם אזהרה למורה. מחזיר true אם רופא. */
export const FACT_CHECK_STALE_MS = 10 * 60_000
export function healStaleFactCheck(gameData: GameData, now: number = Date.now()): boolean {
  const meta = gameData as unknown as { factCheck?: FactCheckMeta }
  const fc = meta.factCheck
  if (!fc || fc.status !== 'pending') return false
  const started = fc.startedAt ? Date.parse(fc.startedAt) : NaN
  if (Number.isFinite(started) && now - started < FACT_CHECK_STALE_MS) return false
  meta.factCheck = {
    status: 'done',
    warnings: [...(fc.warnings ?? []), 'בדיקת העובדות ברקע לא הושלמה (כנראה עדכון שרת באמצע הריצה). התוכן זמין כרגיל — אפשר להריץ בדיקה חוזרת בכפתור השיפור בעמוד העריכה.'],
    correctedSceneIds: [],
    error: true,
    stale: true,
  }
  return true
}

/* ── לינט סיומות חבורות תלושות (דטרמיניסטי, אפס-AI) ──────────────────────
   "לידכם"→"ליד כם" הופיע בשתי הדמיות שונות — טוקניזציית BPE חלשה בסיומות
   עבריות חבורות, והבודק-AI (סף-ביטחון-גבוה) החמיץ כי זה "נשמע נכון".
   "כם" איננה מילה עברית לעולם, ולכן דיגול שלה ודאי (בניגוד ל"כן"/"הם"
   שהן מילים). סובלני לניקוד בין האותיות. מכסה סצנות + סיומים. */
const DETACHED_CLITIC = /(?<![א-ת֑-ׇ])כ[֑-ׇ]*ם(?![א-ת֑-ׇ])/

export function lintDetachedClitics(gameData: GameData): { sceneId: string; problem: string }[] {
  const out: { sceneId: string; problem: string }[] = []
  const check = (sceneId: string, label: string, text?: string) => {
    if (!text) return
    const m = DETACHED_CLITIC.exec(text)
    if (!m) return
    const i = m.index
    const ctx = text.slice(Math.max(0, i - 25), i + 12)
    out.push({ sceneId, problem: `סיומת חבורה תלושה ("…${ctx}…") — "כם" איננה מילה; חבר אותה למילה שלפניה (למשל "ליד כם"→"לידכם")` })
  }
  for (const sc of gameData.scenes) {
    check(sc.id, 'narrative', sc.narrative)
    check(sc.id, 'dialog', sc.drHoloDialog)
    check(sc.id, 'question', sc.puzzle?.question)
    check(sc.id, 'explanationCorrect', sc.puzzle?.explanationCorrect)
    check(sc.id, 'explanationIncorrect', sc.puzzle?.explanationIncorrect)
    for (const q of sc.puzzle?.questions ?? []) check(sc.id, 'quiz', q.question)
  }
  const gd = gameData as unknown as { endingGood?: { narrative?: string; drHoloDialog?: string; takeaway?: string }; endingBad?: { narrative?: string; drHoloDialog?: string } }
  check('__endingGood__', 'narrative', gd.endingGood?.narrative)
  check('__endingGood__', 'dialog', gd.endingGood?.drHoloDialog)
  check('__endingGood__', 'takeaway', gd.endingGood?.takeaway)
  check('__endingBad__', 'narrative', gd.endingBad?.narrative)
  check('__endingBad__', 'dialog', gd.endingBad?.drHoloDialog)
  return out
}

/* ── לינט משלב ספרותי (דטרמיניסטי, אפס-AI) ────────────────────────────────
   המודל מכוון למשלב פרוזה למבוגרים בתיאורי סצנה ("המעבדה שוקטת" במקום "שקטה") —
   מילים תקינות אך ספרותיות שילד לא משתמש בהן. נמדד ב-DB: 224 מופעים ב-168
   הדמיות, 72% בנרטיב (מביט/ניצב/הללו/החל בראש). הבודק-AI מוחרג במפורש
   ממילים "נדירות-אך-תקינות" (למניעת style-creep), ולכן הרשימה כאן דטרמיניסטית:
   רק מילים עם חלופה יומיומית חד-משמעית, ללא אובדן משמעות.
   התאמה לגיל: הרשימה המלאה עד רמה 13 (חטיבה); ברמות 14+ רק המובהקות-ספרותיות
   (highOnly) — בתיכון "הביט" לגיטימי, "שוקטת"/"גחן" עדיין לא.
   דיוק: גבולות-מילה עבריים (JS \b לא חל על א-ת), תחיליות ו/ש/כש בלבד (לא ה/ב —
   מונע "הַנֵּטֶל"/"בֶּהָלָה"), סובלני לניקוד (רץ אחרי Dicta ברמות נמוכות). */
const NIQ = '[֑-ׇ]*'
const REGISTER_WORDS: { core: string; alt: string; high?: boolean }[] = [
  { core: 'שוקט(?:ת|ים|ות)?', alt: 'שקט/שקטה', high: true },
  { core: 'הביט(?:ה|ו)?|מביט(?:ה|ים|ות)?', alt: 'הסתכל/מסתכל' },
  { core: 'החל(?:ה|ו)?', alt: 'התחיל/התחילה' },
  { core: 'ניצב(?:ת|ה|ו|ים|ות)?', alt: 'עמד/עומד' },
  { core: 'הרהר(?:ה|ו)?|מהרהר(?:ת|ים)?', alt: 'חשב/חושב' },
  { core: 'גחן(?:ה|ו)?', alt: 'התכופף', high: true },
  { core: 'פסע(?:ה|ו)?|פוסע(?:ת|ים)?', alt: 'צעד/הלך', high: true },
  { core: 'נטל(?:ה|ו)?', alt: 'לקח' },
  { core: 'אחז(?:ה|ו)?', alt: 'החזיק/תפס' },
  { core: 'שח(?![-־])', alt: 'אמר', high: true } /* לא שח-מט */,
  { core: 'לפיכך', alt: 'לכן' },
  { core: 'הללו', alt: 'האלה' },
  { core: 'הלה', alt: 'הוא/האיש', high: true },
]
const registerRegex = (core: string) =>
  new RegExp(
    `(?<![א-ת])(?:[וש]${NIQ}|כ${NIQ}ש${NIQ}|ו${NIQ}כ${NIQ}ש${NIQ})?(${core.replace(/(?<=[א-ת])(?=[א-ת])/g, NIQ)})(?![א-ת])`,
    'g'
  )
const REGISTER_PATTERNS = REGISTER_WORDS.map((w) => ({ ...w, re: registerRegex(w.core) }))
const stripNiqqud = (s: string) => s.replace(/[֑-ׇ]/g, '')

export function lintHighRegister(gameData: GameData, level = 10): { sceneId: string; problem: string; correction?: string }[] {
  const patterns = level >= 14 ? REGISTER_PATTERNS.filter((p) => p.high) : REGISTER_PATTERNS
  const out: { sceneId: string; problem: string; correction?: string }[] = []
  const check = (sceneId: string, text?: string) => {
    if (!text) return
    for (const p of patterns) {
      p.re.lastIndex = 0
      let m: RegExpExecArray | null
      while ((m = p.re.exec(text))) {
        const word = stripNiqqud(m[1])
        /* "החל מ" = "starting from" — צירוף לגיטימי, לא הפועל הספרותי */
        if (word === 'החל' && /^\s*מ/.test(text.slice(m.index + m[0].length))) continue
        const ctx = stripNiqqud(text.slice(Math.max(0, m.index - 25), m.index + m[0].length + 15)).replace(/\n/g, ' ')
        out.push({
          sceneId,
          problem: `מילה במשלב ספרותי גבוה מדי לגיל היעד: "${word}" ("…${ctx}…") — החלף בחלופה היומיומית "${p.alt}" (בהטיה המתאימה), בלי לשנות דבר מעבר למילה עצמה`,
          correction: p.alt,
        })
      }
    }
  }
  for (const sc of gameData.scenes) {
    check(sc.id, sc.narrative)
    check(sc.id, sc.drHoloDialog)
    check(sc.id, sc.puzzle?.question)
    check(sc.id, sc.puzzle?.explanationCorrect)
    check(sc.id, sc.puzzle?.explanationIncorrect)
    for (const q of sc.puzzle?.questions ?? []) check(sc.id, q.question)
  }
  const gd = gameData as unknown as { endingGood?: { narrative?: string; drHoloDialog?: string; takeaway?: string }; endingBad?: { narrative?: string; drHoloDialog?: string } }
  check('__endingGood__', gd.endingGood?.narrative)
  check('__endingGood__', gd.endingGood?.drHoloDialog)
  check('__endingGood__', gd.endingGood?.takeaway)
  check('__endingBad__', gd.endingBad?.narrative)
  check('__endingBad__', gd.endingBad?.drHoloDialog)
  return out
}

/* הליכה אחידה על כל שדות הטקסט הפונים לתלמיד — לשימוש הלינטים הדטרמיניסטיים */
function walkStudentText(gameData: GameData, cb: (sceneId: string, field: string, text: string) => void): void {
  const emit = (sceneId: string, field: string, text?: string) => { if (text) cb(sceneId, field, text) }
  for (const sc of gameData.scenes) {
    emit(sc.id, 'title', sc.title)
    emit(sc.id, 'narrative', sc.narrative)
    emit(sc.id, 'dialog', sc.drHoloDialog)
    emit(sc.id, 'question', sc.puzzle?.question)
    emit(sc.id, 'explanation', sc.puzzle?.explanationCorrect)
    emit(sc.id, 'explanation', sc.puzzle?.explanationIncorrect)
    emit(sc.id, 'explanation', sc.puzzle?.retryHint)
    emit(sc.id, 'sentence', sc.puzzle?.sentence)
    emit(sc.id, 'situation', sc.puzzle?.situation)
    for (const q of sc.puzzle?.questions ?? []) {
      emit(sc.id, 'quiz', q.question)
      for (const opt of q.options ?? []) emit(sc.id, 'option', opt)
      emit(sc.id, 'explanation', q.explanationCorrect)
      emit(sc.id, 'explanation', q.explanationIncorrect)
    }
    for (const c of sc.puzzle?.choices ?? []) emit(sc.id, 'option', c.text)
    for (const pr of sc.puzzle?.pairs ?? []) { emit(sc.id, 'pair', pr.a); emit(sc.id, 'pair', pr.b) }
    for (const it of sc.puzzle?.items ?? []) emit(sc.id, 'item', it.text)
    for (const mc of sc.puzzle?.moralChoices ?? []) { emit(sc.id, 'option', mc.text); emit(sc.id, 'explanation', mc.consequence) }
    if (sc.collectableItem?.name) emit(sc.id, 'item', sc.collectableItem.name)
    for (const nav of sc.choices ?? []) { emit(sc.id, 'option', nav.text); emit(sc.id, 'dialog', nav.unlockText) }
  }
  const gd = gameData as unknown as { endingGood?: { title?: string; narrative?: string; drHoloDialog?: string; takeaway?: string }; endingBad?: { title?: string; narrative?: string; drHoloDialog?: string } }
  emit('__endingGood__', 'title', gd.endingGood?.title)
  emit('__endingGood__', 'narrative', gd.endingGood?.narrative)
  emit('__endingGood__', 'dialog', gd.endingGood?.drHoloDialog)
  emit('__endingGood__', 'takeaway', gd.endingGood?.takeaway)
  emit('__endingBad__', 'title', gd.endingBad?.title)
  emit('__endingBad__', 'narrative', gd.endingBad?.narrative)
  emit('__endingBad__', 'dialog', gd.endingBad?.drHoloDialog)
}

/* זיהוי ותיקון ממוקד של דליפות כתב זר (ערבית/יוונית/קירילית/אסייתית) בתוך מילים עבריות */
export const FOREIGN_SCRIPT_CHAR_RE = /[\u0370-\u04FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u3040-\u9FFF]/
const FOREIGN_MIXED_WORD_RE =
  /[א-ת\u0591-\u05C7\u0370-\u04FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u3040-\u9FFF]*(?:[א-ת][\u0591-\u05C7]*[\u0370-\u04FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u3040-\u9FFF]|[\u0370-\u04FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u3040-\u9FFF][\u0591-\u05C7]*[א-ת])[א-ת\u0591-\u05C7\u0370-\u04FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u3040-\u9FFF]*/g

export interface ForeignWordOccurrence {
  word: string
  context: string
  sceneIds: string[]
}

export function findForeignScriptWords(gameData: GameData): ForeignWordOccurrence[] {
  const byWord = new Map<string, ForeignWordOccurrence>()
  walkStudentText(gameData, (sceneId, _field, text) => {
    FOREIGN_MIXED_WORD_RE.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = FOREIGN_MIXED_WORD_RE.exec(text)) !== null) {
      const word = m[0]
      const existing = byWord.get(word)
      if (existing) {
        if (!existing.sceneIds.includes(sceneId)) existing.sceneIds.push(sceneId)
      } else {
        const ctx = text.slice(Math.max(0, m.index - 28), m.index + word.length + 28).replace(/\s+/g, ' ').trim()
        byWord.set(word, { word, context: ctx, sceneIds: [sceneId] })
      }
    }
  })
  return [...byWord.values()]
}

/* החלת מילון תיקונים { מילה_משובשת → מילה_עברית_תקינה } על כל שדות הטקסט של gameData.
   מאמת דטרמיניסטית שכל החלפה מכילה עברית בלבד (אפס תווים זרים). מחזיר את מזהי הסצנות שעודכנו. */
export function applyForeignWordReplacements(gameData: GameData, rawMap: Record<string, unknown>): string[] {
  const valid: [string, string][] = []
  for (const [bad, rawGood] of Object.entries(rawMap)) {
    if (typeof rawGood !== 'string') continue
    const good = rawGood.trim()
    if (!bad || !good || good === bad) continue
    if (FOREIGN_SCRIPT_CHAR_RE.test(good)) continue
    if (!/[א-ת]/.test(good)) continue
    if (good.length > bad.length * 2 + 8) continue
    valid.push([bad, good])
  }
  if (valid.length === 0) return []
  /* החלפת מילים ארוכות יותר קודם למניעת חפיפה חלקית */
  valid.sort((a, b) => b[0].length - a[0].length)

  const changedScenes = new Set<string>()
  const fixStr = (sceneId: string, text?: string): string | undefined => {
    if (!text) return text
    let next = text
    for (const [bad, good] of valid) {
      if (next.includes(bad)) next = next.split(bad).join(good)
    }
    if (next !== text) changedScenes.add(sceneId)
    return next
  }

  for (const sc of gameData.scenes) {
    sc.title = fixStr(sc.id, sc.title) ?? sc.title
    if (sc.narrative !== undefined) sc.narrative = fixStr(sc.id, sc.narrative)
    if (sc.drHoloDialog !== undefined) sc.drHoloDialog = fixStr(sc.id, sc.drHoloDialog)
    if (sc.collectableItem?.name) sc.collectableItem.name = fixStr(sc.id, sc.collectableItem.name) ?? sc.collectableItem.name
    for (const nav of sc.choices ?? []) {
      nav.text = fixStr(sc.id, nav.text) ?? nav.text
      if (nav.unlockText !== undefined) nav.unlockText = fixStr(sc.id, nav.unlockText)
    }
    if (sc.puzzle) {
      sc.puzzle.question = fixStr(sc.id, sc.puzzle.question) ?? sc.puzzle.question
      if (sc.puzzle.explanationCorrect !== undefined) sc.puzzle.explanationCorrect = fixStr(sc.id, sc.puzzle.explanationCorrect)
      if (sc.puzzle.explanationIncorrect !== undefined) sc.puzzle.explanationIncorrect = fixStr(sc.id, sc.puzzle.explanationIncorrect)
      if (sc.puzzle.retryHint !== undefined) sc.puzzle.retryHint = fixStr(sc.id, sc.puzzle.retryHint)
      if (sc.puzzle.sentence !== undefined) sc.puzzle.sentence = fixStr(sc.id, sc.puzzle.sentence)
      if (sc.puzzle.situation !== undefined) sc.puzzle.situation = fixStr(sc.id, sc.puzzle.situation)
      if (sc.puzzle.answer !== undefined) sc.puzzle.answer = fixStr(sc.id, sc.puzzle.answer)
      if (sc.puzzle.answers) sc.puzzle.answers = sc.puzzle.answers.map((a) => fixStr(sc.id, a) ?? a)
      if (sc.puzzle.wordBank) sc.puzzle.wordBank = sc.puzzle.wordBank.map((w) => fixStr(sc.id, w) ?? w)
      for (const c of sc.puzzle.choices ?? []) c.text = fixStr(sc.id, c.text) ?? c.text
      for (const pr of sc.puzzle.pairs ?? []) {
        pr.a = fixStr(sc.id, pr.a) ?? pr.a
        pr.b = fixStr(sc.id, pr.b) ?? pr.b
      }
      for (const it of sc.puzzle.items ?? []) it.text = fixStr(sc.id, it.text) ?? it.text
      for (const mc of sc.puzzle.moralChoices ?? []) {
        mc.text = fixStr(sc.id, mc.text) ?? mc.text
        mc.consequence = fixStr(sc.id, mc.consequence) ?? mc.consequence
      }
      for (const q of sc.puzzle.questions ?? []) {
        q.question = fixStr(sc.id, q.question) ?? q.question
        q.options = q.options.map((o) => fixStr(sc.id, o) ?? o)
        if (q.explanationCorrect !== undefined) q.explanationCorrect = fixStr(sc.id, q.explanationCorrect)
        if (q.explanationIncorrect !== undefined) q.explanationIncorrect = fixStr(sc.id, q.explanationIncorrect)
      }
    }
  }
  const gd = gameData as unknown as {
    endingGood?: { title?: string; narrative?: string; drHoloDialog?: string; takeaway?: string }
    endingBad?: { title?: string; narrative?: string; drHoloDialog?: string }
  }
  if (gd.endingGood) {
    if (gd.endingGood.title !== undefined) gd.endingGood.title = fixStr('__endingGood__', gd.endingGood.title)
    if (gd.endingGood.narrative !== undefined) gd.endingGood.narrative = fixStr('__endingGood__', gd.endingGood.narrative)
    if (gd.endingGood.drHoloDialog !== undefined) gd.endingGood.drHoloDialog = fixStr('__endingGood__', gd.endingGood.drHoloDialog)
    if (gd.endingGood.takeaway !== undefined) gd.endingGood.takeaway = fixStr('__endingGood__', gd.endingGood.takeaway)
  }
  if (gd.endingBad) {
    if (gd.endingBad.title !== undefined) gd.endingBad.title = fixStr('__endingBad__', gd.endingBad.title)
    if (gd.endingBad.narrative !== undefined) gd.endingBad.narrative = fixStr('__endingBad__', gd.endingBad.narrative)
    if (gd.endingBad.drHoloDialog !== undefined) gd.endingBad.drHoloDialog = fixStr('__endingBad__', gd.endingBad.drHoloDialog)
  }
  return [...changedScenes]
}

/* ── לינט שגיאות-ידועות (דטרמיניסטי, אפס-AI) ─────────────────────────────
   רשימה מצטברת: כל כשל אמיתי שנצפה בשטח ואפשר לזהות בוודאות מוחלטת בלי הקשר-AI
   מקבל שורה כאן (+מקרה בסוויטת הרגרסיה). זולים, רצים תמיד, אפס false-positive
   בתכנון — דגל רק דפוס שלעולם אינו תקין. */
const KNOWN_ERROR_PATTERNS: { re: RegExp; problem: string; correction: string }[] = [
  { re: /(?<![א-ת])וולא(?![א-ת])/, problem: '"וולא" איננה מילה עברית (נצפה בדיאלוג פסאודו-ארכאי)', correction: 'ולא / ואין (לפי הכוונה)' },
  { re: /(?<![א-ת])(?:ה|ו|וה)?מחשבים\s+(?:כמו|כגון|דוגמת)\s/, problem: 'גזירה מורפולוגית שגויה: "מחשבים" = מכונות; כשמדובר באנשים ("מחשבים כמו <שם>") הכוונה להוגים/חושבים', correction: 'הוגים / חושבים / הוגי דעות' },
  { re: /\{DR_HOLO\}/, problem: 'ה-placeholder {DR_HOLO} דלף לטקסט המוצג לתלמיד (מותר רק ב-imagePrompt)', correction: 'ד"ר הולו' },
  /* מינוח (CLAUDE.md "מינוח"): היחידה נקראת "שיעור". "הדמיה/הדמיות/הדמיית" (גם עם תחילית) אינן בשימוש; "הדמיון" ו"הדמים" הן מילים אחרות ולא נתפסות. */
  { re: /הדמי(?:ה|ות|ית|יה|יות|יית)/, problem: 'המינוח הישן של היחידה אינו בשימוש — היחידה נקראת "שיעור"', correction: 'שיעור (זכר — תקן את כל המשפט: פעלים, תארים, כינויים). עולם מדומה בסיפור: "סימולציה"; מעבר בין שלבים: "שלב חדש"; המחשה חזותית: "המחשה"' },
  /* אחרי מספר: "60 שקלים", גם אם בדיבור יומיומי אומרים "60 שקל". מספר 1 לא נתפס ("שקל אחד") */
  { re: /(?<![\d.,])(?:[2-9]|\d+[.,]\d+|[1-9]\d+)\s+שקל(?![א-ת])/, problem: 'אחרי מספר כותבים "שקלים" ברבים', correction: '60 שקלים (ולא 60 שקל)' },
  { re: /(?<![א-ת])אחת\s+אבן(?![א-ת])/, problem: 'סדר מילים הפוך (מספר לפני שם העצם) — לא עברית תקינה', correction: 'אבן אחת' },
  /* ביטויי-הכרזה קלישאתיים של ד"ר הולו (הנוסחאות הקבועות שבוטלו): המהלך הפדגוגי
     נשמר, ההכרזה עליו אסורה — עשה את המהלך ישירות. */
  { re: /לי להסביר את זה בעברית פשוטה/, problem: 'ביטוי-הכרזה קלישאתי ("תן/תני/תנו לי להסביר את זה בעברית פשוטה") — אסור להכריז על פישוט', correction: 'מחק את ההכרזה והסבר ישירות במילים פשוטות (שמור את תוכן ההסבר עצמו)' },
  { re: /השורה התחתונה היא/, problem: 'ביטוי-הכרזה קלישאתי ("השורה התחתונה היא") — אסור להכריז על תמצות', correction: 'מחק את הפתיח ואמור את המסקנה ישירות' },
  { re: /הנה למה זה חשוב לכ?ם?(?![א-ת])|הנה למה זה חשוב לך/, problem: 'ביטוי-הכרזה קלישאתי ("הנה למה זה חשוב לך/לכם") — אסור להכריז על רלוונטיות', correction: 'מחק את ההכרזה והראה את הרלוונטיות דרך דוגמה מחיי התלמיד' },
  { re: /הנה מה שאני רוצה שתזכ/, problem: 'ביטוי-הכרזה קלישאתי ("הנה מה שאני רוצה שתזכרו") — אסור להכריז על עיגון-זיכרון', correction: 'מחק את הפתיח ואמור את הנקודה שצריכה להישאר, ישירות' },
  /* הבלעת מ׳ השימוש לפני מקום שמתחיל ב-מ׳ ("אות חדש מקדש עתיק" → "אות חדש ממקדש עתיק") */
  { re: /(?<![א-ת])(?:אות|שידור|מסר|ממצא|קריאה|הודעה)\s+(?:(?:חדש|חדשה|מסתורי|מסתורית|דחוף|דחופה|עתיק|עתיקה)\s+)?מ(?:קדש|צרים|ערה|בצר|וזיאון|מלכה|עבדה|גדל|דבר|חנה|קום)(?![א-ת])/, problem: 'הבלעת מ׳ השימוש לפני מקום שמתחיל באות מ׳ (למשל "אות חדש מקדש" במקום "אות חדש ממקדש")', correction: 'הוסף את מ׳ השימוש לפני שם המקום (ממקדש / ממצרים / ממערה / ממבצר…)' },
  /* דליפת כתב זר (ערבית/יוונית/קירילית/אסייתית) לתוך מילה עברית — תקלת טוקניזציה של מודל (למשל "תייְאוֹס" עם ي בערבית, או "האוסטρακיזמוס").
     תופס רק תו זר שצמוד ישירות לאות עברית, כך שמילים ערביות שלמות בשיעורי ערבית או סמל π מבודד במתמטיקה לא מדוגלים. */
  { re: /[א-ת][\u0370-\u04FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u3040-\u9FFF]|[\u0370-\u04FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u3040-\u9FFF][א-ת]/, problem: 'דליפת אות מכתב זר (ערבית/יוונית/קירילית/אסייתית) לתוך מילה עברית — תקן את המילה לאותיות עבריות בלבד', correction: 'כתוב את המילה באותיות עבריות תקינות בלבד (ללא תווים מכתב זר)' },
]

export function lintKnownErrors(gameData: GameData): { sceneId: string; problem: string; correction?: string }[] {
  const out: { sceneId: string; problem: string; correction?: string }[] = []
  walkStudentText(gameData, (sceneId, _field, text) => {
    const plain = stripNiqqud(text)
    for (const p of KNOWN_ERROR_PATTERNS) {
      const m = p.re.exec(plain)
      if (!m) continue
      const ctx = plain.slice(Math.max(0, m.index - 25), m.index + m[0].length + 15).replace(/\n/g, ' ')
      out.push({ sceneId, problem: `${p.problem} ("…${ctx}…")`, correction: p.correction })
    }
  })
  return out
}

/* ריפוי עצלן ליצירת שיעור שנתקעה (למשל דיפלוי/ריסטרט שרת באמצע יצירה ברקע):
   אם game_data עדיין { generating: true } יותר מ-6 דקות — מסמן genError ידידותי כדי שהמורה יוכל לנסות שוב. */
export const STALE_GENERATION_MS = 6 * 60_000
export function healStaleGeneration(
  gameData: unknown,
  maxAgeMs = STALE_GENERATION_MS,
  now = Date.now(),
  fallbackCreatedAt?: string | null,
): boolean {
  if (!gameData || typeof gameData !== 'object') return false
  const gd = gameData as { generating?: unknown; startedAt?: unknown; genError?: unknown; scenes?: unknown }
  if (gd.generating !== true || gd.genError || Array.isArray(gd.scenes)) return false
  const rawStart = typeof gd.startedAt === 'string' ? gd.startedAt : fallbackCreatedAt
  const startedMs = rawStart ? Date.parse(rawStart) : NaN
  if (!Number.isFinite(startedMs) || now - startedMs < maxAgeMs) return false
  delete gd.generating
  gd.genError = 'יצירת השיעור נקטעה עקב עדכון מערכת — נסו ליצור שוב'
  return true
}

/* ── לינט חזרתיות (דטרמיניסטי, חוצה-סצנות) ───────────────────────────────
   הבודק-AI רואה את כל הסצנות אך אינו משווה ביניהן, וכלל-הפרומפט "ביטוי-חתימה
   שונה בכל סצנה" לא נאכף — נצפה "תנו לי להסביר את זה בעברית פשוטה" פעמיים
   באותה הדמיה. שני דפוסים, שניהם על טקסט מנורמל (ללא ניקוד/פיסוק):
   (א) פתיח דיאלוג זהה (הקטע שעד ה-":" הראשון, ≥4 מילים) בשתי סצנות —
       תופס בדיוק את ביטויי-החתימה החוזרים בלי לדעת את רשימתם;
   (ב) משפט שלם זהה (≥6 מילים) בשתי סצנות שונות — העתקת ניסוח.
   הדגל יושב על הסצנה המאוחרת (הראשונה לגיטימית) ומנחה ניסוח-מחדש שונה. */
const normalizeForRepeat = (s: string) => stripNiqqud(s).replace(/[^א-ת0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
const wordCount = (s: string) => (s ? s.split(' ').length : 0)

export function lintRepetition(gameData: GameData): { sceneId: string; problem: string; correction?: string }[] {
  const out: { sceneId: string; problem: string; correction?: string }[] = []
  /* (א) פתיחי דיאלוג */
  const openers = new Map<string, string>()
  const dialogs: [string, string][] = []
  for (const sc of gameData.scenes) if (sc.drHoloDialog) dialogs.push([sc.id, sc.drHoloDialog])
  const gd = gameData as unknown as { endingGood?: { drHoloDialog?: string }; endingBad?: { drHoloDialog?: string } }
  if (gd.endingGood?.drHoloDialog) dialogs.push(['__endingGood__', gd.endingGood.drHoloDialog])
  if (gd.endingBad?.drHoloDialog) dialogs.push(['__endingBad__', gd.endingBad.drHoloDialog])
  for (const [sceneId, dialog] of dialogs) {
    const opener = normalizeForRepeat(dialog.split(':')[0])
    if (wordCount(opener) < 4) continue
    const first = openers.get(opener)
    if (first && first !== sceneId) {
      out.push({
        sceneId,
        problem: `חזרתיות: אותו פתיח דיאלוג ("${opener}") כבר הופיע בסצנה קודמת (${first}) — כל ביטוי-חתימה פעם אחת לכל היותר בשיעור. נסח את פתיח הדיאלוג בסצנה זו אחרת (או פתח ישר בתוכן), בלי לשנות את שאר הדיאלוג`,
        correction: 'פתיח שונה או כניסה ישירה לתוכן',
      })
    } else if (!first) openers.set(opener, sceneId)
  }
  /* (ב) משפטים שלמים זהים בין סצנות (נרטיב+דיאלוג) */
  const seen = new Map<string, string>()
  const flagged = new Set<string>()
  walkStudentText(gameData, (sceneId, field, text) => {
    if (field !== 'narrative' && field !== 'dialog') return
    for (const raw of text.split(/[.!?:\n]+/)) {
      const sent = normalizeForRepeat(raw)
      if (wordCount(sent) < 6) continue
      if (openers.has(sent)) continue /* פתיחים חוזרים כבר מטופלים בכלל (א) */
      const first = seen.get(sent)
      if (first && first !== sceneId && !flagged.has(sent)) {
        flagged.add(sent)
        out.push({
          sceneId,
          problem: `חזרתיות: המשפט "${raw.trim().slice(0, 60)}…" מופיע מילה-במילה גם בסצנה ${first} — נסח אותו כאן מחדש בניסוח שונה (אותו תוכן)`,
          correction: 'ניסוח שונה לאותו תוכן',
        })
      } else if (!first) seen.set(sent, sceneId)
    }
  })
  return out
}

/* מדיניות המעבדה: הפתיחה והסיכום מתרחשים במעבדה הקבועה, וד"ר הולו מוקרן מעל התמונה בנגן. לכן בשיעור חדש
   אין תמונת פתיחה וסיום ואין {DR_HOLO} באף פרומפט, גם אם המודל העתיק אותם. מצבי הרוח עוברים ולידציה. לתמונת פתיחה יש חריג אחד: פאזל ההחלפה משתמש בתמונת הסצנה */
export function applyLabPolicy(gd: GameData): void {
  const raw = gd as unknown as {
    scenes: { id: string; imagePrompt?: string; drHoloExpression?: string; puzzle?: { type?: string } }[]
    entrySceneId: string
    holoMoods?: unknown
    endingGood?: { imagePrompt?: string; drHoloExpression?: string }
    endingBad?: { imagePrompt?: string; drHoloExpression?: string }
  }
  for (const s of raw.scenes) {
    delete s.drHoloExpression
    if (s.id === raw.entrySceneId && !needsSceneImage(s)) delete s.imagePrompt
    else if (s.imagePrompt) s.imagePrompt = s.imagePrompt.replace(/\s*\{DR_HOLO\}\s*/g, ' ').replace(/\s+([,.])/g, '$1').trim()
  }
  for (const e of [raw.endingGood, raw.endingBad]) {
    if (e) { delete e.imagePrompt; delete e.drHoloExpression }
  }
  raw.holoMoods = labMoodsOf(raw.holoMoods)
}

/* התמונה הראשונה שהתלמיד רואה בשיעור היא establishing shot, ולכן אסור שיהיו בה דמויות.
   זו סצנת התוכן שאחרי המעבדה, אותה סצנה שמוצגת בפורטל בפתיחה (labPortalImages), וגם המעבדה עצמה כשיש בה פאזל החלפה */
export function isEstablishingScene(scene: { id: string; puzzle?: { type?: string } }, gd: { scenes: { id: string; nextSceneId?: string | null; choices?: { nextSceneId?: string | null }[] }[]; entrySceneId: string }): boolean {
  if (scene.id === gd.entrySceneId) return needsSceneImage(scene)
  const entry = gd.scenes.find((s) => s.id === gd.entrySceneId)
  const firstId = entry?.nextSceneId ?? entry?.choices?.find((c) => c.nextSceneId)?.nextSceneId ?? gd.scenes.find((s) => s.id !== gd.entrySceneId)?.id
  return scene.id === firstId
}

/* סצנת המעבדה צריכה תמונה רק בפאזל החלפה (הוא בנוי מתמונת הסצנה) */
export const needsSceneImage = (scene: { puzzle?: { type?: string } }): boolean => scene.puzzle?.type === 'tileSwap' || scene.puzzle?.type === 'slidingPuzzle'
