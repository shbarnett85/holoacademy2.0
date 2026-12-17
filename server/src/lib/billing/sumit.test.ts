import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  beginSumitCheckout,
  cancelSumitRecurring,
  encodeSumitRef,
  extractSumitCallbackIds,
  getSumitPayment,
  isSumitConfigured,
  parseSumitRef,
  signSumitCheckoutToken,
  verifySumitCheckoutToken,
} from './sumit.js'

const realFetch = globalThis.fetch

beforeEach(() => {
  process.env.SUMIT_COMPANY_ID = '123456'
  process.env.SUMIT_API_KEY = 'sumit-secret-key-test'
  process.env.JWT_SECRET = 'jwt-secret-test'
})

afterEach(() => {
  globalThis.fetch = realFetch
  delete process.env.SUMIT_COMPANY_ID
  delete process.env.SUMIT_API_KEY
  delete process.env.JWT_SECRET
  vi.restoreAllMocks()
})

describe('sumit — טוקן חתום, יצירת דף תשלום, אימות וביטול', () => {
  it('מזהה הגדרות סאמיט רק כשגם CompanyID וגם APIKey קיימים', () => {
    expect(isSumitConfigured()).toBe(true)
    delete process.env.SUMIT_API_KEY
    expect(isSumitConfigured()).toBe(false)
  })

  it('טוקן HMAC מאמת משתמש ותוכנית ודוחה זיוף או תוקף שפג', () => {
    const now = Date.parse('2026-12-09T10:00:00Z')
    const tok = signSumitCheckoutToken('user-42', 'yearly', now)
    expect(verifySumitCheckoutToken(tok, now + 60_000)).toMatchObject({ u: 'user-42', p: 'yearly' })
    /* זיוף חתימה */
    expect(verifySumitCheckoutToken(tok + 'x', now + 60_000)).toBeNull()
    /* פג תוקף (אחרי 25 שעות) */
    expect(verifySumitCheckoutToken(tok, now + 25 * 3600_000)).toBeNull()
  })

  it('beginSumitCheckout שולח הוראת קבע למנוי חודשי (₪39) ותשלום אחד לשנתי (₪348)', async () => {
    const sent: Array<{ url: string; body: Record<string, unknown> }> = []
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      sent.push({ url: String(url), body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> })
      return {
        ok: true,
        json: async () => ({ Status: 0, Data: { RedirectURL: 'https://app.sumit.co.il/pay/abc' } }),
      } as Response
    }) as typeof fetch

    const monthly = await beginSumitCheckout({
      userId: 'u-1',
      plan: 'monthly',
      customerName: 'דנה מורה',
      customerEmail: 'dana@school.il',
      publicBaseUrl: 'https://holoacademy.ai',
    })
    expect(monthly).toEqual({ redirectUrl: 'https://app.sumit.co.il/pay/abc', amount: 39 })
    expect(sent[0].url).toBe('https://api.sumit.co.il/billing/payments/beginredirect/')
    const mItems = sent[0].body.Items as Array<{ UnitPrice: number; Recurrence?: number; Item: { Duration_Months: number } }>
    expect(mItems[0].UnitPrice).toBe(39)
    expect(mItems[0].Recurrence).toBe(0)
    expect(mItems[0].Item.Duration_Months).toBe(1)

    const yearly = await beginSumitCheckout({
      userId: 'u-1',
      plan: 'yearly',
      customerName: 'דנה מורה',
      publicBaseUrl: 'https://holoacademy.ai',
    })
    expect(yearly.amount).toBe(348)
    const yItems = sent[1].body.Items as Array<{ UnitPrice: number; Recurrence?: number; Item: { Duration_Months: number } }>
    expect(yItems[0].UnitPrice).toBe(348)
    expect(yItems[0].Recurrence).toBeUndefined()
    expect(yItems[0].Item.Duration_Months).toBe(12)
  })

  it('getSumitPayment מאמת תשלום מול השרת ומחלץ פרטי לקוח ומסמך', async () => {
    globalThis.fetch = (async () => ({
      ok: true,
      json: async () => ({
        Status: 0,
        Data: { Payment: { ID: 98765, ValidPayment: true, Amount: 39, CustomerID: 555, DocumentNumber: 1001, RecurringCustomerItemID: 777 } },
      }),
    }) as Response) as typeof fetch

    const verified = await getSumitPayment('98765')
    expect(verified).toEqual({
      valid: true,
      paymentId: '98765',
      customerId: '555',
      amount: 39,
      documentNumber: '1001',
      recurringItemId: '777',
      externalIdentifier: null,
      customerExternalIdentifier: null,
    })
  })

  it('cancelSumitRecurring שולף הוראות קבע של הלקוח ומבטל אותן', async () => {
    const urls: string[] = []
    globalThis.fetch = (async (url: unknown) => {
      const u = String(url)
      urls.push(u)
      if (u.includes('listforcustomer')) {
        return { ok: true, json: async () => ({ Status: 0, Data: { Items: [{ ID: 888, Status: 'Active', UnitPrice: 39 }] } }) } as Response
      }
      return { ok: true, json: async () => ({ Status: 0, Data: {} }) } as Response
    }) as typeof fetch

    const ref = parseSumitRef(encodeSumitRef({ paymentId: '98765', customerId: '555' }))
    expect(await cancelSumitRecurring(ref)).toBe(1)
    expect(urls).toEqual([
      'https://api.sumit.co.il/billing/recurring/listforcustomer/',
      'https://api.sumit.co.il/billing/recurring/cancel/',
    ])
  })

  it('extractSumitCallbackIds מחלץ og-paymentid ו-og-customerid מ-query או body', () => {
    expect(extractSumitCallbackIds({ 'og-paymentid': '111', 'og-customerid': '222' }, {})).toEqual({
      paymentId: '111',
      customerId: '222',
      documentNumber: null,
    })
  })
})
