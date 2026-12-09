/* ──────────────────────────────────────────────────────────────────────────
   misconceptionsAi — אבחון טעויות תפיסה סמנטיות (Analytics 2.0) מתוכן השאלות והמסיחים שנבחרו.
   · פרטיות (חוק 12): למודל נשלחים רק תוכן השיעור (שאלות, אפשרויות, תשובות נכונות) וספירות מצרפיות.
     אין שמות תלמידים, אין מזהים, אין מספר כיתה. כל טקסט חופשי מנוקה דרך Scrubber שמסיר גם שמות מוכרים.
   · טון פדגוגי: אסור ניסוח קליני/שיפוטי (נבדק מול FORBIDDEN_CLINICAL / FORBIDDEN_JUDGMENTAL).
   · מטמון בזיכרון לפי (submissionId + sha1 של הקלט האנונימי) ל-30 דקות.
   · fallback דטרמיניסטי: כש-Gemini לא זמין, במצב אורח/דמו, או כשאין מספיק נתוני מסיחים — מוחזר ניתוח מובנה מהנתונים עצמם.
   ────────────────────────────────────────────────────────────────────────── */
import { createHash } from 'node:crypto'
import type { ClassSubmissionView } from '../../../../src/shared/types/resultsV1.js'
import { FORBIDDEN_CLINICAL, FORBIDDEN_JUDGMENTAL, forbiddenHits } from '../../../../src/shared/lib/forbiddenTerms.js'
import { callGeminiJSON, hasGeminiKey } from '../gemini.js'
import { extractJson } from '../questSchemas.js'
import { makeFreeTextScrubber } from '../aiSummary/guardText.js'
import { layerOf } from '../aiSummary/inputs.js'

export interface SemanticMisconception {
  id: string
  title: string
  pattern: string
  teachingTip: string
  challengeOrders: number[]
  severity: 'high' | 'medium'
}

export interface MisconceptionsAnalysis {
  misconceptions: SemanticMisconception[]
  summaryLine: string
  source: 'ai' | 'heuristic'
  analyzedChallenges: number
}

export interface AnonymizedChallengeDigest {
  order: number
  title: string
  typeLabel: string
  attempted: number
  solved: number
  gaveUp: number
  items: Array<{
    prompt: string
    attempted: number
    solved: number
    wrongOptions: Array<{ text: string; count: number; errorTag?: string }>
    correctOption?: string
  }>
}

export interface AnonymizedMisconceptionPayload {
  lessonTitle: string
  subject: string | null
  gradeLayer: string | null
  completedStudents: number
  challenges: AnonymizedChallengeDigest[]
  commonErrors: Array<{
    title: string
    question?: string
    wrongText?: string
    correctText?: string
    studentsCount: number
    studentsExposed: number
  }>
  weakObjectives: Array<{ text: string; solved: number; attempted: number }>
}

/* איסוף שמות תלמידים למטרות ניקוי בלבד (Scrubber) — לעולם לא נשלחים החוצה */
function collectSubmissionNames(v: ClassSubmissionView): string[] {
  const names = new Set<string>()
  const add = (n: string | null | undefined) => { const t = (n ?? '').trim(); if (t.length >= 2) names.add(t) }
  for (const st of [...v.roster.completed, ...v.roster.inProgress, ...v.roster.notStarted]) add(st.name)
  for (const ch of v.challenges) {
    for (const g of ch.gaveUpStudents) add(g.name)
    for (const it of ch.items) for (const op of it.options ?? []) for (const st of op.students) add(st.name)
  }
  for (const o of v.objectives) for (const w of o.weakStudents) add(w.name)
  return [...names]
}

