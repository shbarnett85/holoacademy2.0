/* מנוי אישי למורה, צד השרת: מי חייב במנוי, מה המצב שלו, והחסימה של יצירת שיעורים חדשים כשהניסיון נגמר.
   הכללים והחישובים: src/shared/lib/billing.ts. הטבלאות: migrations/billing_subscriptions.sql.

   מתי החיוב פעיל: רק כש-BILLING_ENFORCE=1 **וגם** הטבלאות קיימות. בכל מצב אחר אף חשבון לא נחסם ולא נוצרת אף שורה.
   כך הקוד יכול לעלות לפני שיש ספק סליקה: בלי דרך לשלם אסור לחסום אף אחד.

   מי לא חייב במנוי גם כשהחיוב פעיל: מורה אורח (חשבון ההדגמה המשותף), מנהל-על, וארגון הדגמה (demo_data_enabled).
   בשלב הראשון כל מורה אחר הוא "מורה פרטי" וחייב במנוי; בתי ספר אינם לקוחות עד שיתקבלו האישורים.

   הניסיון מתחיל בפעם הראשונה שהמורה נבדק כשהחיוב פעיל (נוצרת שורה במצב trial). מורה שנרשם לפני שהחיוב הופעל מקבל
   אפוא ניסיון מלא מהיום שבו הופעל. */
import type { Request } from 'express'
import { accessOf, BILLING, BILLING_TEXT, periodEndOf, trialEnd, yearlyRefund, type BillingAccess, type BillingPlan, type Subscription, type SubscriptionStatus, type YearlyRefund } from '../../../../src/shared/lib/billing.js'
import { AppError } from '../../middleware/errors.js'
import { isSchemaMissingError } from '../schemaErrors.js'
import { supabaseAdmin } from '../supabase.js'
import { notifyCost } from '../genGuard.js'
import { info as logInfo, warn as logWarn } from '../log.js'
import {
  cancelSumitRecurring,
  encodeSumitRef,
  isSumitConfigured,
  listSumitRecurringForCustomer,
  parseSumitRef,
  type SumitProviderRef,
} from './sumit.js'

interface Row { user_id: string; status: SubscriptionStatus; plan: BillingPlan | null; trial_ends_at: string; period_start: string | null; period_end: string | null; provider?: string | null; provider_ref?: string | null }
const toSub = (r: Row): Subscription => ({ status: r.status, plan: r.plan, trialEndsAt: r.trial_ends_at, periodStart: r.period_start, periodEnd: r.period_end })
const COLS = 'user_id, status, plan, trial_ends_at, period_start, period_end, provider, provider_ref'

export const billingEnforced = (): boolean => process.env.BILLING_ENFORCE === '1'

/* האם הטבלאות קיימות. תשובה חיובית נשמרת; שלילית לא, כך שאחרי הרצת המיגרציה השרת מתעדכן בלי הפעלה מחדש */
let tablesReady = false
export async function hasSubscriptions(): Promise<boolean> {
  if (tablesReady) return true
  const { error } = await supabaseAdmin.from('subscriptions').select('user_id').limit(1)
  if (!error) { tablesReady = true; return true }
  if (isSchemaMissingError(error)) return false
  throw new AppError(503, BILLING_TEXT.errUnavailable)
}

/* ארגון הדגמה (נתונים פיקטיביים) אינו חייב במנוי. נשמר 10 דקות */
const demoOrg = new Map<string, { demo: boolean; at: number }>()
async function isDemoOrg(schoolId: string | null): Promise<boolean> {
  if (!schoolId) return false
  const hit = demoOrg.get(schoolId)
  if (hit && Date.now() - hit.at < 600_000) return hit.demo
  const { data } = await supabaseAdmin.from('schools').select('demo_data_enabled').eq('id', schoolId).maybeSingle()
  const demo = (data as { demo_data_enabled?: boolean } | null)?.demo_data_enabled === true
  demoOrg.set(schoolId, { demo, at: Date.now() })
  return demo
}

export async function isBillingExempt(req: Request): Promise<boolean> {
  const s = req.staff
  if (!s) return true /* מי שאינו צוות (מבקר) אינו לקוח */
  /* כרגע מנוי אישי זמין למורים בלבד (role='teacher'); מנהלים, מנהל-על ומורה אורח אינם רוכשים מנוי אישי */
  if (s.isGuest || s.role !== 'teacher') return true
  return isDemoOrg(s.schoolId)
}

