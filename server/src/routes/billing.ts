/* /api/billing — המנוי האישי של מורה (הכללים: src/shared/lib/billing.ts; הלוגיקה: lib/billing/subscriptions.ts).
     POST /webhook/sumit  (ציבורי, ללא auth) — IPN מסאמיט לאחר תשלום מוצלח; מאומת ב-HMAC + שרת-לשרת מול סאמיט.
     GET  /me             מצב המנוי: ניסיון / מנוי / הסתיים, האם אפשר ליצור שיעורים, המחירים, והאם אפשר לשלם באתר.
                          כשיש מנוי פעיל: גם מה יקרה בביטול עכשיו (ההחזר במנוי שנתי, או עד מתי המנוי החודשי נשאר).
     POST /checkout       { plan } — מעבר למנוי: בסאמיט מחזיר redirectUrl לדף התשלום; ב-mock מפעיל מיד.
     POST /verify-sumit   { token, paymentId, customerId? } — אימות חזרה מדף התשלום של סאמיט והפעלת המנוי מידית.
     POST /cancel         ביטול המנוי, כולל עצירת הוראת הקבע בסאמיט לפי כללי ההחזר. */
import express, { Router, type Request } from 'express'
import { BILLING, BILLING_TEXT, type BillingPlan } from '../../../src/shared/lib/billing.js'
import {
  activate,
  activateSumitPaymentIdempotent,
  billingEnforced,
  billingStatus,
  cancel,
  cancelPreview,
  hasSubscriptions,
  isBillingExempt,
  loadSubscription,
  paymentProvider,
} from '../lib/billing/subscriptions.js'
import {
  beginSumitCheckout,
  cancelSumitRecurring,
  extractSumitCallbackIds,
  getSumitPayment,
  isSumitConfigured,
  parseSumitRef,
  verifySumitCheckoutToken,
} from '../lib/billing/sumit.js'
import { supabaseAdmin } from '../lib/supabase.js'
import { error as logError } from '../lib/log.js'
import { AppError } from '../middleware/errors.js'
import { rateLimitByIp, rateLimitByUser } from '../middleware/rateLimit.js'
import { requireStaff } from '../middleware/staffAuth.js'

export const billingRouter = Router()

const isPlan = (v: unknown): v is BillingPlan => v === 'monthly' || v === 'yearly'

function resolvePublicBaseUrl(req: Request): string {
  const configured = process.env.SUMIT_PUBLIC_BASE_URL?.trim() || process.env.CLIENT_URL?.trim()
  if (configured) return configured.replace(/\/+$/, '')
  const proto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim() || req.protocol || 'https'
  const host = req.get('host') || 'holoacademy.ai'
  return `${proto}://${host}`
}

/* אימות תשלום משותף ל-IPN ולחזרת דפדפן (RedirectURL): בודק שרת-לשרת מול סאמיט, מצליב משתמש+תוכנית+סכום מלא ומפעיל אידמפוטנטית */
async function verifyAndActivateSumit(params: {
  userId: string
  plan: BillingPlan
  paymentId: string
  fallbackCustomerId?: string | null
  fallbackDocNumber?: string | null
}): Promise<{ activated: boolean; paymentId: string }> {
  const expected = params.plan === 'yearly' ? BILLING.yearly : BILLING.monthly
  const verified = await getSumitPayment(params.paymentId)
  if (!verified.valid) throw new AppError(400, 'התשלום טרם אושר בסאמיט')
  /* חובה סכום מלא — חוסם גם סכום 0 או חסר */
  if (!Number.isFinite(verified.amount) || verified.amount < expected - 1) {
    throw new AppError(400, 'סכום התשלום אינו תואם את מחיר התוכנית')
  }
  /* הצלבת בעלות התשלום מול המשתמש והתוכנית (מונע שיוך תשלום של חשבון אחר) */
  const expectedExt = `holo:${params.userId}:${params.plan}`
  if (verified.externalIdentifier && verified.externalIdentifier !== expectedExt) {
    throw new AppError(403, 'התשלום אינו שייך לחשבון או לתוכנית המבוקשים')
  }
  if (verified.customerExternalIdentifier && verified.customerExternalIdentifier !== params.userId) {
    throw new AppError(403, 'מזהה הלקוח בתשלום אינו תואם לחשבון זה')
  }
  const { activated } = await activateSumitPaymentIdempotent(params.userId, params.plan, {
    now: Date.now(),
    amount: verified.amount,
    ref: {
      paymentId: verified.paymentId,
      customerId: verified.customerId ?? params.fallbackCustomerId ?? null,
      recurringItemId: verified.recurringItemId ?? null,
      documentNumber: verified.documentNumber ?? params.fallbackDocNumber ?? null,
    },
  })
  return { activated, paymentId: verified.paymentId }
}

