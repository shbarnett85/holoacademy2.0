/* ── קליינט Gemini משותף (REST v1beta + SDK למולטימדיה) ─────────────────────────
   · REST v1beta עבור JSON / Safety / Text: תמיכה מלאה ב-AbortSignal, failover אוטומטי
     ב-503/429 (flash → flash-lite → 3.5-flash-lite), Google Search Grounding אופציונלי
     עם circuit breaker (10 דקות ב-Free Tier), ומעקב עלויות אמיתיות (usageTracker).
   · @google/genai (v1beta) דרך getGeminiClient() עבור Gemini Native Image ו-Gemini TTS.
   המפתח נקרא מ-env בלבד (GEMINI_API_KEY), לעולם לא בקוד. */

import { createHash } from 'node:crypto'
import { GoogleGenAI } from '@google/genai'
import { logAiUsage, type AiFeatureName } from './usageTracker.js'

const FACTS_MODEL = process.env.GEMINI_FACTS_MODEL || 'gemini-2.5-flash'
/* מודל בדיקת העובדות והתקינות הלשונית (factCheck / scopedFactFix) — ברירת מחדל gemini-2.5-pro
   לאיכות עברית גבוהה ותפיסת טעויות סמנטיות שמודל Flash מפספס; ניתן להחלפה דרך GEMINI_FACTCHECK_MODEL. */
const FACTCHECK_MODEL = process.env.GEMINI_FACTCHECK_MODEL || 'gemini-2.5-pro'
/* מודל התוכן (יצירת שיעורים, התאמת חידות והגהת וריאנטים) — ברירת מחדל gemini-2.5-pro
   (נבדק ב-A/B מול Flash: 0 שגיאות תוכן/עברית, ציות מלא לפרומפט תמונות, תוספת ~17 אג׳ לשיעור;
   ניתן להחלפה דרך GEMINI_CONTENT_MODEL ב-env). */
const CONTENT_MODEL = process.env.GEMINI_CONTENT_MODEL || 'gemini-2.5-pro'
const SAFETY_MODEL = process.env.GEMINI_SAFETY_MODEL || 'gemini-2.5-flash-lite'

/* circuit breaker ל-Google Search Grounding כש-Free Tier מחזיר 429 limit: 0 */
let googleSearchCooldownUntil = 0

export function isGoogleSearchAvailable(): boolean {
  return Date.now() >= googleSearchCooldownUntil
}

let cachedClient: GoogleGenAI | null = null
let cachedKey = ''

export function hasGeminiKey(): boolean {
  return !!process.env.GEMINI_API_KEY?.trim()
}

/* קליינט SDK (v1beta) לשימוש מודולי התמונות והקריינות */
export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim()
  if (!apiKey) throw new Error('GEMINI_API_KEY חסר ב-env')
  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new GoogleGenAI({ apiKey, apiVersion: 'v1beta' })
    cachedKey = apiKey
  }
  return cachedClient
}

