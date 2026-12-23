import { supabaseAdmin } from './supabase.js'
import { hasAiUsageLog } from './activeColumn.js'

/* ── מעקב צריכת AI ועלויות (Unit Economics) ───────────────────────────────────
   מחשב עלות משוערת בדולרים לכל קריאת AI וכותב best-effort לטבלת ai_usage_log.
   לעולם לא זורק שגיאה — כשל בלוג לא מפיל בקשה. עמיד לפני המיגרציה דרך hasAiUsageLog.
   ─────────────────────────────────────────────────────────────────────────── */

export type AiProviderName = 'gemini' | 'claude' | 'runware' | 'together'

export type AiFeatureName =
  | 'quest_gen'
  | 'safety_check'
  | 'fact_text'
  | 'enhance_content'
  | 'image_gen'
  | 'image_edit'
  | 'image_review'
  | 'tts_gen'

interface TokenRate {
  inputPer1M: number
  outputPer1M: number
  cachedInputPer1M: number
}

/* תעריפי API עדכניים ($ למיליון טוקנים) — מעודכן לשנת 2026 */
const MODEL_RATES: Record<string, TokenRate> = {
  /* Gemini */
  'gemini-2.5-flash': { inputPer1M: 0.30, outputPer1M: 2.50, cachedInputPer1M: 0.03 },
  'gemini-2.5-flash-lite': { inputPer1M: 0.10, outputPer1M: 0.40, cachedInputPer1M: 0.01 },
  'gemini-2.5-pro': { inputPer1M: 1.25, outputPer1M: 10.00, cachedInputPer1M: 0.125 },
  'gemini-3.5-flash': { inputPer1M: 0.50, outputPer1M: 3.00, cachedInputPer1M: 0.05 },
  'gemini-3.5-flash-lite': { inputPer1M: 0.25, outputPer1M: 1.50, cachedInputPer1M: 0.025 },
  'gemini-3.8-flash': { inputPer1M: 0.75, outputPer1M: 3.75, cachedInputPer1M: 0.075 },
  'gemini-2.5-flash-preview-tts': { inputPer1M: 0.50, outputPer1M: 10.00, cachedInputPer1M: 0.05 },
  'gemini-3.8-flash-tts': { inputPer1M: 0.50, outputPer1M: 10.00, cachedInputPer1M: 0.05 },
  'gemini-3.8-flash-lite-tts': { inputPer1M: 0.25, outputPer1M: 6.00, cachedInputPer1M: 0.025 },
  /* Claude */
  'claude-sonnet-4-6': { inputPer1M: 3.00, outputPer1M: 15.00, cachedInputPer1M: 0.30 },
  'claude-haiku-4-5': { inputPer1M: 1.00, outputPer1M: 5.00, cachedInputPer1M: 0.10 },
}

/* עלות שולית לשאילתת Google Search Grounding (אחרי מכסה חינמית: $14/1000) */
const GROUNDING_MARGINAL_COST_USD = 0.014

function resolveRate(model: string): TokenRate {
  if (MODEL_RATES[model]) return MODEL_RATES[model]
  const lower = model.toLowerCase()
  if (lower.includes('flash-lite')) return { inputPer1M: 0.15, outputPer1M: 0.60, cachedInputPer1M: 0.015 }
  if (lower.includes('flash')) return { inputPer1M: 0.35, outputPer1M: 2.50, cachedInputPer1M: 0.035 }
  if (lower.includes('pro')) return { inputPer1M: 1.25, outputPer1M: 10.00, cachedInputPer1M: 0.125 }
  if (lower.includes('haiku')) return MODEL_RATES['claude-haiku-4-5']
  if (lower.includes('sonnet')) return MODEL_RATES['claude-sonnet-4-6']
  return { inputPer1M: 1.00, outputPer1M: 5.00, cachedInputPer1M: 0.10 }
}

export function estimateTokenCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
  cachedTokens = 0,
  groundedQueries = 0,
): number {
  const rate = resolveRate(model)
  const billableInput = Math.max(0, inputTokens - cachedTokens)
  const cost =
    (billableInput / 1_000_000) * rate.inputPer1M +
    (cachedTokens / 1_000_000) * rate.cachedInputPer1M +
    (outputTokens / 1_000_000) * rate.outputPer1M +
    groundedQueries * GROUNDING_MARGINAL_COST_USD
  return Math.round(cost * 1_000_000) / 1_000_000
}

export interface UsageContext {
  teacherId?: string | null
  schoolId?: string | null
  questId?: string | null
}

export interface AiUsageEntry extends UsageContext {
  provider: AiProviderName
  model: string
  feature: AiFeatureName
  inputTokens: number
  outputTokens: number
  cachedTokens?: number
  groundedQueries?: number
  costUsd?: number
  latencyMs?: number
}

const underTest = (): boolean => process.env.NODE_ENV === 'test' || !!process.env.VITEST

export function logAiUsage(entry: AiUsageEntry): void {
  if (underTest()) return

  const cached = entry.cachedTokens ?? 0
  const grounded = entry.groundedQueries ?? 0
  const costUsd =
    entry.costUsd ??
    estimateTokenCostUsd(entry.model, entry.inputTokens, entry.outputTokens, cached, grounded)

  console.log(
    `[ai:usage] ${entry.provider}/${entry.model} · ${entry.feature} · in=${entry.inputTokens} (cache=${cached}) out=${entry.outputTokens}${grounded ? ` search=${grounded}` : ''} · $${costUsd.toFixed(5)}${entry.latencyMs != null ? ` · ${(entry.latencyMs / 1000).toFixed(1)}s` : ''}`,
  )

  void (async () => {
    try {
      if (!(await hasAiUsageLog())) return
      await supabaseAdmin.from('ai_usage_log').insert({
        provider: entry.provider,
        model: entry.model,
        feature: entry.feature,
        teacher_id: entry.teacherId ?? null,
        school_id: entry.schoolId ?? null,
        quest_id: entry.questId ?? null,
        input_tokens: entry.inputTokens,
        output_tokens: entry.outputTokens,
        cached_tokens: cached,
        grounded_queries: grounded,
        cost_usd: costUsd,
        latency_ms: entry.latencyMs != null ? Math.round(entry.latencyMs) : null,
      })
    } catch (err) {
      console.error('[ai:usage] כתיבה ל-DB נכשלה (לא חוסם):', err instanceof Error ? err.message : err)
    }
  })()
}
