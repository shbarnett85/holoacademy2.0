import { getGeminiClient, hasGeminiKey } from './gemini.js'
import { logAiUsage, type UsageContext } from './usageTracker.js'
import { generateImage as generateTogetherImage, styledPrompt } from './together.js'

/* ── מנוע התמונות ההיברידי של HoloAcademy (Together Qwen-Image ליצירה שוטפת + Gemini לעריכה בעברית) ──
   · IMAGE_PROVIDER=together|gemini (ברירת מחדל: together אם TOGETHER_API_KEY מוגדר — ~$0.006 לתמונה,
     זול פי ~5.5 מ-Gemini Image; אחרת gemini אם GEMINI_API_KEY מוגדר)
   · עריכת תמונה שיחתית בעברית → editImageInHebrew תמיד על Gemini (שומרת קומפוזיציה ומבינה עברית)
   ─────────────────────────────────────────────────────────────────────────── */

export type ImageProviderName = 'gemini' | 'together'

export function getActiveImageProvider(): ImageProviderName {
  const env = process.env.IMAGE_PROVIDER?.trim().toLowerCase()
  if (env === 'together') return 'together'
  if (env === 'gemini') return 'gemini'
  if (process.env.TOGETHER_API_KEY?.trim()) return 'together'
  return hasGeminiKey() ? 'gemini' : 'together'
}

function getHeroImageModels(): string[] {
  const primary = process.env.GEMINI_IMAGE_MODEL?.trim() || 'gemini-3.1-flash-image'
  return [...new Set([primary, 'gemini-3.1-flash-lite-image', 'gemini-2.5-flash-image'])]
}

function getLiteImageModels(): string[] {
  const primary = process.env.GEMINI_IMAGE_LITE_MODEL?.trim() || 'gemini-3.1-flash-lite-image'
  return [...new Set([primary, 'gemini-3.1-flash-image', 'gemini-2.5-flash-image'])]
}

/* תעריפים אמיתיים (2026, רזולוציית 1K ~1,120 image output tokens):
   - gemini-3.1-flash-lite-image: $30/1M → ~$0.034 לתמונה
   - gemini-3.1-flash-image / 2.5-flash-image: $60/1M → ~$0.067 לתמונה
   - gemini-3-pro-image: ~$0.134 לתמונה */
function estimateImageCostUsd(model: string): number {
  const lower = model.toLowerCase()
  if (lower.includes('lite')) return 0.034
  if (lower.includes('pro')) return 0.134
  return 0.067
}

export interface GeneratedImageResult {
  b64: string
  mimeType: string
  provider: ImageProviderName
  model: string
}

/* חילוץ חלק התמונה מתגובת Gemini */
function extractInlineImage(response: unknown): { b64: string; mimeType: string } | null {
  const candidates = (response as {
    candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> } }>
  })?.candidates
  for (const cand of candidates ?? []) {
    for (const part of cand.content?.parts ?? []) {
      if (part.inlineData?.data) {
        return {
          b64: part.inlineData.data,
          mimeType: part.inlineData.mimeType || 'image/png',
        }
      }
    }
  }
  return null
}

async function runGeminiImageCall(opts: {
  models: string[]
  parts: Array<{ text?: string; inlineData?: { data: string; mimeType: string } }>
  aspectRatio: '16:9' | '1:1'
  feature: 'image_gen' | 'image_edit'
  usage?: UsageContext
}): Promise<GeneratedImageResult> {
  const ai = getGeminiClient()
  const t0 = Date.now()
  let lastErr: unknown

  for (let mIdx = 0; mIdx < opts.models.length; mIdx++) {
    const model = opts.models[mIdx]
    const maxAttempts = mIdx === 0 ? 2 : 1
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts: opts.parts }],
          config: {
            abortSignal: AbortSignal.timeout(90_000),
            responseModalities: ['IMAGE'],
            imageConfig: { aspectRatio: opts.aspectRatio },
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any,
        })
        const img = extractInlineImage(response)
        if (!img) throw new Error(`Gemini (${model}) לא החזיר תמונה`)

        logAiUsage({
          provider: 'gemini',
          model,
          feature: opts.feature,
          inputTokens: 0,
          outputTokens: 0,
          costUsd: estimateImageCostUsd(model),
          latencyMs: Date.now() - t0,
          ...opts.usage,
        })
        return { b64: img.b64, mimeType: img.mimeType, provider: 'gemini', model }
      } catch (err) {
        lastErr = err
        const status = (err as { status?: number })?.status
        const msg = err instanceof Error ? err.message : String(err)
        const isTransient = status === 429 || status === 503 || status === 500 || /UNAVAILABLE|high demand|quota|RESOURCE_EXHAUSTED/i.test(msg)
        if (isTransient && attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 2000))
          continue
        }
        if (mIdx < opts.models.length - 1) {
          console.warn(`[img:gemini] ${model} failed (${status ?? 'err'}): ${msg.slice(0, 120)} → trying ${opts.models[mIdx + 1]}`)
          break
        }
        throw err
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('יצירת התמונה ב-Gemini נכשלה')
}