function buildFailoverChain(primary: string): string[] {
  return [...new Set([primary, 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-3.5-flash-lite'])]
}

function buildThinkingConfig(model: string, thinkingBudget?: number): Record<string, unknown> | undefined {
  if (thinkingBudget === undefined) return undefined
  if (/^gemini-3/i.test(model)) {
    return thinkingBudget === 0 ? { thinkingLevel: 'minimal' } : { thinkingLevel: 'low' }
  }
  if (/pro/i.test(model) && thinkingBudget === 0) {
    return undefined /* thinkingBudget=0 לא נתמך ב-2.5-pro */
  }
  return { thinkingBudget }
}

interface GeminiResponsePayload {
  candidates?: {
    content?: { parts?: { text?: string }[] }
    finishReason?: string
    groundingMetadata?: { webSearchQueries?: string[] }
  }[]
  usageMetadata?: {
    promptTokenCount?: number
    candidatesTokenCount?: number
    thoughtsTokenCount?: number
    cachedContentTokenCount?: number
  }
}

/* ליבת הקריאה ל-Gemini: model + failover אוטומטי על 503/429 + מעקב עלויות.
   signal (אופציונלי): מבטל את ה-fetch עצמו וחוסם ניסיונות נוספים (נבדק ב-geminiAbort.test.ts). */
async function geminiCall(
  primaryModel: string,
  system: string | undefined,
  user: string,
  maxTokens: number,
  opts: {
    json?: boolean
    signal?: AbortSignal
    thinkingBudget?: number
    googleSearch?: boolean
    feature?: AiFeatureName
    maxAttemptsPrimary?: number
    cachedContent?: string | null
  } = {},
): Promise<string> {
  const key = process.env.GEMINI_API_KEY?.trim()
  if (!key) throw new Error('GEMINI_API_KEY חסר ב-env')

  const { json = false, signal, thinkingBudget, feature = 'quest_gen', maxAttemptsPrimary = 2 } = opts
  let useSearch = !!opts.googleSearch && Date.now() >= googleSearchCooldownUntil
  let activeCache = opts.cachedContent ?? null
  const chain = buildFailoverChain(primaryModel)
  const t0 = Date.now()
  let lastErr = 'Gemini failed'

  for (let mIdx = 0; mIdx < chain.length; mIdx++) {
    const model = chain[mIdx]
    const attempts = mIdx === 0 ? maxAttemptsPrimary : 1

    for (let attempt = 0; attempt < attempts; attempt++) {
      signal?.throwIfAborted()
      if (attempt > 0) await new Promise((r) => setTimeout(r, 1200 * attempt))
      signal?.throwIfAborted()

      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`
      const is25WithTools = useSearch && /^gemini-2\.5/i.test(model)
      const thinkingConfig = buildThinkingConfig(model, thinkingBudget)
      const useCacheNow = mIdx === 0 && !!activeCache

      const genConfig: Record<string, unknown> = {
        maxOutputTokens: maxTokens,
        ...(json && !is25WithTools ? { responseMimeType: 'application/json' } : {}),
        ...(thinkingConfig ? { thinkingConfig } : {}),
      }
      const body: Record<string, unknown> = {
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: genConfig,
      }
      if (useCacheNow) body.cachedContent = activeCache
      else if (system) body.systemInstruction = { parts: [{ text: system }] }
      if (useSearch) body.tools = [{ googleSearch: {} }]

      const attemptTimeout = AbortSignal.timeout(120_000)
      const fetchSignal = signal ? AbortSignal.any([signal, attemptTimeout]) : attemptTimeout
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: fetchSignal,
      })

      if (res.ok) {
        const data = (await res.json()) as GeminiResponsePayload
        const text = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('').trim()
        const um = data.usageMetadata
        const searchQueries = data.candidates?.[0]?.groundingMetadata?.webSearchQueries?.length ?? 0
        logAiUsage({
          provider: 'gemini',
          model,
          feature,
          inputTokens: um?.promptTokenCount ?? 0,
          /* ב-Gemini 2.5 טוקני החשיבה (thoughtsTokenCount) מחויבים בתעריף output — נכללים בחישוב האמיתי */
          outputTokens: (um?.candidatesTokenCount ?? 0) + (um?.thoughtsTokenCount ?? 0),
          cachedTokens: um?.cachedContentTokenCount ?? 0,
          groundedQueries: searchQueries,
          latencyMs: Date.now() - t0,
        })
        if (text) return text
        lastErr = `תגובה ריקה (finish=${data.candidates?.[0]?.finishReason ?? '?'})`
        continue
      }

      const errBody = (await res.text().catch(() => '')).slice(0, 160)
      lastErr = `Gemini ${res.status}: ${errBody}`

      /* אם מטמון הקשר (Explicit Context Cache) פג/נדחה — חוזרים מיד ל-systemInstruction רגיל */
      if (useCacheNow && (res.status === 400 || res.status === 404)) {
        evictContextCacheByName(activeCache!)
        activeCache = null
        signal?.throwIfAborted()
        attempt--
        continue
      }

      /* אם Google Search חסום ב-Free Tier (429 / limit: 0) — נכנס ל-cooldown של 10 דקות ומנסה מיד בלי חיפוש */
      if (useSearch && (res.status === 429 || res.status === 400)) {
        googleSearchCooldownUntil = Date.now() + 10 * 60_000
        useSearch = false
        signal?.throwIfAborted()
        attempt-- /* חזרה מידית על אותו מודל בלי Search */
        continue
      }

      if (res.status !== 429 && res.status < 500) {
        throw new Error(lastErr) /* 4xx (מפתח/בקשה) — לא לחזור */
      }
      /* 503/429 → אם בוטל, זורק מיד לפני retry או failover */
      signal?.throwIfAborted()
    }
  }
  throw new Error(lastErr)
}

/* ── Explicit Context Caching ב-Gemini (v1beta/cachedContents) ──────────────────
   מאחסן את ה-systemInstruction הקבוע של שיעור (כללי הזהב + האתגרים/טקסט המקוריים) פעם אחת
   ל-60 דקות, ומאפשר לכל הפרופילים בכיתה לשלם תעריף cached מופחת (~75%-90% חיסכון בקלט).
   אם התוכן קצר מסף המינימום של Gemini או המטמון לא נתמך — חוזר אוטומטית ובשקט ל-systemInstruction רגיל. */
const CONTEXT_CACHE_MIN_CHARS = 2400
const CONTEXT_CACHE_TTL_SEC = 3600
const CONTEXT_CACHE_MAX_ENTRIES = 60
const contextCacheStore = new Map<string, { name: string | null; expiresAt: number }>()
const contextCacheInflight = new Map<string, Promise<string | null>>()

function evictContextCacheByName(name: string): void {
  for (const [k, v] of contextCacheStore) {
    if (v.name === name) contextCacheStore.delete(k)
  }
}

export async function getOrCreateGeminiContextCache(
  model: string,
  systemText: string,
  ttlSeconds = CONTEXT_CACHE_TTL_SEC,
): Promise<string | null> {
  if (process.env.GEMINI_EXPLICIT_CACHE === '0') return null
  if (systemText.length < CONTEXT_CACHE_MIN_CHARS) return null
  const key = process.env.GEMINI_API_KEY?.trim()
  if (!key) return null

  const digest = createHash('sha1').update(`${model}\0${systemText}`).digest('hex').slice(0, 20)
  const hit = contextCacheStore.get(digest)
  if (hit && Date.now() < hit.expiresAt) return hit.name

  const pending = contextCacheInflight.get(digest)
  if (pending) return pending

  const creation = (async (): Promise<string | null> => {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/cachedContents?key=${key}`
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: model.startsWith('models/') ? model : `models/${model}`,
          systemInstruction: { parts: [{ text: systemText }] },
          ttl: `${ttlSeconds}s`,
        }),
        signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) {
        /* למשל תוכן מתחת לסף הטוקנים המינימלי של Gemini — זוכרים שלא לנסות שוב 30 דקות */
        contextCacheStore.set(digest, { name: null, expiresAt: Date.now() + 30 * 60_000 })
        return null
      }
      const data = (await res.json()) as { name?: string }
      const name = typeof data.name === 'string' && data.name.length > 0 ? data.name : null
      contextCacheStore.set(digest, {
        name,
        expiresAt: Date.now() + Math.max(60, ttlSeconds - 300) * 1000,
      })
      if (contextCacheStore.size > CONTEXT_CACHE_MAX_ENTRIES) {
        contextCacheStore.delete(contextCacheStore.keys().next().value as string)
      }
      return name
    } catch {
      return null
    } finally {
      contextCacheInflight.delete(digest)
    }
  })()

  contextCacheInflight.set(digest, creation)
  return creation
}

