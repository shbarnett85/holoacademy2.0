import { claude } from './claude.js'
import { modelUnavailable } from './claudeCalls.js'
import { engineFor } from './modelRouter.js'
import { logAiUsage } from './usageTracker.js'

/* ── בקרת דיוק של תמונת סצנה אחרי היצירה ──
   מודל התמונות טועה גם כשהפרומפט נכון (שמש קטנה שמתנגשת בכוכב לכת, שני כדורי ארץ, חגורת אסטרואידים במקום הלא נכון),
   ולכן בודקים את התמונה עצמה, ולא רק את הפרומפט. נכשלת-פתוח: תקלה טכנית לא חוסמת יצירה.
   כיבוי: IMAGE_REVIEW=0

   המודל: Claude Haiku 5.5 (לבקשת המשתמש; היה Sonnet 4.6, והבקרה עלתה יותר מהתמונה עצמה: כ-0.85 סנט מול 0.58).
   חזרה למודל אחר בלי דיפלוי: IMAGE_REVIEW_MODEL. ב-Haiku 5.5 החשיבה פועלת כברירת מחדל ונספרת ב-max_tokens,
   ולכן התקרה גבוהה מהתשובה עצמה; בלי מקום לחשיבה התשובה נקטעת לפני ה-JSON, והבקרה נכשלת-פתוח בלי לבדוק דבר. */
const DEFAULT_MODEL = 'claude-haiku-5-5'
const reviewModel = (): string => process.env.IMAGE_REVIEW_MODEL?.trim() || DEFAULT_MODEL
const GEMINI_REVIEW_MODEL = (): string => process.env.GEMINI_IMAGE_REVIEW_MODEL?.trim() || 'gemini-2.5-flash-lite'
/* מפתח שלא מורשה למודל של הבקרה: הבקרה רצה על המודל הקודם, כדי שלא תיכבה בשקט */
const FALLBACK_MODEL = 'claude-sonnet-4-6'

const INSTRUCTION = `You check one background image from an educational game for children. The students learn from it, so it must not teach anything false.
Report only clear errors that a teacher would notice:
- Scientific errors: wrong relative sizes of well-known objects (the Sun far smaller than a planet), celestial bodies touching, overlapping or colliding, a body shown twice in one view (two Earths, two Moons), objects in the wrong place (the asteroid belt around the outer planets instead of between Mars and Jupiter), wrong features (rings on a rocky planet), wrong anatomy or biology, impossible physics or geography presented as real.
- Historical errors: modern objects in a past era, ruins where the scene shows a building in use, wrong era clothing or architecture.
- Readable text, letters or labels in the image.
- Child safety (elementary school ages 6-14): any nudity or suggestive imagery, gore, graphic blood or violence, frightening horror visuals, weapons aimed at the viewer, alcohol/smoking/drugs, or hate symbols.
Artistic style, dramatic light and simplification are fine. Do not report something you are unsure about.`

export interface ImageReview { ok: boolean; problems: string[] }

/* אובייקט ה-JSON הראשון בתשובה. המודל מוסיף לפעמים טקסט אחרי התשובה, ו"מהסוגר הראשון עד האחרון" נשבר אז בפענוח:
   הבקרה נכשלה-פתוח, ותמונה עם טעות נחשבה תקינה. */
export function firstJsonObject(text: string): string | null {
  const start = text.indexOf('{')
  if (start < 0) return null
  let depth = 0
  let inString = false
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (ch === '\\') i++
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{') depth++
    else if (ch === '}' && --depth === 0) return text.slice(start, i + 1)
  }
  return null
}

const mediaTypeOf = (b64: string): 'image/png' | 'image/jpeg' | 'image/webp' =>
  b64.startsWith('/9j/') ? 'image/jpeg' : b64.startsWith('UklG') ? 'image/webp' : 'image/png'