/* הקרנה אנונימית טהורה של תוצאות ההגשה: תוכן שאלות, מסיחים שנבחרו וספירות מצרפיות בלבד — אפס PII */
export function buildAnonymizedMisconceptionInput(view: ClassSubmissionView): AnonymizedMisconceptionPayload {
  const scrub = makeFreeTextScrubber(collectSubmissionNames(view))
  const challenges: AnonymizedChallengeDigest[] = []
  for (const ch of view.challenges) {
    if (ch.attempted <= 0) continue
    if (ch.solved >= ch.attempted && ch.gaveUp === 0) continue
    const items = ch.items.map((it) => {
      const opts = it.options ?? []
      const correctOpt = opts.find((o) => o.isCorrect)
      const wrongOptions = opts
        .filter((o) => !o.isCorrect && o.count > 0)
        .sort((a, b) => b.count - a.count)
        .slice(0, 4)
        .map((o) => ({
          text: scrub(o.text),
          count: o.count,
          ...(o.errorTag?.title ? { errorTag: scrub(o.errorTag.title) } : {}),
        }))
        .filter((o) => o.text.length > 0)
      return {
        prompt: scrub(it.prompt),
        attempted: it.attempted,
        solved: it.solved,
        wrongOptions,
        ...(correctOpt?.text ? { correctOption: scrub(correctOpt.text) } : {}),
      }
    }).filter((it) => it.prompt.length > 0 || it.wrongOptions.length > 0)

    challenges.push({
      order: ch.order,
      title: scrub(ch.title),
      typeLabel: scrub(ch.typeLabel),
      attempted: ch.attempted,
      solved: ch.solved,
      gaveUp: ch.gaveUp,
      items: items.slice(0, 6),
    })
  }

  const commonErrors = view.commonErrors.slice(0, 6).map((e) => ({
    title: scrub(e.title),
    ...(e.question ? { question: scrub(e.question) } : {}),
    ...(e.wrongText ? { wrongText: scrub(e.wrongText) } : {}),
    ...(e.correctText ? { correctText: scrub(e.correctText) } : {}),
    studentsCount: e.studentsCount,
    studentsExposed: e.studentsExposed,
  }))

  const weakObjectives = view.objectives
    .filter((o) => o.level === 'weak' || (o.attempted > 0 && o.solved / o.attempted < 0.65))
    .slice(0, 6)
    .map((o) => ({ text: scrub(o.text), solved: o.solved, attempted: o.attempted }))

  return {
    lessonTitle: scrub(view.head.title),
    subject: view.head.subject?.nameHe ?? null,
    gradeLayer: layerOf(view.head.gradeLabel ?? view.head.className),
    completedStudents: view.head.counts.completed,
    challenges: challenges.slice(0, 10),
    commonErrors,
    weakObjectives,
  }
}

/* ניתוח דטרמיניסטי מהנתונים (fallback + דמו אורח) */
export function buildHeuristicMisconceptions(payload: AnonymizedMisconceptionPayload): MisconceptionsAnalysis {
  const out: SemanticMisconception[] = []

  for (const [idx, e] of payload.commonErrors.slice(0, 3).entries()) {
    const rate = e.studentsExposed > 0 ? Math.round((e.studentsCount / e.studentsExposed) * 100) : 0
    const related = payload.challenges
      .filter((c) => e.question && c.items.some((it) => it.prompt.includes(e.question!.slice(0, 20))))
      .map((c) => c.order)
    out.push({
      id: `h-err-${idx + 1}`,
      title: e.title || 'טעות חוזרת במושג מרכזי',
      pattern: e.wrongText && e.correctText
        ? `נצפתה בחירה חוזרת במסיח "${e.wrongText}" במקום "${e.correctText}" (${e.studentsCount} מתוך ${e.studentsExposed} תלמידים).`
        : `נצפתה טעות חוזרת סביב "${e.title}" אצל ${e.studentsCount} מתוך ${e.studentsExposed} תלמידים.`,
      teachingTip: e.wrongText && e.correctText
        ? `כדאי להציג על הלוח את ההבדל בין "${e.wrongText}" לבין "${e.correctText}" בעזרת דוגמה קונקרטית קצרה (2 דקות).`
        : 'כדאי להקדיש 2 דקות בתחילת השיעור הבא לדוגמה מוחשית ולבקש מהכיתה להסביר במילים שלה.',
      challengeOrders: related,
      severity: rate >= 40 ? 'high' : 'medium',
    })
  }

  if (out.length < 2) {
    const hardChallenges = [...payload.challenges]
      .filter((c) => c.attempted > 0 && c.solved / c.attempted < 0.7)
      .sort((a, b) => (a.solved / a.attempted) - (b.solved / b.attempted))
    for (const ch of hardChallenges.slice(0, 3 - out.length)) {
      const topWrong = ch.items.flatMap((it) => it.wrongOptions).sort((a, b) => b.count - a.count)[0]
      const rate = Math.round((ch.solved / ch.attempted) * 100)
      out.push({
        id: `h-ch-${ch.order}`,
        title: `קושי מתמשך סביב "${ch.title}"`,
        pattern: topWrong
          ? `באתגר ${ch.order} (${ch.typeLabel}) הצליחו ${ch.solved} מתוך ${ch.attempted} (${rate}%), וחלק מהתלמידים בחרו ב-"${topWrong.text}".`
          : `באתגר ${ch.order} (${ch.typeLabel}) הצליחו ${ch.solved} מתוך ${ch.attempted} (${rate}%).`,
        teachingTip: 'מומלץ לפתור יחד עם הכיתה דוגמה דומה שלב-אחר-שלב לפני תרגול החיזוק.',
        challengeOrders: [ch.order],
        severity: rate < 50 ? 'high' : 'medium',
      })
    }
  }

  const summaryLine = out.length > 0
    ? `זוהו ${out.length} מוקדי תפיסה לחיזוק מתוך ${payload.challenges.length} אתגרים שבהם נרשמו טעויות.`
    : 'לא נמצאו טעויות תפיסה חוזרות בשיעור זה — הכיתה שלטה היטב בחומר.'

  return {
    misconceptions: out,
    summaryLine,
    source: 'heuristic',
    analyzedChallenges: payload.challenges.length,
  }
}