/* קריאת JSON עם Explicit Context Caching (לייצוא וריאציות כיתתי: ה-system הקבוע נשמר ב-Gemini לשעה) */
export async function callGeminiJSONCached(
  system: string,
  user: string,
  maxTokens = 12000,
  opts: { signal?: AbortSignal; model?: string; thinkingBudget?: number } = {},
): Promise<string> {
  const model = opts.model ?? CONTENT_MODEL
  const cachedContent = await getOrCreateGeminiContextCache(model, system)
  return geminiCall(model, system, user, maxTokens, {
    json: true,
    signal: opts.signal,
    thinkingBudget: opts.thinkingBudget ?? 1024,
    feature: 'quest_gen',
    maxAttemptsPrimary: 2,
    cachedContent,
  })
}

/* קריאת JSON (system+user) — ליצירת שיעור/חידות/הגהת וריאנטים על Pro עם תקרת חשיבה מבוקרת (1024) למניעת התנפחות עלות/זמן. */
export async function callGeminiJSON(system: string, user: string, maxTokens = 32000, signal?: AbortSignal): Promise<string> {
  return geminiCall(CONTENT_MODEL, system, user, maxTokens, {
    json: true,
    signal,
    thinkingBudget: 1024,
    feature: 'quest_gen',
    maxAttemptsPrimary: 2,
  })
}

