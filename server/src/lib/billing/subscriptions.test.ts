import type { Request } from 'express'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeSupabase, seedSchool, seedStaff } from '../../test-utils/fakeSupabase.js'

const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof import('../../test-utils/fakeSupabase.js').createFakeSupabase> }))
vi.mock('../supabase.js', () => ({ get supabaseAdmin() { return h.fake.supabaseAdmin }, get supabaseAnon() { return h.fake.supabaseAnon } }))

import { activate, assertCanCreate, billingStatus, cancel, resetBillingState } from './subscriptions.js'

const DAY = 86_400_000
const T0 = Date.parse('2027-01-10T12:00:00Z')
type Staff = NonNullable<Request['staff']>
const req = (staff: Partial<Staff> & { userId: string }): Request => ({ staff: { authId: 'a', name: 'n', role: 'teacher', schoolId: null, canShare: true, ...staff } } as unknown as Request)
const rows = () => (h.fake.db.tables.subscriptions ?? []) as { user_id: string; status: string; plan: string | null; trial_ends_at: string; period_start: string | null; period_end: string | null; refund_amount?: number }[]
const events = () => ((h.fake.db.tables.billing_events ?? []) as { type: string; amount: number | null }[]).map((e) => `${e.type}${e.amount != null ? `:${e.amount}` : ''}`)
const flush = () => new Promise((r) => setTimeout(r, 5))

let teacher: string
beforeEach(() => {
  h.fake = createFakeSupabase()
  resetBillingState()
  process.env.BILLING_ENFORCE = '1'
  teacher = seedStaff(h.fake.db, { role: 'teacher', schoolId: seedSchool(h.fake.db, 'own') }).userId
})
afterEach(() => { delete process.env.BILLING_ENFORCE })

describe('החיוב כבוי (בלי BILLING_ENFORCE): אף אחד לא נחסם ושום דבר לא נכתב', () => {
  it('אפשר ליצור שיעור, והמצב "אין חובת מנוי"', async () => {
    delete process.env.BILLING_ENFORCE
    await expect(assertCanCreate(req({ userId: teacher }))).resolves.toBeUndefined()
    expect(await billingStatus(req({ userId: teacher }), T0)).toMatchObject({ enforced: false, state: 'free', canCreate: true })
    expect(rows()).toHaveLength(0)
  })
})

describe('החיוב פעיל', () => {
  it('בבדיקה הראשונה מתחיל ניסיון של 14 יום, פעם אחת', async () => {
    const s = await billingStatus(req({ userId: teacher }), T0)
    expect(s).toMatchObject({ enforced: true, state: 'trial', canCreate: true, daysLeft: 14, until: '2027-01-24T12:00:00.000Z' })
    await billingStatus(req({ userId: teacher }), T0 + 3 * DAY)
    expect(rows()).toHaveLength(1)
    await flush()
    expect(events()).toEqual(['trial_started'])
  })
  it('הניסיון נגמר ואין מנוי: יצירת שיעור נעצרת ב-402, עם הסבר', async () => {
    await billingStatus(req({ userId: teacher }), Date.now() - 20 * DAY)
    await expect(assertCanCreate(req({ userId: teacher }))).rejects.toMatchObject({ status: 402 })
    expect(await billingStatus(req({ userId: teacher }))).toMatchObject({ state: 'ended', canCreate: false })
  })
  it('מורה אורח, מנהל-על וארגון הדגמה אינם חייבים במנוי, ולא נוצרת להם שורה', async () => {
    const demoSchool = seedSchool(h.fake.db, 'demo', { demo_data_enabled: true })
    for (const who of [{ userId: 'g', isGuest: true }, { userId: 's', role: 'super_admin' as const }, { userId: 'd', schoolId: demoSchool }]) {
      expect(await billingStatus(req(who), T0)).toMatchObject({ enforced: true, state: 'free', canCreate: true })
      await expect(assertCanCreate(req(who))).resolves.toBeUndefined()
    }
    expect(rows()).toHaveLength(0)
  })
  it('תשלום על מנוי שנתי: בתוקף שנה, גם אחרי שהניסיון נגמר', async () => {
    await activate(teacher, 'yearly', { now: T0, provider: 'mock', amount: 348 })
    expect(rows()[0]).toMatchObject({ status: 'active', plan: 'yearly', period_end: '2028-01-10T12:00:00.000Z' })
    expect(await billingStatus(req({ userId: teacher }), T0 + 200 * DAY)).toMatchObject({ state: 'active', canCreate: true, plan: 'yearly' })
    expect(await billingStatus(req({ userId: teacher }), Date.parse('2028-01-11T00:00:00Z'))).toMatchObject({ state: 'ended', canCreate: false })
  })
  it('חידוש של אותו מנוי לפני שנגמר: התקופה החדשה מתחילה בסוף הקודמת', async () => {
    await activate(teacher, 'monthly', { now: T0, provider: 'mock', amount: 39 })
    await activate(teacher, 'monthly', { now: T0 + 20 * DAY, provider: 'mock', amount: 39 })
    expect(rows()[0]).toMatchObject({ status: 'active', period_start: '2027-01-10T12:00:00.000Z', period_end: '2027-03-10T12:00:00.000Z' })
  })
})