const SYSTEM_PROMPT = `אתה ד"ר הולו, מומחה פדגוגי המנתח תוצאות כיתה אנונימיות (שאלות, מסיחים שנבחרו וספירות מצרפיות) כדי לזהות טעויות תפיסה סמנטיות (misconceptions) עבור המורה.

כללים קשיחים:
1. נתח **אך ורק** מתוך הנתונים המצורפים. חפש דפוסים משמעותיים — במיוחד אם אותו בלבול מושגי מופיע ביותר מאתגר אחד (למשל גם בבחירה מרובה וגם בהשלמת משפט) או סביב מסיח ספציפי.
2. עברית תקנית, פדגוגית, מכבדת ומדויקת. ניסוח זהיר ("נראה ש...", "נצפה בלבול בין...", "מהנתונים עולה...").
3. אסור להשתמש בשפה קלינית או שיפוטית (לא "חלשים", "לקות", "עצלנים", "בעייתיים").
4. אל תמציא שמות תלמידים ואל תמציא מספרים שלא מופיעים בקלט.
5. החזר 1 עד 4 טעויות תפיסה מובחנות (או מערך ריק אם אין מספיק טעויות). לכל אחת:
   - "title": כותרת קצרה ומדויקת (עד 70 תווים)
   - "pattern": הסבר תמציתי (1-2 משפטים, עד 220 תווים) שמקשר בין השאלות/המסיחים שנבחרו
   - "teachingTip": עצה מעשית של 2 דקות למורה בכיתה (1-2 משפטים, עד 200 תווים)
   - "challengeOrders": מערך מספרי האתגרים הרלוונטיים (מספרים שלמים מתוך הקלט בלבד)
   - "severity": "high" או "medium"
6. הוסף "summaryLine": משפט סיכום אחד (עד 160 תווים).

החזר JSON תקין בלבד:
{"summaryLine":"...","misconceptions":[{"title":"...","pattern":"...","teachingTip":"...","challengeOrders":[1,3],"severity":"high"}]}`

const CACHE_TTL_MS = 30 * 60_000
const MAX_CACHE = 200
const analysisCache = new Map<string, { at: number; data: MisconceptionsAnalysis }>()

export interface MisconceptionsDeps {
  askJson?: (system: string, user: string) => Promise<string>
  now?: () => number
}

function isSafePedagogicalText(text: string): boolean {
  return forbiddenHits(text, FORBIDDEN_CLINICAL).length === 0 && forbiddenHits(text, FORBIDDEN_JUDGMENTAL).length === 0
}