async function logEvent(userId: string, type: 'trial_started' | 'paid' | 'canceled' | 'refund', extra: { plan?: BillingPlan | null; amount?: number; provider?: string | null; providerRef?: string | null } = {}): Promise<void> {
  try {
    await supabaseAdmin.from('billing_events').insert({ user_id: userId, type, plan: extra.plan ?? null, amount: extra.amount ?? null, provider: extra.provider ?? null, provider_ref: extra.providerRef ?? null })
  } catch { /* היומן לא מפיל את הפעולה */ }
}

/* המנוי של המורה. בפעם הראשונה נוצרת שורה והניסיון מתחיל */
export async function loadSubscription(userId: string, now: number): Promise<Row> {
  const { data, error } = await supabaseAdmin.from('subscriptions').select(COLS).eq('user_id', userId).maybeSingle()
  if (error) throw new AppError(503, BILLING_TEXT.errUnavailable)
  if (data) return data as unknown as Row
  const fresh = { user_id: userId, status: 'trial' as const, plan: null, trial_ends_at: trialEnd(now), period_start: null, period_end: null }
  /* שתי בקשות ראשונות במקביל: השנייה נכשלת על המפתח (23505) ולא דורסת את הראשונה; ממשיכים לקרוא את השורה שנוצרה */
  const { error: insErr } = await supabaseAdmin.from('subscriptions').insert(fresh)
  if (insErr && (insErr as { code?: string }).code !== '23505') throw new AppError(503, BILLING_TEXT.errUnavailable)
  const again = await supabaseAdmin.from('subscriptions').select(COLS).eq('user_id', userId).maybeSingle()
  if (again.error || !again.data) throw new AppError(503, BILLING_TEXT.errUnavailable)
  void logEvent(userId, 'trial_started')
  return again.data as unknown as Row
}

export interface BillingStatus extends BillingAccess {
  /* החיוב פעיל באתר (BILLING_ENFORCE והטבלאות) */
  enforced: boolean
  /* אפשר לשלם באתר: יש ספק סליקה מחובר */
  paymentsReady: boolean
  status: SubscriptionStatus | null
  prices: { monthly: number; yearlyPerMonth: number; yearly: number; trialDays: number }
}
const PRICES = { monthly: BILLING.monthly, yearlyPerMonth: BILLING.yearlyPerMonth, yearly: BILLING.yearly, trialDays: BILLING.trialDays }

/* ספק הסליקה: sumit כש-SUMIT_COMPANY_ID ו-SUMIT_API_KEY מוגדרים; mock לפיתוח בלבד (לעולם לא בפרודקשן) */
export type ActivePaymentProvider = 'sumit' | 'mock' | null
export const paymentProvider = (): ActivePaymentProvider => {
  if (process.env.BILLING_PROVIDER === 'mock' && process.env.NODE_ENV !== 'production') return 'mock'
  if (isSumitConfigured()) return 'sumit'
  return null
}

/* סנכרון חידוש הוראת קבע חודשית מול סאמיט (כי ה-IPN של סאמיט יורה רק בתשלום הראשון).
   נקרא רק כשמנוי חודשי של סאמיט עבר את period_end, עם throttle של 5 דקות למשתמש. */
const renewalCheckAt = new Map<string, number>()
export async function syncSumitRenewalIfNeeded(userId: string, row: Row, now = Date.now()): Promise<Row> {
  if (row.provider !== 'sumit' || row.status !== 'active' || row.plan !== 'monthly') return row
  if (!isSumitConfigured() || process.env.VITEST) return row
  const endMs = row.period_end ? Date.parse(row.period_end) : NaN
  if (!Number.isFinite(endMs) || endMs > now) return row
  const last = renewalCheckAt.get(userId) ?? 0
  if (now - last < 5 * 60_000) return row
  renewalCheckAt.set(userId, now)

  try {
    const ref = parseSumitRef(row.provider_ref)
    if (!ref?.customerId) return row
    const items = await listSumitRecurringForCustomer(ref.customerId)
    const active = items.find((it) => {
      if (/cancel/i.test(it.status)) return false
      if (!it.nextBillingDate) return false
      return Date.parse(it.nextBillingDate) > now
    })
    if (!active) return row
    const nextEnd = active.nextBillingDate && Date.parse(active.nextBillingDate) > now
      ? new Date(Date.parse(active.nextBillingDate)).toISOString()
      : periodEndOf('monthly', endMs)
    const { error } = await supabaseAdmin
      .from('subscriptions')
      .update({ period_end: nextEnd, updated_at: new Date(now).toISOString() })
      .eq('user_id', userId)
    if (error) return row
    void logEvent(userId, 'paid', { plan: 'monthly', amount: BILLING.monthly, provider: 'sumit', providerRef: `renew:${active.id}:${nextEnd.slice(0, 10)}` })
    return { ...row, period_end: nextEnd }
  } catch {
    return row
  }
}

