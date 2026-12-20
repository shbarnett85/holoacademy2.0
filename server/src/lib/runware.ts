import { randomUUID } from 'node:crypto'

export const RUNWARE_MODEL = 'runware:108@1' // Qwen-Image

/* ששת הסגנונות האמנותיים הסופיים → fragment לפרומפט התמונה.
   הסגנון מצורף *אחרי* תיאור ד"ר הולו + ההבעה (resolveDrHolo ב-images.ts), כך שהזהות נשמרת בכל סגנון. */
const STYLE_SUFFIX: Record<string, string> = {
  'digital-painting': 'digital painting style, vibrant colors, detailed illustration',
  realistic: 'photorealistic, cinematic lighting, high detail',
  comic: 'comic book style, bold outlines, dynamic composition',
  storybook: "soft watercolor children's storybook illustration, warm gentle colors, friendly rounded shapes, whimsical hand-painted look, cozy and inviting",
  anime: 'anime and manga art style, cel shaded, expressive characters, vibrant, clean linework, Japanese animation aesthetic',
  /* בלי מילת המותג "Pixar" — FLUX מצייר שמות מותג כטקסט בתמונה (נצפה: "PIXAR" בשמיים) */
  'pixar-3d': '3D animated feature film style, soft rounded forms, warm cinematic lighting, expressive friendly characters, polished render',
}

/* סגנון לא מוכר (למשל pixel-art ישן שהוסר) → fallback ל-digital-painting, לא נשבר */
export function styledPrompt(imagePrompt: string, artStyle?: string): string {
  const style = STYLE_SUFFIX[artStyle ?? ''] ?? STYLE_SUFFIX['digital-painting']
  /* הגנרטור לפעמים מטמיע את שם הסגנון בתוך ה-imagePrompt עצמו ("..., pixar 3d style") —
     מילת מותג בפרומפט חיובי מנוצחת את ה-negative ומצוירת כטקסט. מסירים אותה תמיד. */
  const clean = imagePrompt.replace(/,?\s*pixar[\s-]*(3d)?\s*(style)?/gi, '').trim()
  /* איסור טקסט גורף — מודל התמונות מג'בר כיתוב (שלטים "PIXIAT", כותרות ג'יבריש).
     המגן בפרומפט החיובי חזק מה-negative לבדו. */
  return `${clean}, ${style}, no text, no words, no lettering, no signs, no captions, no labels`
}

const BASE_NEGATIVE = 'text, letters, words, captions, watermark, signature'

/* תוספת ל-negative בהדמיות היסטוריות — מונע הריסות, סדקים, שברים וחורים מודרניים */
export const HISTORICAL_NEGATIVE =
  'ruins, crumbling, weathered stone, eroded, broken columns, modern city, tourists, cars, power lines, scaffolding, ' +
  'roofless, missing roof, open-air ruins, partial structure, collapsed roof, broken pediment, incomplete building, exposed interior, ' +
  'cracks, cracked, fissures, fractures, shattered, holes, broken wall, broken glass, damaged ceiling, peeling plaster, chipped stone, decay'

export class RunwareError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message)
  }
}

export function hasRunwareKey(): boolean {
  return !!process.env.RUNWARE_API_KEY?.trim()
}

export function requireRunwareKey(): string {
  const key = process.env.RUNWARE_API_KEY?.trim()
  if (!key) throw new RunwareError(503, 'IMAGE_CONFIG', 'שירות התמונות טרם הוגדר. פנו למנהל המערכת.')
  return key
}

interface RunwareResponse {
  data?: Array<{ taskUUID?: string; imageBase64Data?: string; cost?: number }>
  errors?: Array<{ code?: string }>
}

/* Never forward upstream messages, request payloads or credentials to the editor or SSE. */
function providerError(status: number, code?: string): RunwareError {
  if (status === 402 || /balance|credit|funds|payment|quota/i.test(code ?? '')) {
    return new RunwareError(503, 'IMAGE_BALANCE', 'אין יתרה מספקת בשירות התמונות. פנו למנהל המערכת.')
  }
  if (status === 401 || status === 403 || /auth|apiKey/i.test(code ?? '')) {
    return new RunwareError(503, 'IMAGE_AUTH', 'החיבור לשירות התמונות נדחה. פנו למנהל המערכת.')
  }
  if (/safety|nsfw|moderation/i.test(code ?? '')) {
    return new RunwareError(422, 'IMAGE_SAFETY', 'שירות התמונות דחה את התיאור. נסו לשנות אותו.')
  }
  if (status === 429 || /rateLimit|tooManyRequests/i.test(code ?? '')) {
    return new RunwareError(429, 'IMAGE_RATE_LIMIT', 'שירות התמונות עמוס. נסו להשלים את התמונות החסרות בעוד דקה.')
  }
  return new RunwareError(502, 'IMAGE_PROVIDER', 'יצירת התמונה נכשלה. נסו שוב או שנו את תיאור התמונה.')
}

export async function generateRunwareImage(
  prompt: string,
  width: number,
  height: number,
  extraNegative?: string,
): Promise<{ b64: string; costUsd: number }> {
  const apiKey = requireRunwareKey()
  const taskUUID = randomUUID()
  const signal = AbortSignal.timeout(90_000)
  // A timed-out job may already have been billed. Never resubmit it automatically.
  try {
    const res = await fetch('https://api.runware.ai/v1', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify([{
        taskType: 'imageInference',
        taskUUID,
        model: RUNWARE_MODEL,
        positivePrompt: prompt,
        negativePrompt: extraNegative ? `${BASE_NEGATIVE}, ${extraNegative}` : BASE_NEGATIVE,
        width,
        height,
        steps: 20,
        numberResults: 1,
        outputType: 'base64Data',
        outputFormat: 'PNG',
        includeCost: true,
      }]),
    })
    const body = await res.json().catch(() => null) as RunwareResponse | null
    if (signal.aborted) throw signal.reason
    if (!res.ok || body?.errors?.length) {
      const error = providerError(res.status, body?.errors?.[0]?.code)
      console.warn('[runware]', taskUUID, res.status, error.code)
      throw error
    }
    const result = body?.data?.find((image) => image.taskUUID === taskUUID)
    const b64 = result?.imageBase64Data
    if (typeof b64 !== 'string' || !b64.startsWith('iVBORw0KGgo') || b64.length < 60) {
      throw new RunwareError(502, 'IMAGE_INVALID', 'שירות התמונות לא החזיר תמונה תקינה. נסו שוב.')
    }
    // 20-step pricing estimate only when the provider omits the actual cost.
    const cost = result?.cost
    const costUsd = typeof cost === 'number' && Number.isFinite(cost) && cost >= 0
      ? cost : width === 512 && height === 512 ? 0.0045 : 0.0119
    return { b64, costUsd }
  } catch (err) {
    if (err instanceof RunwareError) throw err
    if (signal.aborted || (err instanceof Error && err.name === 'TimeoutError')) {
      throw new RunwareError(504, 'IMAGE_TIMEOUT', 'יצירת התמונה ארכה זמן רב מדי. נסו להשלים תמונות חסרות בהמשך.')
    }
    throw new RunwareError(502, 'IMAGE_CONNECTION', 'אין כרגע חיבור לשירות התמונות. נסו שוב בעוד רגע.')
  }
}