describe('ביטול', () => {
  it('מנוי שנתי אחרי 5 חודשים: החזר של 153 ₪ (348 פחות 5 × 39), והמנוי מסתיים מיד', async () => {
    await activate(teacher, 'yearly', { now: T0, provider: 'mock', amount: 348 })
    const at = Date.parse('2027-06-25T00:00:00Z')
    const done = await cancel(teacher, at)
    expect(done).toEqual({ plan: 'yearly', refund: { paid: 348, months: 5, charged: 195, refund: 153 } })
    expect(rows()[0]).toMatchObject({ status: 'canceled', period_end: '2027-06-25T00:00:00.000Z', refund_amount: 153 })
    expect(await billingStatus(req({ userId: teacher }), at + 1000)).toMatchObject({ state: 'ended', canCreate: false })
    await flush()
    expect(events()).toEqual(['trial_started', 'paid:348', 'canceled', 'refund:153'])
  })
  it('מנוי שנתי אחרי 9 חודשים: אין החזר', async () => {
    await activate(teacher, 'yearly', { now: T0, provider: 'mock', amount: 348 })
    const done = await cancel(teacher, Date.parse('2027-10-15T00:00:00Z'))
    expect(done).toMatchObject({ plan: 'yearly', refund: { months: 9, refund: 0 } })
    await flush()
    expect(events()).not.toContain('refund:0')
  })
  it('מנוי חודשי: בלי החזר, ונשאר בתוקף עד סוף החודש ששולם', async () => {
    await activate(teacher, 'monthly', { now: T0, provider: 'mock', amount: 39 })
    const done = await cancel(teacher, T0 + 10 * DAY)
    expect(done).toEqual({ plan: 'monthly', until: '2027-02-10T12:00:00.000Z' })
    expect(await billingStatus(req({ userId: teacher }), T0 + 20 * DAY)).toMatchObject({ state: 'active', canCreate: true })
    expect(await billingStatus(req({ userId: teacher }), T0 + 40 * DAY)).toMatchObject({ state: 'ended', canCreate: false })
  })
  it('בלי מנוי פעיל אין מה לבטל (409), וגם לא פעמיים', async () => {
    await expect(cancel(teacher, T0)).rejects.toMatchObject({ status: 409 })
    await activate(teacher, 'yearly', { now: T0, provider: 'mock', amount: 348 })
    await cancel(teacher, T0 + DAY)
    await expect(cancel(teacher, T0 + 2 * DAY)).rejects.toMatchObject({ status: 409 })
  })
})
