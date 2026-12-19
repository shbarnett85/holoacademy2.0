import { createHash } from 'node:crypto'
import type { Request } from 'express'
import { supabaseAdmin } from './supabase.js'
import { AppError } from '../middleware/errors.js'
import { error as logError, warn } from './log.js'

/* ── שומרי נקודת-הקצה של היצירה ──────────────────────────────────────────────
   היצירה פתוחה לכולם — ההגנה היא מפני ניצול אוטומטי, לא מפני מורים:
   1) Cloudflare Turnstile במצב בלתי-נראה (מאומת בשרת לפני קריאת ה-AI) —
      פעיל רק כש-TURNSTILE_SECRET מוגדר; בלי מפתח — מדלגים (dev).
   2) הגבלת קצב: עד GEN_RATE_LIMIT יצירות בשעה למקור (מורה רשום לפי החשבון; מבקר ומורה
      אורח לפי כתובת הרשת) — מגבלת מהירות, לא כמות; חריגה מחזירה הודעה ידידותית.
   3) יצירה פעילה אחת בכל רגע לכל זהות (single-flight).
   4) כל פעולה בתשלום נרשמת ל-gen_log (ניטור עלויות). התקרה היומית וההתראה: lib/paidBudget.ts. */

export const GEN_RATE_LIMIT = 20 /* לשעה, למקור אחד */
export const EST_COST_AGOROT = 120 /* עלות משוערת ליצירה (AI + תמונות) */
const FLIGHT_TIMEOUT_MS = 6 * 60_000

/* כתובת הרשת של הלקוח, כפי שהפרוקסי של הפלטפורמה דיווח עליה ('trust proxy' ב-index.ts).
   לא קוראים את הכותרת X-Forwarded-For ישירות: הערך הראשון בה נשלח מהלקוח, ומי שמשנה אותו
   בכל בקשה היה מקבל מפתח חדש לכל מגבלה שנשענת עליו. */
export function clientIp(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? 'unknown'
}
export function ipHash(ip: string): string {
  return createHash('sha256').update(ip).digest('hex').slice(0, 16)
}

/* ── Turnstile — אימות אנושי בלתי-נראה ── */
export async function verifyTurnstile(token: string | undefined, ip: string): Promise<void> {
  const secret = process.env.TURNSTILE_SECRET?.trim()
  if (!secret) return /* לא הוגדר — מדלגים (סביבת פיתוח / עד הפעלת המפתחות) */
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret, response: token ?? '', remoteip: ip }),
      signal: AbortSignal.timeout(5_000),
    })
    const body = (await res.json()) as { success?: boolean; 'error-codes'?: string[] }
    if (!body.success) {
      warn('[genGuard] turnstile נכשל:', (body['error-codes'] ?? []).join(','))
      throw new AppError(403, 'לא הצלחנו לאמת שהבקשה אנושית — רעננו את הדף ונסו שוב')
    }
  } catch (err) {
    if (err instanceof AppError) throw err
    /* תקלת רשת מול Cloudflare — לא חוסמים בני אדם על תקלה של צד-שלישי */
    warn('[genGuard] turnstile לא זמין — ממשיכים:', err instanceof Error ? err.message : String(err))
  }
}

/* ── הגבלת קצב (בזיכרון — שרת יחיד) ── */
const rateMap = new Map<string, number[]>()
export function checkRateLimit(key: string): void {
  const now = Date.now()
  const arr = (rateMap.get(key) ?? []).filter((t) => now - t < 3600_000)
  if (arr.length >= GEN_RATE_LIMIT) {
    rateMap.set(key, arr)
    throw new AppError(429, 'יצרתם הרבה שיעורים ברצף — נסו שוב בעוד כמה דקות ⏳')
  }
  arr.push(now)
  rateMap.set(key, arr)
}

/* ── יצירה אחת פעילה לכל זהות ── */
const inFlight = new Map<string, number>()
export function acquireFlight(key: string): void {
  const started = inFlight.get(key)
  if (started && Date.now() - started < FLIGHT_TIMEOUT_MS) {
    throw new AppError(429, 'יצירה אחת כבר רצה עבורך ברקע — המתינו לסיומה לפני שמתחילים חדשה')
  }
  inFlight.set(key, Date.now())
}
export function releaseFlight(key: string): void {
  inFlight.delete(key)
}

/* ── ניטור עלויות: יומן הפעולות בתשלום ──
   event: 'generate' (שיעור חדש), 'claim' (העברת שיעורים לחשבון), ושאר הפעולות בתשלום
   ('image', 'variant', 'refine', 'enhance', 'shorten', 'objectives'; ראו lib/paidBudget.ts). */
export async function logGeneration(entry: {
  event?: string
  actorType: 'anon' | 'staff' | 'guest'
  actorId: string
  ip?: string
  questId?: string | null
  costAgorot?: number
}): Promise<void> {
  try {
    await supabaseAdmin.from('gen_log').insert({
      event: entry.event ?? 'generate',
      actor_type: entry.actorType,
      actor_id: entry.actorId,
      ip_hash: entry.ip ? ipHash(entry.ip) : null,
      quest_id: entry.questId ?? null,
      est_cost_agorot: entry.costAgorot ?? (entry.event === 'claim' ? 0 : EST_COST_AGOROT),
    })
  } catch (err) {
    logError('[genGuard] רישום gen_log נכשל:', err instanceof Error ? err.message : String(err))
  }
}

/* שליחת התראת עלות: מייל דרך Resend (אם הוגדר) ו/או webhook כללי (Slack, Zapier). בלי ערוץ: שורה בלוג. */
export function notifyCost(msg: string): void {
  const email = process.env.COST_ALERT_EMAIL?.trim()
  const resend = process.env.RESEND_API_KEY?.trim()
  if (email && resend) {
    void fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${resend}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: 'alerts@holoacademy.ai', to: [email], subject: 'התראת עלות יצירה — HoloAcademy', text: msg }),
    }).catch(() => {})
  }
  const hook = process.env.COST_ALERT_WEBHOOK?.trim()
  if (hook) {
    void fetch(hook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: msg }) }).catch(() => {})
  }
  if (!hook && !(email && resend)) warn('[genGuard] התראת עלות, ולא הוגדר ערוץ התראה:', msg)
}
