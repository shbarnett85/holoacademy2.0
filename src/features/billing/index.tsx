/* "המנוי שלי" (/billing): המסך שעונה למורה על שאלה אחת: מה מצב המנוי שלי.
   קודם משפט אחד במילים (ניסיון וכמה ימים נשארו / מנוי ועד מתי / הסתיים ומה נשאר פתוח), ומתחתיו שני המנויים עם כפתור
   לכל אחד, ולמי שיש מנוי פעיל: ביטול, עם ההסבר על ההחזר לפני האישור.
   הכללים, המחירים והטקסט: src/shared/lib/billing.ts. הנתונים: GET /api/billing/me.
   אין עדיין ספק סליקה באתר: עד שיחובר, כפתורי המנויים כבויים, ומוצג הסבר במילים. */
import { useCallback, useEffect, useState } from 'react'
import { apiFetch } from '../../shared/lib/api'
import { BILLING, BILLING_TEXT, type AccessState, type BillingPlan, type SubscriptionStatus, type YearlyRefund } from '../../shared/lib/billing'
import { trackMetaEvent } from '../../shared/lib/metaPixel'
import { BTN, EmptyState, FONT, MIN_TARGET, RADIUS, ScreenShell, Sentence, T } from '../teacherUi'

type CancelPreview = { plan: 'yearly'; refund: YearlyRefund } | { plan: 'monthly'; until: string }
interface Me {
  enforced: boolean; paymentsReady: boolean; status: SubscriptionStatus | null
  state: AccessState; canCreate: boolean; plan: BillingPlan | null; until: string | null; daysLeft: number | null
  cancel: CancelPreview | null
}
const PLANS: BillingPlan[] = ['yearly', 'monthly']
/* תאריך עם שנה (מנוי שנתי מסתיים בשנה הבאה), לפי שעון ישראל */
const dateFmt = new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jerusalem' })
const formatDate = (iso: string): string => dateFmt.format(new Date(iso))
const button = { minHeight: MIN_TARGET, padding: '0 20px', borderRadius: RADIUS.md, cursor: 'pointer', fontFamily: FONT, fontSize: 16, fontWeight: 800 } as const

