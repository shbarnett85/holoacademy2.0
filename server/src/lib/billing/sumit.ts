/* ──────────────────────────────────────────────────────────────────────────
   sumit — מתאם סליקה, הוראות קבע וקבלות אוטומטיות מול SUMIT / Upay (https://api.sumit.co.il).
   · דף תשלום מאובטח בהפניה (POST /billing/payments/beginredirect/):
     - מנוי חודשי (₪39): הוראת קבע מתחדשת אוטומטית (Duration_Months=1, Recurrence=0)
     - מנוי שנתי (₪348): תשלום חד-פעמי לשנה (Duration_Months=12) — מאפשר גם Bit/Apple Pay
     - הפקת קבלה/חשבונית אוטומטית למייל של המורה (SendDocumentByEmail: true)
   · אבטחה: כל חזרה מהתשלום (RedirectURL) וכל IPN עוברים אימות כפול:
     1) חתימת HMAC על טוקן ההתחלה (userId + plan + תוקף 24 שעות)
     2) אימות שרת-לשרת מול POST /billing/payments/get/ לוודא ValidPayment=true וסכום מלא.
   · ביטול הוראת קבע: POST /billing/recurring/listforcustomer/ + POST /billing/recurring/cancel/.
   · סנכרון חידושים חודשיים: ה-IPN של סאמיט יורה בתשלום הראשון בלבד, ולכן בודקים חידושים
     מול /billing/recurring/listforcustomer/ כשמנוי חודשי מתקרב/עובר את סוף התקופה.
   ────────────────────────────────────────────────────────────────────────── */
import { createHmac, timingSafeEqual } from 'node:crypto'
import { BILLING, type BillingPlan } from '../../../../src/shared/lib/billing.js'
import { AppError } from '../../middleware/errors.js'

const DEFAULT_BASE_URL = 'https://api.sumit.co.il'
const TOKEN_TTL_MS = 24 * 60 * 60_000

export interface SumitConfig {
  companyId: number
  apiKey: string
  baseUrl: string
}

export function getSumitConfig(): SumitConfig | null {
  const rawId = process.env.SUMIT_COMPANY_ID?.trim()
  const apiKey = process.env.SUMIT_API_KEY?.trim()
  const companyId = rawId ? Number(rawId) : NaN
  if (!Number.isFinite(companyId) || companyId <= 0 || !apiKey) return null
  const baseUrl = (process.env.SUMIT_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, '')
  return { companyId, apiKey, baseUrl }
}

export function isSumitConfigured(): boolean {
  return getSumitConfig() !== null
}

function hmacSecret(): string {
  const s = process.env.SUMIT_WEBHOOK_SECRET?.trim() || process.env.JWT_SECRET?.trim() || process.env.SUMIT_API_KEY?.trim()
  if (!s) throw new Error('חסר סוד חתימה לסאמיט (JWT_SECRET / SUMIT_API_KEY)')
  return s
}

export interface CheckoutTokenPayload {
  u: string
  p: BillingPlan
  exp: number
}

/* חתימת HMAC-SHA256 לטוקן שמזהה את (userId, plan) ב-RedirectURL וב-IPNURL בלי לאפשר זיוף */
export function signSumitCheckoutToken(userId: string, plan: BillingPlan, now = Date.now()): string {
  const payload: CheckoutTokenPayload = { u: userId, p: plan, exp: now + TOKEN_TTL_MS }
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const sig = createHmac('sha256', hmacSecret()).update(data).digest('base64url')
  return `${data}.${sig}`
}

export function verifySumitCheckoutToken(token: string, now = Date.now()): CheckoutTokenPayload | null {
  if (!token || !token.includes('.')) return null
  const [data, sig] = token.split('.')
  if (!data || !sig) return null
  try {
    const expected = createHmac('sha256', hmacSecret()).update(data).digest('base64url')
    const a = Buffer.from(sig)
    const b = Buffer.from(expected)
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as Partial<CheckoutTokenPayload>
    if (typeof parsed.u !== 'string' || !parsed.u) return null
    if (parsed.p !== 'monthly' && parsed.p !== 'yearly') return null
    if (typeof parsed.exp !== 'number' || parsed.exp < now) return null
    return { u: parsed.u, p: parsed.p, exp: parsed.exp }
  } catch {
    return null
  }
}

/* שמירת מזהי סאמיט בתוך subscriptions.provider_ref */
export interface SumitProviderRef {
  paymentId: string
  customerId?: string | null
  recurringItemId?: string | null
  documentNumber?: string | null
}