export async function billingStatus(req: Request, now = Date.now()): Promise<BillingStatus> {
  const free: BillingStatus = { ...accessOf(null, now), enforced: false, paymentsReady: paymentProvider() !== null, status: null, prices: PRICES }
  if (!req.staff || !billingEnforced() || !(await hasSubscriptions())) return free
  if (await isBillingExempt(req)) return { ...free, enforced: true }
  const loaded = await loadSubscription(req.staff.userId, now)
  const row = await syncSumitRenewalIfNeeded(req.staff.userId, loaded, now)
  return { ...accessOf(toSub(row), now), enforced: true, paymentsReady: paymentProvider() !== null, status: row.status, prices: PRICES }
}

/* לפני יצירה של שיעור חדש: מי שהניסיון שלו נגמר ואין לו מנוי נעצר כאן (402), עם הסבר ומה נשאר פתוח */
export async function assertCanCreate(req: Request): Promise<void> {
  if (!req.staff || !billingEnforced()) return
  const s = await billingStatus(req)
  if (!s.canCreate) throw new AppError(402, BILLING_TEXT.errNeedsPlan)
}

/* לפני שליחה של שיעור לתלמידים: עותק של שיעור מהספרייה הציבורית נשלח רק בתקופת הניסיון או עם מנוי (לבקשת המשתמש:
   להעתיק מותר תמיד, לשתף עם תלמידים לא). עותק = שיעור שהיוצר המקורי שלו אינו בעל השיעור. שיעור שהמורה יצר בעצמו לא נבדק כאן */
export async function assertCanShareCopy(req: Request, quest: { created_by?: string | null; original_author_id?: string | null }): Promise<void> {
  if (!req.staff || !billingEnforced()) return
  if (!quest.original_author_id || quest.original_author_id === quest.created_by) return
  const s = await billingStatus(req)
  if (!s.canCreate) throw new AppError(402, BILLING_TEXT.errShareCopy)
}

/* תשלום שהתקבל (מספק הסליקה): המנוי פעיל לתקופה חדשה, שמתחילה עכשיו או בסוף התקופה הקודמת אם היא עוד בתוקף */
export async function activate(userId: string, plan: BillingPlan, opts: { now: number; provider: string; providerRef?: string | null; amount: number }): Promise<void> {
  const row = await loadSubscription(userId, opts.now)
  const stillPaid = row.status === 'active' && row.period_end && Date.parse(row.period_end) > opts.now && row.plan === plan
  const start = stillPaid ? Date.parse(row.period_end as string) : opts.now
  const { error } = await supabaseAdmin.from('subscriptions').update({
    status: 'active', plan, period_start: stillPaid ? row.period_start : new Date(start).toISOString(), period_end: periodEndOf(plan, start),
    canceled_at: null, refund_amount: null, provider: opts.provider, provider_ref: opts.providerRef ?? null, updated_at: new Date(opts.now).toISOString(),
  }).eq('user_id', userId)
  if (error) throw new AppError(503, BILLING_TEXT.errUnavailable)
  void logEvent(userId, 'paid', { plan, amount: opts.amount, provider: opts.provider, providerRef: opts.providerRef })
}

/* מה יקרה בביטול עכשיו, בלי לבטל: שנתי — ההחזר היחסי; חודשי — עד מתי המנוי נשאר */
export type CancelPreview = { plan: 'yearly'; refund: YearlyRefund } | { plan: 'monthly'; until: string }
export function cancelPreview(row: Row, now: number): CancelPreview | null {
  if (row.status !== 'active' || !row.plan || !row.period_start || !row.period_end || Date.parse(row.period_end) <= now) return null
  return row.plan === 'yearly' ? { plan: 'yearly', refund: yearlyRefund(Date.parse(row.period_start), now) } : { plan: 'monthly', until: row.period_end }
}