export default function Billing() {
  const [me, setMe] = useState<Me | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)

  /* בקשה אחת לשרת: התשובה, או הודעת שגיאה במילים */
  const request = useCallback(async <T = Me>(path: string, body?: unknown): Promise<{ data: T | null; error: string | null }> => {
    try {
      const res = await apiFetch(`/api/billing${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined)
      const json = (await res.json().catch(() => null)) as { data?: T; error?: string } | null
      return res.ok && json?.data ? { data: json.data, error: null } : { data: null, error: json?.error || BILLING_TEXT.errUnavailable }
    } catch { return { data: null, error: BILLING_TEXT.errUnavailable } }
  }, [])

  useEffect(() => {
    let alive = true
    const params = new URLSearchParams(window.location.search)
    const sumitStatus = params.get('sumit_status')
    const token = params.get('token')
    const paymentId = params.get('og-paymentid') || params.get('PaymentID')
    const customerId = params.get('og-customerid') || params.get('CustomerID')
    const documentNumber = params.get('og-documentnumber') || params.get('DocumentNumber')

    const cleanUrl = () => {
      if (sumitStatus || token || paymentId) {
        window.history.replaceState({}, '', window.location.pathname)
      }
    }

    if (sumitStatus === 'success' && token) {
      setBusy(true)
      void request<Me>('/verify-sumit', { token, paymentId, customerId, documentNumber }).then((r) => {
        if (!alive) return
        cleanUrl()
        if (r.data) {
          setMe(r.data)
          setNotice('התשלום אושר! המנוי שלך פעיל כעת וקבלה נשלחה למייל.')
          const plan = r.data.plan === 'yearly' ? 'yearly' : 'monthly'
          const value = plan === 'yearly' ? BILLING.yearly : BILLING.monthly
          trackMetaEvent('Subscribe', { value, currency: 'ILS', predicted_ltv: BILLING.yearly, content_name: plan })
          trackMetaEvent('Purchase', { value, currency: 'ILS', content_name: plan })
        } else {
          setError(r.error)
          void request<Me>('/me').then((m) => { if (alive && m.data) setMe(m.data) })
        }
        setBusy(false)
      })
      return () => { alive = false }
    }

    if (sumitStatus === 'cancel') {
      cleanUrl()
      setNotice('התשלום בוטל — לא בוצע חיוב.')
    }

    void request<Me>('/me').then((r) => { if (alive) { setMe(r.data); setError(r.error) } })
    return () => { alive = false }
  }, [request])

  /* מעבר למנוי (הפניה לסאמיט או הפעלה מידית ב-mock) או ביטול, ואחריהם המצב המעודכן */
  const call = async (path: string, body: unknown): Promise<void> => {
    setBusy(true)
    setError(null)
    setNotice(null)
    if (path === '/checkout' && body && typeof body === 'object' && 'plan' in body) {
      const plan = (body as { plan?: BillingPlan }).plan === 'yearly' ? 'yearly' : 'monthly'
      const value = plan === 'yearly' ? BILLING.yearly : BILLING.monthly
      trackMetaEvent('InitiateCheckout', { value, currency: 'ILS', content_name: plan })
    }
    const done = await request<Me & { redirectUrl?: string }>(path, body)
    if (done.error) {
      setError(done.error)
      setBusy(false)
      return
    }
    if (done.data?.redirectUrl) {
      window.location.assign(done.data.redirectUrl)
      return
    }
    setConfirming(false)
    const r = await request<Me>('/me')
    if (r.data) setMe(r.data)
    else setError(r.error)
    setBusy(false)
  }

  const date = me?.until ? formatDate(me.until) : null
  const canceledMonthly = me?.status === 'canceled' && me.state === 'active' && date
  return (
    <ScreenShell active="create" title={BILLING_TEXT.pageQuestion}>
      {!me && !error && <p role="status" style={{ margin: 0, fontFamily: FONT, fontSize: 17, color: T.textSoft }}>…</p>}
      {notice && <p role="status" data-billing-notice style={{ margin: 0, padding: '10px 16px', borderRadius: RADIUS.md, border: T.line, background: T.aiFill, color: T.text, fontFamily: FONT, fontSize: 16, fontWeight: 700 }}>{notice}</p>}
      {error && <p role="alert" data-billing-error style={{ margin: 0, padding: '10px 16px', borderRadius: RADIUS.md, border: T.line, background: T.findingFill, color: T.findingText, fontFamily: FONT, fontSize: 16, fontWeight: 700 }}>{error}</p>}
      {me && (
        <div data-billing={me.state} style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 820 }}>
          <Sentence>{canceledMonthly ? BILLING_TEXT.canceledMonthly(date) : BILLING_TEXT.sentence(me, date)}</Sentence>
          {me.state === 'ended' && <p style={{ margin: 0, fontFamily: FONT, fontSize: 16, lineHeight: 1.6, color: T.text }}>{BILLING_TEXT.endedWhatStays}</p>}

          {me.state === 'free' ? (
            <EmptyState title={BILLING_TEXT.sentence(me, null)} whatNext={BILLING_TEXT.trialLine} />
          ) : (
            <>
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: 14 }}>
                {PLANS.map((p) => {
                  const current = me.state === 'active' && me.plan === p
                  return (
                    <li key={p} data-billing-plan={p} style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '14px 18px 16px', borderRadius: RADIUS.lg, border: T.line, boxShadow: T.shadow, background: T.surface, fontFamily: FONT }}>
                      <h2 style={{ margin: 0, fontSize: 19, fontWeight: 800, color: T.text }}>{BILLING_TEXT.planName(p)}</h2>
                      <p style={{ margin: 0, fontSize: 26, fontWeight: 900, color: T.text }}>{BILLING_TEXT.planPrice(p)}</p>
                      <p style={{ margin: 0, fontSize: 16, color: T.textSoft }}>{BILLING_TEXT.planNote(p)}{p === 'yearly' ? ` · ${BILLING_TEXT.yearlySaving}` : ''}</p>
                      <button type="button" data-tu-press data-billing-choose={p} className={BTN} disabled={busy || current || !me.paymentsReady} onClick={() => { void call('/checkout', { plan: p }) }}
                        style={{ ...button, marginTop: 6, alignSelf: 'flex-start', cursor: busy || current || !me.paymentsReady ? 'not-allowed' : 'pointer' }}>
                        {current ? `✓ ${BILLING_TEXT.planName(p)}` : BILLING_TEXT.choose(p)}
                      </button>
                    </li>
                  )
                })}
              </ul>
              {!me.paymentsReady && <p data-billing-soon style={{ margin: 0, fontFamily: FONT, fontSize: 16, lineHeight: 1.6, color: T.textSoft }}>{BILLING_TEXT.paymentsSoon}</p>}

              {me.cancel && (
                <section style={{ display: 'flex', flexDirection: 'column', gap: 8, fontFamily: FONT }}>
                  {!confirming ? (
                    <button type="button" data-tu-press data-billing-cancel className={BTN} disabled={busy} onClick={() => setConfirming(true)} style={{ ...button, alignSelf: 'flex-start' }}>{BILLING_TEXT.cancel}</button>
                  ) : (
                    <div data-billing-cancel-confirm style={{ padding: '12px 16px', borderRadius: RADIUS.md, border: T.line, background: T.findingFill, display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <p style={{ margin: 0, fontSize: 16, lineHeight: 1.6, color: T.findingText, fontWeight: 700 }}>
                        {me.cancel.plan === 'yearly' ? BILLING_TEXT.refundYearly(me.cancel.refund) : BILLING_TEXT.refundMonthly(formatDate(me.cancel.until))}
                      </p>
                      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                        <button type="button" data-tu-press data-billing-cancel-yes className={BTN} disabled={busy} onClick={() => { void call('/cancel', {}) }} style={button}>{BILLING_TEXT.cancelConfirm}</button>
                        <button type="button" data-tu-press className={BTN} disabled={busy} onClick={() => setConfirming(false)} style={button}>{BILLING_TEXT.back}</button>
                      </div>
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      )}
    </ScreenShell>
  )
}
