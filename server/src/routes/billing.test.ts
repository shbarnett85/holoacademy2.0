import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeSupabase, seedSchool, seedStaff } from '../test-utils/fakeSupabase.js'
import { startApp, call } from '../test-utils/httpHarness.js'
import { signSumitCheckoutToken } from '../lib/billing/sumit.js'

const h = vi.hoisted(() => ({
  fake: null as unknown as ReturnType<typeof import('../test-utils/fakeSupabase.js').createFakeSupabase>,
  staffUserId: '' as string,
}))

vi.mock('../lib/supabase.js', () => ({
  get supabaseAdmin() { return h.fake.supabaseAdmin },
  get supabaseAnon() { return h.fake.supabaseAnon },
}))
vi.mock('../middleware/staffAuth.js', () => ({
  requireStaff: (req: { staff?: unknown }, _res: unknown, next: () => void) => {
    req.staff = { userId: h.staffUserId, authId: 'auth-' + h.staffUserId, name: 'מורה', role: 'teacher', schoolId: null, canShare: true }
    next()
  },
}))
vi.mock('../middleware/rateLimit.js', () => ({
  rateLimitByIp: () => (_req: unknown, _res: unknown, next: () => void) => next(),
  rateLimitByUser: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}))
vi.mock('../lib/log.js', () => ({ info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }))
vi.mock('../lib/genGuard.js', () => ({ notifyCost: () => {} }))

import { billingRouter } from './billing.js'
import { resetBillingState } from '../lib/billing/subscriptions.js'

const realFetch = globalThis.fetch
let app: Awaited<ReturnType<typeof startApp>>
let teacherA: string
let teacherB: string

/** מיירט רק קריאות ל-SUMIT API ומשאיר קריאות מקומיות ל-Express ב-realFetch */
function mockSumitFetch(handler: (url: string, body: Record<string, unknown>) => Response | Promise<Response>) {
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = String(input)
    if (url.startsWith('https://api.sumit.co.il')) {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
      return handler(url, body)
    }
    return realFetch(input, init)
  }) as typeof fetch
}

beforeAll(async () => { app = await startApp((a) => a.use('/api/billing', billingRouter)) })
afterAll(async () => { await app.close() })

beforeEach(() => {
  h.fake = createFakeSupabase()
  resetBillingState()
  process.env.BILLING_ENFORCE = '1'
  process.env.SUMIT_COMPANY_ID = '123456'
  process.env.SUMIT_API_KEY = 'sumit-test-key'
  process.env.JWT_SECRET = 'jwt-test-secret'
  const school = seedSchool(h.fake.db, 'school-a')
  teacherA = seedStaff(h.fake.db, { role: 'teacher', schoolId: school }).userId
  teacherB = seedStaff(h.fake.db, { role: 'teacher', schoolId: school }).userId
  h.staffUserId = teacherA
})

afterEach(() => {
  globalThis.fetch = realFetch
  delete process.env.BILLING_ENFORCE
  delete process.env.SUMIT_COMPANY_ID
  delete process.env.SUMIT_API_KEY
  delete process.env.JWT_SECRET
})