/* ── POST /api/billing/webhook/sumit — IPN ציבורי מסאמיט (לפני requireStaff) ── */
billingRouter.post(
  '/webhook/sumit',
  rateLimitByIp('billing-sumit-ipn', 120),
  express.urlencoded({ extended: true }),
  async (req, res) => {
    try {
      if (!isSumitConfigured() || !(await hasSubscriptions())) {
        res.status(200).json({ ok: false, reason: 'not_configured' })
        return
      }
      const rawToken = typeof req.query.token === 'string' ? req.query.token : ''
      const tok = verifySumitCheckoutToken(rawToken)
      if (!tok) {
        res.status(400).json({ ok: false, reason: 'invalid_token' })
        return
      }
      const ids = extractSumitCallbackIds(
        req.query as Record<string, unknown>,
        (req.body ?? {}) as Record<string, unknown>,
      )
      if (!ids.paymentId) {
        res.status(400).json({ ok: false, reason: 'missing_payment_id' })
        return
      }
      const out = await verifyAndActivateSumit({
        userId: tok.u,
        plan: tok.p,
        paymentId: ids.paymentId,
        fallbackCustomerId: ids.customerId,
        fallbackDocNumber: ids.documentNumber,
      })
      res.status(200).json({ ok: true, ...out })
    } catch (err) {
      logError('[billing:sumit-ipn] error:', err instanceof Error ? err.message : err)
      if (err instanceof AppError && err.status >= 400 && err.status < 500) {
        res.status(err.status).json({ ok: false, error: err.message })
        return
      }
      /* שגיאת שרת/DB/סאמיט זמנית → 500 כדי שסאמיט ינסה שוב את ה-IPN */
      res.status(500).json({ ok: false })
    }
  },
)

/* ── מכאן והלאה: כל הנתיבים דורשים התחברות צוות ── */
billingRouter.use(requireStaff)
billingRouter.use(rateLimitByUser('billing', 60))

/* החיוב פעיל והחשבון חייב במנוי; אחרת אין מה לשלם או לבטל */
async function requireBillable(req: Parameters<typeof billingStatus>[0]): Promise<string> {
  if (!billingEnforced() || !(await hasSubscriptions()) || (await isBillingExempt(req))) throw new AppError(409, BILLING_TEXT.errNoPayments)
  return req.staff!.userId
}

billingRouter.get('/me', async (req, res, next) => {
  try {
    const now = Date.now()
    const status = await billingStatus(req, now)
    const row = status.enforced && status.status ? await loadSubscription(req.staff!.userId, now) : null
    res.set('Cache-Control', 'private, no-store')
    res.json({ data: { ...status, cancel: row ? cancelPreview(row, now) : null } })
  } catch (e) { next(e) }
})

billingRouter.post('/checkout', async (req, res, next) => {
  try {
    const plan = (req.body as { plan?: unknown } | undefined)?.plan
    if (!isPlan(plan)) throw new AppError(400, BILLING_TEXT.errBadPlan)
    const userId = await requireBillable(req)
    const provider = paymentProvider()
    if (!provider) throw new AppError(503, BILLING_TEXT.errNoPayments)

    if (provider === 'sumit') {
      let customerEmail: string | null = null
      try {
        if (req.staff?.authId) {
          const { data: au } = await supabaseAdmin.auth.admin.getUserById(req.staff.authId)
          customerEmail = au?.user?.email ?? null
        }
      } catch { /* אפשר גם בלי מייל — סאמיט יבקש מהלקוח בדף התשלום */ }
      const { redirectUrl } = await beginSumitCheckout({
        userId,
        plan,
        customerName: req.staff?.name || 'מורה ב-HoloAcademy',
        customerEmail,
        publicBaseUrl: resolvePublicBaseUrl(req),
      })
      res.json({ data: { redirectUrl, provider: 'sumit' } })
      return
    }

    /* ספק הפיתוח (mock): תשלום מוצלח מיד, בלי לגבות */
    await activate(userId, plan, { now: Date.now(), provider, amount: plan === 'yearly' ? BILLING.yearly : BILLING.monthly })
    res.json({ data: await billingStatus(req) })
  } catch (e) { next(e) }
})

/* POST /api/billing/verify-sumit — מאמת חזרה מדף התשלום של סאמיט ומפעיל מידית את המנוי */
billingRouter.post('/verify-sumit', async (req, res, next) => {
  try {
    const userId = await requireBillable(req)
    if (paymentProvider() !== 'sumit') throw new AppError(503, BILLING_TEXT.errNoPayments)
    const body = (req.body ?? {}) as { token?: unknown; paymentId?: unknown; customerId?: unknown; documentNumber?: unknown }
    const rawToken = typeof body.token === 'string' ? body.token : ''
    const tok = verifySumitCheckoutToken(rawToken)
    if (!tok || tok.u !== userId) throw new AppError(400, 'אסימון אימות התשלום אינו תקף')

    const paymentId = typeof body.paymentId === 'string' && body.paymentId.trim() ? body.paymentId.trim() : null
    if (paymentId) {
      await verifyAndActivateSumit({
        userId,
        plan: tok.p,
        paymentId,
        fallbackCustomerId: typeof body.customerId === 'string' ? body.customerId : null,
        fallbackDocNumber: typeof body.documentNumber === 'string' ? body.documentNumber : null,
      })
    }

    const now = Date.now()
    const status = await billingStatus(req, now)
    const row = status.enforced && status.status ? await loadSubscription(userId, now) : null
    res.set('Cache-Control', 'private, no-store')
    res.json({ data: { ...status, cancel: row ? cancelPreview(row, now) : null } })
  } catch (e) { next(e) }
})

billingRouter.post('/cancel', async (req, res, next) => {
  try {
    const userId = await requireBillable(req)
    const provider = paymentProvider()
    /* בלי ספק סליקה אי אפשר לבצע את ההחזר ולעצור את החיוב החוזר, ולכן לא מבטלים רק אצלנו */
    if (!provider) throw new AppError(503, BILLING_TEXT.errNoPayments)
    const now = Date.now()
    const row = await loadSubscription(userId, now)
    if (row.provider === 'sumit') {
      const ref = parseSumitRef(row.provider_ref)
      if (row.plan === 'monthly' || ref?.recurringItemId) {
        await cancelSumitRecurring(ref)
      }
    }
    const done = await cancel(userId, now)
    res.json({ data: { ...(await billingStatus(req)), canceled: done } })
  } catch (e) { next(e) }
})