/* ביטול. שנתי: התקופה נסגרת עכשיו וההחזר נרשם (ההחזר עצמו מתבצע אצל ספק הסליקה). חודשי: נשאר עד סוף החודש ששולם, ולא מתחדש */
export async function cancel(userId: string, now: number): Promise<CancelPreview> {
  const row = await loadSubscription(userId, now)
  const preview = cancelPreview(row, now)
  if (!preview) throw new AppError(409, BILLING_TEXT.errNothingToCancel)
  const at = new Date(now).toISOString()
  const patch = preview.plan === 'yearly'
    ? { status: 'canceled', period_end: at, canceled_at: at, refund_amount: preview.refund.refund, updated_at: at }
    : { status: 'canceled', canceled_at: at, updated_at: at }
  const { error } = await supabaseAdmin.from('subscriptions').update(patch).eq('user_id', userId).eq('status', 'active')
  if (error) throw new AppError(503, BILLING_TEXT.errUnavailable)
  void logEvent(userId, 'canceled', { plan: row.plan, provider: row.provider, providerRef: row.provider_ref })
  if (preview.plan === 'yearly' && preview.refund.refund > 0) {
    const parsedRef = parseSumitRef(row.provider_ref)
    const refundMeta = parsedRef
      ? JSON.stringify({ ...parsedRef, refundStatus: 'pending_manual', refundAmount: preview.refund.refund })
      : row.provider_ref
    void logEvent(userId, 'refund', { plan: 'yearly', amount: preview.refund.refund, provider: row.provider, providerRef: refundMeta })
    if (row.provider === 'sumit') {
      const msg = `HoloAcademy: בקשת החזר שנתי לטיפול בסאמיט — userId=${userId}, סכום=₪${preview.refund.refund}, paymentId=${parsedRef?.paymentId ?? 'unknown'}, doc=${parsedRef?.documentNumber ?? 'none'}`
      logInfo(`[billing] ${msg}`)
      notifyCost(msg)
    }
  }
  return preview
}

/* נעילה בזיכרון למניעת race condition בין IPN ל-RedirectURL על אותו paymentId */
const inflightSumitPayments = new Set<string>()

/* הפעלת מנוי אידמפוטנטית מסאמיט:
   1) מונעת race condition מקבילי בין IPN לחזרת דפדפן.
   2) מונעת שימוש חוזר באותו paymentId בחשבון אחר (אידמפוטנטיות חוצת-חשבונות מול billing_events).
   3) בשדרוג מחודשי לשנתי — מבטלת קודם את הוראת הקבע החודשית בסאמיט כדי למנוע גבייה כפולה. */
export async function activateSumitPaymentIdempotent(
  userId: string,
  plan: BillingPlan,
  opts: { now: number; amount: number; ref: SumitProviderRef },
): Promise<{ activated: boolean }> {
  const pid = opts.ref.paymentId
  if (inflightSumitPayments.has(pid)) {
    return { activated: false }
  }
  inflightSumitPayments.add(pid)
  try {
    const row = await loadSubscription(userId, opts.now)
    const existingRef = parseSumitRef(row.provider_ref)
    if (existingRef?.paymentId === pid) {
      return { activated: false }
    }

    /* בדיקת אידמפוטנטיות גלובלית מול יומן התשלומים — מונעת שיוך אותו paymentId למשתמש אחר */
    const { data: priorEvents } = await supabaseAdmin
      .from('billing_events')
      .select('user_id, provider_ref')
      .eq('provider', 'sumit')
      .eq('type', 'paid')
    if (Array.isArray(priorEvents)) {
      const matched = (priorEvents as { user_id?: string; provider_ref?: string | null }[]).find(
        (ev) => parseSumitRef(ev.provider_ref)?.paymentId === pid,
      )
      if (matched) {
        if (matched.user_id && matched.user_id !== userId) {
          throw new AppError(409, 'מזהה תשלום זה כבר שויך לחשבון אחר')
        }
        return { activated: false }
      }
    }

    /* שדרוג ממנוי חודשי פעיל לשנתי: עוצרים את הוראת הקבע הקודמת לפני דריסת provider_ref */
    if (row.provider === 'sumit' && row.status === 'active' && row.plan === 'monthly' && plan === 'yearly' && existingRef) {
      try {
        await cancelSumitRecurring(existingRef)
      } catch (err) {
        logWarn(`[billing] ביטול הוראת קבע חודשית בשדרוג לשנתי נכשל (user=${userId}):`, err instanceof Error ? err.message : err)
        notifyCost(`HoloAcademy: נדרש ביטול ידני של הוראת קבע חודשית אחרי שדרוג לשנתי — userId=${userId}, oldPaymentId=${existingRef.paymentId}`)
      }
    }

    await activate(userId, plan, {
      now: opts.now,
      provider: 'sumit',
      providerRef: encodeSumitRef(opts.ref),
      amount: opts.amount,
    })
    return { activated: true }
  } finally {
    inflightSumitPayments.delete(pid)
  }
}

/* בדיקות בלבד */
export function resetBillingState(): void { tablesReady = false; demoOrg.clear(); renewalCheckAt.clear(); inflightSumitPayments.clear() }