describe('billingRouter — אבטחת אימות SUMIT, אידמפוטנטיות ושדרוג ללא גבייה כפולה', () => {
  it('דוחה תשלום בסכום 0 (חסימת עקיפת מחיר)', async () => {
    mockSumitFetch(async () => ({
      ok: true,
      json: async () => ({
        Status: 0,
        Data: { Payment: { ID: 100, ValidPayment: true, Amount: 0, ExternalIdentifier: `holo:${teacherA}:yearly` } },
      }),
    }) as Response)

    const tok = signSumitCheckoutToken(teacherA, 'yearly')
    const r = await call(app.base, 'POST', `/api/billing/webhook/sumit?token=${encodeURIComponent(tok)}`, {
      body: { PaymentID: '100' },
    })
    expect(r.status).toBe(400)
  })

  it('דוחה תשלום שה-ExternalIdentifier שלו שייך לחשבון אחר (403)', async () => {
    mockSumitFetch(async () => ({
      ok: true,
      json: async () => ({
        Status: 0,
        Data: { Payment: { ID: 101, ValidPayment: true, Amount: 348, ExternalIdentifier: `holo:${teacherB}:yearly` } },
      }),
    }) as Response)

    const tok = signSumitCheckoutToken(teacherA, 'yearly')
    const r = await call(app.base, 'POST', `/api/billing/webhook/sumit?token=${encodeURIComponent(tok)}`, {
      body: { PaymentID: '101' },
    })
    expect(r.status).toBe(403)
  })

  it('מונע שימוש חוזר באותו paymentId בחשבון אחר (409) ומטפל בכפילות באותו חשבון בצורה אידמפוטנטית', async () => {
    mockSumitFetch(async () => ({
      ok: true,
      json: async () => ({
        Status: 0,
        Data: { Payment: { ID: 202, ValidPayment: true, Amount: 348, CustomerID: 55 } },
      }),
    }) as Response)

    const tokA = signSumitCheckoutToken(teacherA, 'yearly')
    const first = await call(app.base, 'POST', `/api/billing/webhook/sumit?token=${encodeURIComponent(tokA)}`, {
      body: { PaymentID: '202' },
    })
    expect(first.status).toBe(200)
    expect(first.json).toMatchObject({ ok: true, activated: true })

    /* אותה קריאה שוב לאותו משתמש — אידמפוטנטית */
    const dupSame = await call(app.base, 'POST', `/api/billing/webhook/sumit?token=${encodeURIComponent(tokA)}`, {
      body: { PaymentID: '202' },
    })
    expect(dupSame.status).toBe(200)
    expect(dupSame.json).toMatchObject({ ok: true, activated: false })

    /* ניסיון להשתמש באותו paymentId לחשבון B — נחסם ב-409 */
    const tokB = signSumitCheckoutToken(teacherB, 'yearly')
    const replayOther = await call(app.base, 'POST', `/api/billing/webhook/sumit?token=${encodeURIComponent(tokB)}`, {
      body: { PaymentID: '202' },
    })
    expect(replayOther.status).toBe(409)
  })

  it('שדרוג מחודשי לשנתי מבטל אוטומטית את הוראת הקבע החודשית הקודמת בסאמיט', async () => {
    const canceledIds: unknown[] = []
    mockSumitFetch(async (u, body) => {
      if (u.includes('/billing/recurring/cancel/')) {
        canceledIds.push(body.RecurringCustomerItemID)
        return { ok: true, json: async () => ({ Status: 0, Data: {} }) } as Response
      }
      if (body.PaymentID === 301) {
        return {
          ok: true,
          json: async () => ({
            Status: 0,
            Data: { Payment: { ID: 301, ValidPayment: true, Amount: 39, CustomerID: 77, RecurringCustomerItemID: 999, ExternalIdentifier: `holo:${teacherA}:monthly` } },
          }),
        } as Response
      }
      return {
        ok: true,
        json: async () => ({
          Status: 0,
          Data: { Payment: { ID: 302, ValidPayment: true, Amount: 348, CustomerID: 77, ExternalIdentifier: `holo:${teacherA}:yearly` } },
        }),
      } as Response
    })

    const tokM = signSumitCheckoutToken(teacherA, 'monthly')
    expect((await call(app.base, 'POST', `/api/billing/webhook/sumit?token=${encodeURIComponent(tokM)}`, { body: { PaymentID: '301' } })).status).toBe(200)

    const tokY = signSumitCheckoutToken(teacherA, 'yearly')
    expect((await call(app.base, 'POST', `/api/billing/webhook/sumit?token=${encodeURIComponent(tokY)}`, { body: { PaymentID: '302' } })).status).toBe(200)

    expect(canceledIds).toEqual([999])
  })

  it('מחזיר 500 ב-IPN בתקלת שרת/סאמיט זמנית כדי שסאמיט ינסה שוב', async () => {
    mockSumitFetch(async () => ({ ok: false, status: 503, json: async () => null }) as Response)
    const tok = signSumitCheckoutToken(teacherA, 'monthly')
    const r = await call(app.base, 'POST', `/api/billing/webhook/sumit?token=${encodeURIComponent(tok)}`, {
      body: { PaymentID: '404' },
    })
    expect(r.status).toBe(500)
  })
})