/* קריאת בטיחות ייעודית: **thinking כבוי** (thinkingBudget=0 / minimal) + failover מהיר. */
export async function callGeminiSafety(system: string, user: string): Promise<string> {
  return geminiCall(SAFETY_MODEL, system, user, 1500, {
    json: true,
    thinkingBudget: 0,
    feature: 'safety_check',
    maxAttemptsPrimary: 3,
  })
}

/* השער המשותף: Gemini-לעובדות מופעל כאשר GROUNDING=1 או AI_PROVIDER=gemini (ולא GROUNDING=0) **וגם** יש מפתח. */
export function useGeminiForFacts(): boolean {
  if (!hasGeminiKey()) return false
  const flag = (process.env.GROUNDING ?? '').trim().toLowerCase()
  if (flag === '0' || flag === 'false' || flag === 'off' || flag === 'no') return false
  if (flag === '1' || flag === 'true' || flag === 'on' || flag === 'yes') return true
  return (process.env.AI_PROVIDER ?? '').trim().toLowerCase() === 'gemini'
}

/* קריאת טקסט פשוטה ל-Gemini: prompt יחיד → טקסט. מהיר (thinkingBudget=0) + Google Search אופציונלי. */
export async function callGeminiText(
  prompt: string,
  maxTokens = 8000,
  json = false,
  opts?: { googleSearch?: boolean; thinkingBudget?: number },
): Promise<string> {
  return geminiCall(FACTS_MODEL, undefined, prompt, maxTokens, {
    json,
    googleSearch: opts?.googleSearch,
    thinkingBudget: opts?.thinkingBudget ?? 0,
    feature: 'fact_text',
    maxAttemptsPrimary: 2,
  })
}

/* קריאת בדיקת עובדות ותקניות עברית על Gemini Pro (ברירת מחדל gemini-2.5-pro) עם תקרת חשיבה מבוקרת (1024) */
export async function callGeminiFactCheck(
  prompt: string,
  maxTokens = 16000,
  json = true,
  thinkingBudget = 1024,
): Promise<string> {
  return geminiCall(FACTCHECK_MODEL, undefined, prompt, maxTokens, {
    json,
    thinkingBudget,
    feature: 'fact_text',
    maxAttemptsPrimary: 2,
  })
}

/* קריאה מולטימודלית ל-Gemini (PDF / צילום דף ספר לימוד) — חילוץ תוכן לימודי בעברית באמצעות 2.5-flash */
export async function callGeminiMultimodal(
  prompt: string,
  file: { mimeType: string; dataBase64: string },
  maxTokens = 4000,
  json = true,
): Promise<string> {
  const key = process.env.GEMINI_API_KEY?.trim()
  if (!key) throw new Error('GEMINI_API_KEY חסר ב-env')
  const model = FACTS_MODEL
  const t0 = Date.now()
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(90_000),
    body: JSON.stringify({
      contents: [{
        role: 'user',
        parts: [
          { inlineData: { mimeType: file.mimeType, data: file.dataBase64 } },
          { text: prompt },
        ],
      }],
      generationConfig: {
        maxOutputTokens: maxTokens,
        ...(json ? { responseMimeType: 'application/json' } : {}),
        thinkingConfig: { thinkingBudget: 0 },
      },
    }),
  })
  if (!res.ok) {
    const errBody = (await res.text().catch(() => '')).slice(0, 180)
    throw new Error(`Gemini multimodal ${res.status}: ${errBody}`)
  }
  const data = (await res.json()) as GeminiResponsePayload
  const text = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('').trim()
  const um = data.usageMetadata
  logAiUsage({
    provider: 'gemini',
    model,
    feature: 'enhance_content',
    inputTokens: um?.promptTokenCount ?? 0,
    outputTokens: (um?.candidatesTokenCount ?? 0) + (um?.thoughtsTokenCount ?? 0),
    cachedTokens: um?.cachedContentTokenCount ?? 0,
    latencyMs: Date.now() - t0,
  })
  if (!text) throw new Error('תגובה ריקה מחילוץ הקובץ')
  return text
}
