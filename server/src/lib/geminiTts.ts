import { getGeminiClient, hasGeminiKey } from './gemini.js'
import { logAiUsage, type UsageContext } from './usageTracker.js'
import { AppError } from '../middleware/errors.js'

/* ── מנוע קריינות עברית (Gemini Native TTS) עבור ד"ר הולו ─────────────────────
   מפיק קובץ WAV נקי (24kHz, 16-bit mono PCM + כותרת WAV 44 בתים — ללא תלות ב-ffmpeg).
   עלות משוערת: ~$0.001 לקליפ קצר (~$0.05 לשיעור שלם, מופק פעם אחת ונשמר ב-Storage).
   ─────────────────────────────────────────────────────────────────────────── */

function getTtsModels(): string[] {
  const primary = process.env.GEMINI_TTS_MODEL?.trim() || 'gemini-3.8-flash-lite-tts'
  return [...new Set([primary, 'gemini-3.8-flash-tts', 'gemini-2.5-flash-preview-tts'])]
}

/* קול גברי עמוק, רגוע ובוגר (נמדד 139Hz בעברית ישראלית טבעית) — ניתן להחלפה מ-.env (Enceladus / Alnilam / Umbriel / Gacrux) */
function getVoiceName(): string {
  return process.env.GEMINI_TTS_VOICE?.trim() || 'Enceladus'
}

/* עטיפת PCM גולמי (signed 16-bit LE) בכותרת WAV תקנית של 44 בתים */
export function pcmToWavBuffer(pcm: Buffer, sampleRate = 24000, channels = 1, bitsPerSample = 16): Buffer {
  const byteRate = (sampleRate * channels * bitsPerSample) / 8
  const blockAlign = (channels * bitsPerSample) / 8
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(channels, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(byteRate, 28)
  header.writeUInt16LE(blockAlign, 30)
  header.writeUInt16LE(bitsPerSample, 32)
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

function parseSampleRate(mimeType?: string): number {
  const m = mimeType?.match(/rate=(\d+)/i)
  return m ? Number(m[1]) : 24000
}

/* ניקוי טקסט לקריינות טבעית בעברית */
function cleanForSpeech(text: string): string {
  return text
    .replace(/\{DR_HOLO\}/g, 'דוקטור הולו')
    .replace(/ד["״']ר\s+הולו/g, 'דוקטור הולו')
    .replace(/[*_#`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export interface SynthesizeSpeechResult {
  wavBuffer: Buffer
  durationSec: number
  model: string
}

export async function synthesizeHebrewNarration(opts: {
  text: string
  toneHint?: string
  usage?: UsageContext
}): Promise<SynthesizeSpeechResult> {
  if (!hasGeminiKey()) {
    throw new AppError(503, 'קריינות AI דורשת הגדרת GEMINI_API_KEY')
  }

  const spoken = cleanForSpeech(opts.text)
  if (!spoken) throw new AppError(400, 'אין טקסט לקריינות')

  /* שולחים את הטקסט העברי הנקי בלבד — ללא הנחיית פתיח באנגלית!
     הנחיה באנגלית גורמת למודל ה-TTS גם להקריא את ההוראה בקול וגם לעבור למבטא אנגלי כבד בעברית. */
  const prompt = spoken

  const ai = getGeminiClient()
  const models = getTtsModels()
  const voiceName = getVoiceName()
  const t0 = Date.now()
  let lastErr: unknown

  for (let mIdx = 0; mIdx < models.length; mIdx++) {
    const model = models[mIdx]
    const maxAttempts = mIdx === 0 ? 2 : 1
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          config: {
            abortSignal: AbortSignal.timeout(60_000),
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } as any,
        })

        const candidates = (response as {
          candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> } }>
        }).candidates
        let audioPart: { data: string; mimeType?: string } | null = null
        for (const c of candidates ?? []) {
          for (const p of c.content?.parts ?? []) {
            if (p.inlineData?.data) {
              audioPart = { data: p.inlineData.data, mimeType: p.inlineData.mimeType }
              break
            }
          }
          if (audioPart) break
        }
        if (!audioPart) throw new Error(`Gemini TTS (${model}) לא החזיר אודיו`)

        const rawBuf = Buffer.from(audioPart.data, 'base64')
        const isWavAlready = audioPart.mimeType?.includes('wav') || rawBuf.subarray(0, 4).toString('ascii') === 'RIFF'
        const sampleRate = parseSampleRate(audioPart.mimeType)
        const wavBuffer = isWavAlready ? rawBuf : pcmToWavBuffer(rawBuf, sampleRate, 1, 16)
        const pcmBytes = isWavAlready ? Math.max(0, rawBuf.length - 44) : rawBuf.length
        const durationSec = Math.round((pcmBytes / (sampleRate * 2)) * 10) / 10

        const um = (response as { usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number } }).usageMetadata
        const inputTokens = um?.promptTokenCount ?? Math.ceil(spoken.length / 2)
        const outputTokens = um?.candidatesTokenCount ?? Math.ceil(durationSec * 25)

        logAiUsage({
          provider: 'gemini',
          model,
          feature: 'tts_gen',
          inputTokens,
          outputTokens,
          latencyMs: Date.now() - t0,
          ...opts.usage,
        })

        return { wavBuffer, durationSec, model }
      } catch (err) {
        lastErr = err
        const status = (err as { status?: number })?.status
        const msg = err instanceof Error ? err.message : String(err)
        const isTransient = status === 429 || status === 503 || status === 500 || /UNAVAILABLE|high demand/i.test(msg)
        if (isTransient && attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 2000))
          continue
        }
        if (mIdx < models.length - 1) {
          console.warn(`[tts:gemini] ${model} failed (${status ?? 'err'}): ${msg.slice(0, 120)} → trying ${models[mIdx + 1]}`)
          break
        }
        throw err
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new AppError(502, 'יצירת הקריינות נכשלה')
}