/* בקרת ראייה ב-Gemini Flash-Lite (~$0.0001 לתמונה, ~0.5 שניות) */
async function reviewWithGemini(b64: string, promptText: string): Promise<string> {
  const key = process.env.GEMINI_API_KEY?.trim()
  if (!key) throw new Error('GEMINI_API_KEY חסר')
  const model = GEMINI_REVIEW_MODEL()
  const t0 = Date.now()
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{
        role: 'user',
        parts: [
          { inlineData: { mimeType: mediaTypeOf(b64), data: b64 } },
          { text: promptText },
        ],
      }],
      generationConfig: {
        maxOutputTokens: 1000,
        responseMimeType: 'application/json',
        thinkingConfig: { thinkingBudget: 0 },
      },
    }),
  })
  if (!res.ok) throw new Error(`Gemini vision ${res.status}: ${(await res.text().catch(() => '')).slice(0, 120)}`)
  const data = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[]
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number }
  }
  logAiUsage({
    provider: 'gemini',
    model,
    feature: 'image_review',
    inputTokens: data.usageMetadata?.promptTokenCount ?? 0,
    outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
    latencyMs: Date.now() - t0,
  })
  return (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('').trim()
}

export async function reviewSceneImage(b64: string, ctx: { prompt: string; establishing?: boolean; lessonTitle?: string }): Promise<ImageReview> {
  if (process.env.IMAGE_REVIEW === '0') return { ok: true, problems: [] }
  try {
    const rules = ctx.establishing
      ? `${INSTRUCTION}\n- This image is an establishing shot of a place: any person, character, crowd or animal in it is an error.`
      : INSTRUCTION
    const promptText = `${rules}\n\nLesson: ${ctx.lessonTitle ?? ''}\nIntended scene: ${ctx.prompt}\n\nLook at the image itself, not at the intended scene. First list every distinct object you see and where it is: count each surface, sphere, horizon or body separately, including a curved horizon or atmosphere at the edge of the frame. Then judge whether this could be real.\nAnswer with JSON only: {"seen": ["..."], "problems": ["short description in English"]}. An empty problems list means the image is fine.`

    const explicitModel = process.env.IMAGE_REVIEW_MODEL?.trim()
    const useGemini = engineFor('imageprompt') === 'gemini' && !(explicitModel && /^claude/i.test(explicitModel))

    let text = ''
    if (useGemini) {
      text = await reviewWithGemini(b64, promptText)
    } else {
      const ask = (model: string) => claude.messages.create({
        model,
        max_tokens: 4000,
        messages: [{
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: mediaTypeOf(b64), data: b64 } },
            /* קודם רישום של מה שרואים ואיפה, ואז הכרעה: בלי הרישום המודל מאשר לפי הכוונה בפרומפט ולא לפי התמונה (תמונת ירח עם שני כדורי ארץ עברה) */
            { type: 'text', text: promptText },
          ],
        }],
      })
      const model = reviewModel()
      const res = await ask(model).catch((err: unknown) => {
        if (model === FALLBACK_MODEL || !modelUnavailable(err)) throw err
        console.warn(`[images] ${model} לא זמין למפתח הזה, הבקרה רצה על ${FALLBACK_MODEL}`)
        return ask(FALLBACK_MODEL)
      })
      const block = res.content.find((b) => b.type === 'text')
      text = block && block.type === 'text' ? block.text : ''
    }
    const json = firstJsonObject(text)
    if (!json) throw new Error('אין JSON בתשובה')
    const parsed = JSON.parse(json) as { problems?: unknown }
    const problems = Array.isArray(parsed.problems) ? parsed.problems.filter((p): p is string => typeof p === 'string' && !!p.trim()) : []
    return { ok: problems.length === 0, problems }
  } catch (err) {
    console.warn('[images] בקרת תמונה נכשלה, ממשיכים בלי בקרה:', err instanceof Error ? err.message : err)
    return { ok: true, problems: [] }
  }
}