/* יצירת תמונת סצנה/חפץ — עם ניתוב היברידי ורפרנס דמות אופציונלי לד"ר הולו */
export async function generateSceneImage(opts: {
  prompt: string
  artStyle?: string
  aspectRatio: '16:9' | '1:1'
  hasDrHolo: boolean
  isHistorical?: boolean
  referenceImage?: { data: string; mimeType: string } | null
  extraNegative?: string
  usage?: UsageContext
}): Promise<GeneratedImageResult> {
  const provider = getActiveImageProvider()
  const styled = styledPrompt(opts.prompt, opts.artStyle)

  if (provider === 'together') {
    const t0 = Date.now()
    const width = opts.aspectRatio === '1:1' ? 512 : 1280
    const height = opts.aspectRatio === '1:1' ? 512 : 720
    const b64 = await generateTogetherImage(styled, width, height, opts.extraNegative)
    logAiUsage({
      provider: 'together',
      model: 'Qwen/Qwen-Image',
      feature: 'image_gen',
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0.006,
      latencyMs: Date.now() - t0,
      ...opts.usage,
    })
    return { b64, mimeType: 'image/png', provider: 'together', model: 'Qwen/Qwen-Image' }
  }

  const historicalGuard = opts.isHistorical
    ? ' CRITICAL HISTORICAL ACCURACY: Depict all ancient/historical buildings as NEWLY BUILT, COMPLETE, PRISTINE, with intact roofs, painted friezes and thriving period life — NEVER modern ruins, broken columns, or tourists.'
    : ''

  const noTextGuard = ' Do not include watermarks, captions, UI overlays, or garbled text.'

  const parts: Array<{ text?: string; inlineData?: { data: string; mimeType: string } }> = []
  let finalText: string

  if (opts.hasDrHolo && opts.referenceImage) {
    parts.push({ inlineData: opts.referenceImage })
    finalText =
      `Generate a new scene illustration featuring the EXACT SAME scientist character (Dr. Holo) shown in the reference image — keep his identical face, thick full white beard, short white hair, glowing cyan square-rimmed glasses, and translucent sapphire-blue futuristic lab coat with glowing cyan circuit patterns. ` +
      `Change his pose, facial expression, and surrounding scene to match this exact description: ${styled}.${historicalGuard}${noTextGuard}`
  } else {
    finalText = `Generate a vivid, high-craft illustration for an educational adventure game: ${styled}.${historicalGuard}${noTextGuard}`
  }
  parts.push({ text: finalText })

  try {
    return await runGeminiImageCall({
      models: opts.hasDrHolo ? getHeroImageModels() : getLiteImageModels(),
      parts,
      aspectRatio: opts.aspectRatio,
      feature: 'image_gen',
      usage: opts.usage,
    })
  } catch (err) {
    /* אם Gemini Image חסום ב-Free Tier (limit: 0 / 429) וקיים TOGETHER_API_KEY — fallback אוטומטי כדי לא לשבור יצירה */
    const msg = err instanceof Error ? err.message : String(err)
    const status = (err as { status?: number })?.status
    if (process.env.TOGETHER_API_KEY?.trim() && (status === 429 || /RESOURCE_EXHAUSTED|quota|limit:\s*0/i.test(msg))) {
      console.warn('[img:gemini] Gemini Image quota unavailable (Free Tier?) — falling back to Together AI')
      const width = opts.aspectRatio === '1:1' ? 512 : 1280
      const height = opts.aspectRatio === '1:1' ? 512 : 720
      const b64 = await generateTogetherImage(styled, width, height, opts.extraNegative)
      return { b64, mimeType: 'image/png', provider: 'together', model: 'Qwen/Qwen-Image' }
    }
    throw err
  }
}

/* עריכת תמונה קיימת לפי הוראה בעברית (או אנגלית) מהמורה — שומרת קומפוזיציה ודמויות */
export async function editImageInHebrew(opts: {
  sourceImage: { data: string; mimeType: string }
  instruction: string
  artStyle?: string
  aspectRatio?: '16:9' | '1:1'
  usage?: UsageContext
}): Promise<GeneratedImageResult> {
  const styleNote = opts.artStyle ? ` Keep the art style consistent (${opts.artStyle}).` : ''
  const prompt =
    `Edit the provided illustration according to the teacher's request (which may be written in Hebrew): "${opts.instruction.trim()}". ` +
    `Preserve the overall composition, lighting, character identity (especially Dr. Holo if present), and visual continuity — modify ONLY what the teacher requested.${styleNote} ` +
    `Do not add watermarks, captions, or garbled text.`

  return runGeminiImageCall({
    models: getHeroImageModels(),
    parts: [{ inlineData: opts.sourceImage }, { text: prompt }],
    aspectRatio: opts.aspectRatio ?? '16:9',
    feature: 'image_edit',
    usage: opts.usage,
  })
}
