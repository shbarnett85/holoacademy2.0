/* /api/billing — המנוי האישי של מורה (הכללים: src/shared/lib/billing.ts; הלוגיקה: lib/billing/subscriptions.ts).
     GET  /me        מצב המנוי: ניסיון / מנוי / הסתיים, האם אפשר ליצור שיעורים, המחירים, והאם אפשר לשלם באתר.
                     כשיש מנוי פעיל: גם מה יקרה בביטול עכשיו (ההחזר במנוי שנתי, או עד מתי המנוי החודשי נשאר).
     POST /checkout  { plan } — מעבר למנוי. בלי ספק סליקה מחובר: 503 "התשלום באתר עוד לא נפתח".
     POST /cancel    ביטול המנוי, לפי כללי ההחזר.
   ספק הסליקה עוד לא נבחר. עד שיחובר, התשלום והביטול עובדים רק עם ספק הפיתוח (BILLING_PROVIDER=mock, אף פעם לא בפרודקשן),
   שמדמה תשלום מוצלח בלי לגבות כלום. כשייבחר ספק: כאן נוצר דף התשלום שלו, ונוסף נתיב שמקבל ממנו את אישור התשלום. */
import { Router } from 'express'
import { BILLING, BILLING_TEXT, type BillingPlan } from '../../../src/shared/lib/billing.js'
import { activate, billingEnforced, billingStatus, cancel, cancelPreview, hasSubscriptions, isBillingExempt, loadSubscription, paymentProvider } from '../lib/billing/subscriptions.js'
import { AppError } from '../middleware/errors.js'
import { rateLimitByUser } from '../middleware/rateLimit.js'
import { requireStaff } from '../middleware/staffAuth.js'

export const billingRouter = Router()
billingRouter.use(requireStaff)
billingRouter.use(rateLimitByUser('billing', 60))

const isPlan = (v: unknown): v is BillingPlan => v === 'monthly' || v === 'yearly'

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
    /* ספק הפיתוח: תשלום מוצלח מיד, בלי לגבות */
    await activate(userId, plan, { now: Date.now(), provider, amount: plan === 'yearly' ? BILLING.yearly : BILLING.monthly })
    res.json({ data: await billingStatus(req) })
  } catch (e) { next(e) }
})

billingRouter.post('/cancel', async (req, res, next) => {
  try {
    const userId = await requireBillable(req)
    /* בלי ספק סליקה אי אפשר לבצע את ההחזר ולעצור את החיוב החוזר, ולכן לא מבטלים רק אצלנו */
    if (!paymentProvider()) throw new AppError(503, BILLING_TEXT.errNoPayments)
    const done = await cancel(userId, Date.now())
    res.json({ data: { ...(await billingStatus(req)), canceled: done } })
  } catch (e) { next(e) }
})