export function encodeSumitRef(ref: SumitProviderRef): string {
  return JSON.stringify(ref)
}

export function parseSumitRef(raw: string | null | undefined): SumitProviderRef | null {
  if (!raw) return null
  try {
    const o = JSON.parse(raw) as Partial<SumitProviderRef>
    if (o && typeof o === 'object' && typeof o.paymentId === 'string') {
      return {
        paymentId: o.paymentId,
        customerId: typeof o.customerId === 'string' ? o.customerId : o.customerId != null ? String(o.customerId) : null,
        recurringItemId: typeof o.recurringItemId === 'string' ? o.recurringItemId : o.recurringItemId != null ? String(o.recurringItemId) : null,
        documentNumber: typeof o.documentNumber === 'string' ? o.documentNumber : o.documentNumber != null ? String(o.documentNumber) : null,
      }
    }
  } catch { /* מחרוזת ישנה */ }
  return null
}

interface SumitEnvelope<T = Record<string, unknown>> {
  Status?: number
  UserErrorMessage?: string | null
  TechnicalErrorDetails?: string | null
  Data?: T | null
}

async function sumitPost<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const cfg = getSumitConfig()
  if (!cfg) throw new AppError(503, 'סליקת SUMIT אינה מוגדרת בשרת')

  const res = await fetch(`${cfg.baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      Credentials: { CompanyID: cfg.companyId, APIKey: cfg.apiKey },
      ...body,
    }),
  })
  const json = (await res.json().catch(() => null)) as SumitEnvelope<T> | null
  if (!res.ok || !json || json.Status !== 0 || !json.Data) {
    const detail = json?.UserErrorMessage || json?.TechnicalErrorDetails || `HTTP ${res.status}`
    throw new AppError(502, `שגיאה בתקשורת מול סאמיט: ${detail}`)
  }
  return json.Data
}

export interface BeginCheckoutInput {
  userId: string
  plan: BillingPlan
  customerName: string
  customerEmail?: string | null
  publicBaseUrl: string
  now?: number
}

export async function beginSumitCheckout(input: BeginCheckoutInput): Promise<{ redirectUrl: string; amount: number }> {
  const amount = input.plan === 'yearly' ? BILLING.yearly : BILLING.monthly
  const base = input.publicBaseUrl.replace(/\/+$/, '')
  const token = signSumitCheckoutToken(input.userId, input.plan, input.now)
  const itemName = input.plan === 'yearly'
    ? 'HoloAcademy — מנוי שנתי למורה (12 חודשים)'
    : 'HoloAcademy — מנוי חודשי למורה'

  const itemEntry: Record<string, unknown> = {
    Item: {
      Name: itemName,
      Duration_Months: input.plan === 'yearly' ? 12 : 1,
    },
    Quantity: 1,
    UnitPrice: amount,
    Description: input.plan === 'yearly' ? 'גישה מלאה לשנה — תשלום אחד' : 'מנוי חודשי מתחדש — ניתן לביטול בכל עת',
  }
  /* הוראת קבע מתחדשת אוטומטית למנוי החודשי; השנתי הוא תשלום אחד לשנה (מאפשר גם Bit/Apple Pay) */
  if (input.plan === 'monthly' || process.env.SUMIT_YEARLY_RECURRING === '1') {
    itemEntry.Recurrence = 0
  }

  const data = await sumitPost<{ RedirectURL?: string }>('/billing/payments/beginredirect/', {
    Customer: {
      Name: input.customerName || 'מורה ב-HoloAcademy',
      ...(input.customerEmail ? { EmailAddress: input.customerEmail } : {}),
      ExternalIdentifier: input.userId,
      SearchMode: 1,
    },
    Items: [itemEntry],
    VATIncluded: true,
    SendDocumentByEmail: true,
    DocumentLanguage: 'Hebrew',
    RedirectURL: `${base}/billing?sumit_status=success&token=${encodeURIComponent(token)}`,
    CancelRedirectURL: `${base}/billing?sumit_status=cancel`,
    IPNURL: `${base}/api/billing/webhook/sumit?token=${encodeURIComponent(token)}`,
    ExternalIdentifier: `holo:${input.userId}:${input.plan}`,
  })

  if (!data.RedirectURL) throw new AppError(502, 'סאמיט לא החזיר קישור לדף התשלום')
  return { redirectUrl: data.RedirectURL, amount }
}

export interface VerifiedSumitPayment {
  valid: boolean
  paymentId: string
  customerId: string | null
  amount: number
  documentNumber: string | null
  recurringItemId: string | null
  externalIdentifier: string | null
  customerExternalIdentifier: string | null
}

/* אימות תשלום שרת-לשרת מול סאמיט (חוסם זיוף של פרמטרי Redirect/IPN ושיוך תשלום בין חשבונות) */
export async function getSumitPayment(paymentId: string): Promise<VerifiedSumitPayment> {
  const numId = Number(paymentId)
  const data = await sumitPost<{
    Payment?: {
      ID?: number | string
      ValidPayment?: boolean
      Amount?: number
      CustomerID?: number | string
      DocumentNumber?: number | string
      RecurringCustomerItemID?: number | string
      ExternalIdentifier?: string | null
      Customer?: { ExternalIdentifier?: string | null } | null
    }
  }>('/billing/payments/get/', {
    PaymentID: Number.isFinite(numId) ? numId : paymentId,
  })
  const p = data.Payment
  return {
    valid: p?.ValidPayment === true,
    paymentId: p?.ID != null ? String(p.ID) : paymentId,
    customerId: p?.CustomerID != null ? String(p.CustomerID) : null,
    amount: typeof p?.Amount === 'number' ? p.Amount : 0,
    documentNumber: p?.DocumentNumber != null ? String(p.DocumentNumber) : null,
    recurringItemId: p?.RecurringCustomerItemID != null ? String(p.RecurringCustomerItemID) : null,
    externalIdentifier: typeof p?.ExternalIdentifier === 'string' && p.ExternalIdentifier.trim() ? p.ExternalIdentifier.trim() : null,
    customerExternalIdentifier:
      typeof p?.Customer?.ExternalIdentifier === 'string' && p.Customer.ExternalIdentifier.trim()
        ? p.Customer.ExternalIdentifier.trim()
        : null,
  }
}

export interface SumitRecurringItem {
  id: string
  status: string
  nextBillingDate: string | null
  amount: number
}

export async function listSumitRecurringForCustomer(customerId: string): Promise<SumitRecurringItem[]> {
  const numId = Number(customerId)
  const data = await sumitPost<{
    Items?: Array<{
      ID?: number | string
      Status?: string
      Date_NextBilling?: string | null
      NextBillingDate?: string | null
      UnitPrice?: number
    }>
  }>('/billing/recurring/listforcustomer/', {
    Customer: { ID: Number.isFinite(numId) ? numId : customerId },
  })
  return (data.Items ?? [])
    .filter((it) => it?.ID != null)
    .map((it) => ({
      id: String(it.ID),
      status: String(it.Status ?? ''),
      nextBillingDate: it.Date_NextBilling ?? it.NextBillingDate ?? null,
      amount: typeof it.UnitPrice === 'number' ? it.UnitPrice : 0,
    }))
}

/* ביטול הוראת קבע פעילה בסאמיט כדי לעצור חיובים חוזרים עתידיים */
export async function cancelSumitRecurring(ref: SumitProviderRef | null): Promise<number> {
  if (!ref) return 0
  let ids: string[] = ref.recurringItemId ? [ref.recurringItemId] : []
  if (ids.length === 0 && ref.customerId) {
    const items = await listSumitRecurringForCustomer(ref.customerId)
    ids = items.filter((it) => /active|0/i.test(it.status) || !/cancel/i.test(it.status)).map((it) => it.id)
  }
  let canceled = 0
  for (const id of ids) {
    const numId = Number(id)
    await sumitPost('/billing/recurring/cancel/', {
      RecurringCustomerItemID: Number.isFinite(numId) ? numId : id,
    })
    canceled++
  }
  return canceled
}

/* חילוץ paymentId ו-customerId מכל צורת payload של סאמיט (query / form-urlencoded / JSON) */
export function extractSumitCallbackIds(
  query: Record<string, unknown>,
  body: Record<string, unknown>,
): { paymentId: string | null; customerId: string | null; documentNumber: string | null } {
  const pick = (...keys: string[]): string | null => {
    for (const src of [body, query]) {
      for (const k of keys) {
        const v = src?.[k]
        if (typeof v === 'string' && v.trim()) return v.trim()
        if (typeof v === 'number' && Number.isFinite(v)) return String(v)
      }
    }
    return null
  }
  return {
    paymentId: pick('PaymentID', 'og-paymentid', 'paymentId', 'OG-PaymentID'),
    customerId: pick('CustomerID', 'og-customerid', 'customerId', 'OG-CustomerID'),
    documentNumber: pick('DocumentNumber', 'og-documentnumber', 'documentNumber', 'OG-DocumentNumber'),
  }
}