/* פענוח ואימות פלט ה-AI (טהור — נבדק ביחידה) */
export function parseMisconceptionsResponse(raw: string, validOrders: Set<number>, scrub: (s: string) => string): { summaryLine: string; misconceptions: SemanticMisconception[] } | null {
  const parsed = extractJson(raw) as { summaryLine?: unknown; misconceptions?: unknown } | null
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.misconceptions)) return null

  const out: SemanticMisconception[] = []
  for (const [idx, item] of parsed.misconceptions.slice(0, 4).entries()) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const title = typeof rec.title === 'string' ? scrub(rec.title).slice(0, 90) : ''
    const pattern = typeof rec.pattern === 'string' ? scrub(rec.pattern).slice(0, 280) : ''
    const teachingTip = typeof rec.teachingTip === 'string' ? scrub(rec.teachingTip).slice(0, 260) : ''
    if (!title || !pattern || !teachingTip) continue
    if (!isSafePedagogicalText(`${title} ${pattern} ${teachingTip}`)) continue
    const orders = Array.isArray(rec.challengeOrders)
      ? [...new Set(rec.challengeOrders.filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && validOrders.has(n)))].sort((a, b) => a - b)
      : []
    const severity = rec.severity === 'high' ? 'high' : 'medium'
    out.push({ id: `ai-m-${idx + 1}`, title, pattern, teachingTip, challengeOrders: orders, severity })
  }

  const rawSummary = typeof parsed.summaryLine === 'string' ? scrub(parsed.summaryLine).slice(0, 200) : ''
  const summaryLine = rawSummary && isSafePedagogicalText(rawSummary)
    ? rawSummary
    : (out.length > 0 ? `זוהו ${out.length} דפוסי תפיסה מרכזיים לחיזוק בכיתה.` : 'לא נמצאו טעויות תפיסה חוזרות בשיעור זה.')
  return { summaryLine, misconceptions: out }
}

export async function analyzeSubmissionMisconceptions(
  view: ClassSubmissionView,
  opts: { demo?: boolean; fresh?: boolean } = {},
  deps: MisconceptionsDeps = {},
): Promise<MisconceptionsAnalysis> {
  const now = deps.now ?? Date.now
  const payload = buildAnonymizedMisconceptionInput(view)

  /* אין טעויות כלל או מצב הדגמה אורח → ניתוח דטרמיניסטי מידי בלי עלות LLM */
  if (opts.demo || (payload.challenges.length === 0 && payload.commonErrors.length === 0)) {
    return buildHeuristicMisconceptions(payload)
  }

  const hash = createHash('sha1').update(JSON.stringify(payload)).digest('hex').slice(0, 16)
  const cacheKey = `${view.head.id}:${hash}`
  if (!opts.fresh) {
    const hit = analysisCache.get(cacheKey)
    if (hit && now() - hit.at < CACHE_TTL_MS) return hit.data
  }

  const askJson = deps.askJson ?? (hasGeminiKey() ? (sys, usr) => callGeminiJSON(sys, usr, 4000) : null)
  if (!askJson) return buildHeuristicMisconceptions(payload)

  try {
    const userPrompt = `נתח את נתוני השיעור האנונימיים הבאים וזהה טעויות תפיסה סמנטיות:\n${JSON.stringify(payload, null, 1)}`
    const raw = await askJson(SYSTEM_PROMPT, userPrompt)
    const validOrders = new Set(payload.challenges.map((c) => c.order))
    const scrub = makeFreeTextScrubber(collectSubmissionNames(view))
    const parsed = parseMisconceptionsResponse(raw, validOrders, scrub)
    if (parsed && (parsed.misconceptions.length > 0 || payload.commonErrors.length === 0)) {
      const result: MisconceptionsAnalysis = {
        ...parsed,
        source: 'ai',
        analyzedChallenges: payload.challenges.length,
      }
      analysisCache.set(cacheKey, { at: now(), data: result })
      if (analysisCache.size > MAX_CACHE) analysisCache.delete(analysisCache.keys().next().value as string)
      return result
    }
  } catch (err) {
    console.warn('[results:misconceptions] ניתוח AI נכשל, חוזר להיוריסטיקה:', err instanceof Error ? err.message : err)
  }

  return buildHeuristicMisconceptions(payload)
}
