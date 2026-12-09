import { describe, expect, it } from 'vitest'
import { BILLING } from '../../../src/shared/lib/billing.js'
import { buildAccountsOverview, computeExtendedTrialEnd, USD_TO_ILS } from './adminAccounts.js'

const NOW = Date.parse('2026-12-09T10:00:00Z')
const DAY = 86_400_000

describe('adminAccounts — חישובי מנויים, MRR ורווחיות', () => {
  it('מחשב במדויק MRR, ARR, ספירות סטטוסים ורווחיות גולמית מול עלות AI', () => {
    const res = buildAccountsOverview({
      now: NOW,
      users: [
        { id: 't1', name: 'מורה חודשי', email: 'm@x.co', role: 'teacher', schoolId: null, schoolName: null, isDemoSchool: false, isActive: true, canShare: true, createdAt: null },
        { id: 't2', name: 'מורה שנתי', email: 'y@x.co', role: 'teacher', schoolId: null, schoolName: null, isDemoSchool: false, isActive: true, canShare: true, createdAt: null },
        { id: 't3', name: 'מורה בניסיון', email: 'tr@x.co', role: 'teacher', schoolId: null, schoolName: null, isDemoSchool: false, isActive: true, canShare: true, createdAt: null },
        { id: 't4', name: 'מורה שנגמר לו', email: 'e@x.co', role: 'teacher', schoolId: null, schoolName: null, isDemoSchool: false, isActive: true, canShare: true, createdAt: null },
        { id: 't5', name: 'מורה VIP', email: 'vip@x.co', role: 'teacher', schoolId: null, schoolName: null, isDemoSchool: false, isActive: true, canShare: true, createdAt: null },
        { id: 't6', name: 'מנהל-על', email: 'admin@x.co', role: 'super_admin', schoolId: null, schoolName: null, isDemoSchool: false, isActive: true, canShare: true, createdAt: null },
      ],
      subscriptions: [
        { user_id: 't1', status: 'active', plan: 'monthly', trial_ends_at: new Date(NOW - 5 * DAY).toISOString(), period_start: new Date(NOW - 5 * DAY).toISOString(), period_end: new Date(NOW + 25 * DAY).toISOString(), provider: 'manual' },
        { user_id: 't2', status: 'active', plan: 'yearly', trial_ends_at: new Date(NOW - 20 * DAY).toISOString(), period_start: new Date(NOW - 20 * DAY).toISOString(), period_end: new Date(NOW + 345 * DAY).toISOString(), provider: 'manual' },
        { user_id: 't3', status: 'trial', plan: null, trial_ends_at: new Date(NOW + 10 * DAY).toISOString(), period_start: null, period_end: null },
        { user_id: 't4', status: 'trial', plan: null, trial_ends_at: new Date(NOW - 2 * DAY).toISOString(), period_start: null, period_end: null },
        { user_id: 't5', status: 'comp', plan: null, trial_ends_at: new Date(NOW).toISOString(), period_start: null, period_end: null, provider: 'admin_comp' },
      ],
      questCounts: new Map([['t1', 4], ['t2', 8], ['t3', 1]]),
      aiCostUsdByUser: new Map([['t1', 0.45], ['t2', 1.2]]),
      totalAiCost30dUsd: 2.0,
    })

    const expectedMrr = BILLING.monthly + BILLING.yearlyPerMonth /* 39 + 29 = 68 */
    expect(res.kpis.mrrIls).toBe(expectedMrr)
    expect(res.kpis.arrIls).toBe(expectedMrr * 12)
    expect(res.kpis.activePaidMonthly).toBe(1)
    expect(res.kpis.activePaidYearly).toBe(1)
    expect(res.kpis.inTrial).toBe(1)
    expect(res.kpis.trialEnded).toBe(1)
    expect(res.kpis.compAccounts).toBe(1)
    expect(res.kpis.exemptAccounts).toBe(1)
    expect(res.kpis.totalQuests).toBe(13)
    expect(res.kpis.aiCost30dIls).toBeCloseTo(2.0 * USD_TO_ILS, 2)
    expect(res.kpis.grossMarginPct).toBeCloseTo(((expectedMrr - 2.0 * USD_TO_ILS) / expectedMrr) * 100, 1)

    /* מנויים משלמים מדורגים ראשונים */
    expect(res.accounts[0].id).toBe('t2')
    expect(res.accounts[1].id).toBe('t1')
  })

  it('הארכת ניסיון מוסיפה ימים מהתאריך הקיים כשהניסיון עדיין בתוקף, ומהיום כשפג תוקף', () => {
    const activeEnd = new Date(NOW + 5 * DAY).toISOString()
    expect(Date.parse(computeExtendedTrialEnd(activeEnd, 14, NOW))).toBe(NOW + 19 * DAY)

    const expiredEnd = new Date(NOW - 3 * DAY).toISOString()
    expect(Date.parse(computeExtendedTrialEnd(expiredEnd, 14, NOW))).toBe(NOW + 14 * DAY)
  })
})
