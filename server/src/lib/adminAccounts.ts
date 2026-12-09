/* ──────────────────────────────────────────────────────────────────────────
   adminAccounts — חישוב טהור של תמונת חשבונות, מנויים ורווחיות (Unit Economics) לפאנל מנהל-על.
   · משלב נתוני משתמשים (מורים/מנהלים), מנויים (subscriptions), שיעורים שנוצרו ועלות AI ל-30 יום.
   · חישוב MRR / ARR / רווחיות גולמית נגזר ממקור האמת היחיד src/shared/lib/billing.ts.
   ────────────────────────────────────────────────────────────────────────── */
import { accessOf, BILLING, type AccessState, type BillingPlan, type SubscriptionStatus } from '../../../src/shared/lib/billing.js'

export const USD_TO_ILS = 3.7

export interface RawAccountUser {
  id: string
  name: string
  email: string | null
  role: string
  schoolId: string | null
  schoolName: string | null
  isDemoSchool: boolean
  isActive: boolean
  canShare: boolean
  createdAt: string | null
}

export interface RawSubscriptionRow {
  user_id: string
  status: SubscriptionStatus
  plan: BillingPlan | null
  trial_ends_at: string
  period_start: string | null
  period_end: string | null
  provider?: string | null
  canceled_at?: string | null
  refund_amount?: number | null
}

export interface AccountSummaryRow {
  id: string
  name: string
  email: string | null
  role: string
  schoolName: string | null
  isActive: boolean
  canShare: boolean
  createdAt: string | null
  /** מצב גישה מחושב: free (פטור/VIP/הדגמה), trial, active (משלם), ended (פג תוקף) */
  accessState: AccessState
  subscriptionStatus: SubscriptionStatus | null
  plan: BillingPlan | null
  until: string | null
  daysLeft: number | null
  provider: string | null
  isExempt: boolean
  questCount: number
  aiCost30dUsd: number
  aiCost30dIls: number
}

export interface BusinessKpis {
  totalAccounts: number
  activePaidMonthly: number
  activePaidYearly: number
  inTrial: number
  trialEnded: number
  compAccounts: number
  exemptAccounts: number
  suspendedAccounts: number
  mrrIls: number
  arrIls: number
  aiCost30dUsd: number
  aiCost30dIls: number
  grossMarginPct: number | null
  totalQuests: number
}

export interface FeatureCostSummary {
  feature: string
  calls: number
  costUsd: number
  costIls: number
}

export function buildAccountsOverview(params: {
  users: readonly RawAccountUser[]
  subscriptions: readonly RawSubscriptionRow[]
  questCounts: ReadonlyMap<string, number>
  aiCostUsdByUser: ReadonlyMap<string, number>
  totalAiCost30dUsd: number
  now: number
}): { accounts: AccountSummaryRow[]; kpis: BusinessKpis } {
  const subByUser = new Map(params.subscriptions.map((s) => [s.user_id, s]))

  let activePaidMonthly = 0
  let activePaidYearly = 0
  let inTrial = 0
  let trialEnded = 0
  let compAccounts = 0
  let exemptAccounts = 0
  let suspendedAccounts = 0
  let totalQuests = 0

  const accounts: AccountSummaryRow[] = params.users.map((u) => {
    const isExempt = u.role === 'super_admin' || u.isDemoSchool
    const sub = subByUser.get(u.id) ?? null
    const access = isExempt
      ? { state: 'free' as const, canCreate: true, plan: null, until: null, daysLeft: null }
      : accessOf(
          sub
            ? {
                status: sub.status,
                plan: sub.plan,
                trialEndsAt: sub.trial_ends_at,
                periodStart: sub.period_start,
                periodEnd: sub.period_end,
              }
            : null,
          params.now,
        )

    const questCount = params.questCounts.get(u.id) ?? 0
    totalQuests += questCount
    const aiCost30dUsd = Math.round((params.aiCostUsdByUser.get(u.id) ?? 0) * 10000) / 10000
    const aiCost30dIls = Math.round(aiCost30dUsd * USD_TO_ILS * 100) / 100

    if (!u.isActive) suspendedAccounts++
    if (isExempt) {
      exemptAccounts++
    } else if (sub?.status === 'comp') {
      compAccounts++
    } else if (access.state === 'active') {
      if (access.plan === 'yearly') activePaidYearly++
      else activePaidMonthly++
    } else if (access.state === 'trial') {
      inTrial++
    } else if (access.state === 'ended') {
      trialEnded++
    }

    return {
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      schoolName: u.schoolName,
      isActive: u.isActive,
      canShare: u.canShare,
      createdAt: u.createdAt,
      accessState: access.state,
      subscriptionStatus: sub?.status ?? null,
      plan: access.plan ?? sub?.plan ?? null,
      until: access.until,
      daysLeft: access.daysLeft,
      provider: sub?.provider ?? null,
      isExempt,
      questCount,
      aiCost30dUsd,
      aiCost30dIls,
    }
  })

  /* מיון עסקי: משלמים ראשונים, אחר כך ניסיון, אחר כך פג תוקף, אחר כך VIP/פטורים; בתוך קבוצה לפי עלות/שיעורים */
  const rank = (a: AccountSummaryRow): number => {
    if (!a.isActive) return 5
    if (a.accessState === 'active') return 0
    if (a.accessState === 'trial') return 1
    if (a.accessState === 'ended') return 2
    if (a.subscriptionStatus === 'comp') return 3
    return 4
  }
  accounts.sort((a, b) => rank(a) - rank(b) || b.aiCost30dUsd - a.aiCost30dUsd || b.questCount - a.questCount || a.name.localeCompare(b.name, 'he'))

  const mrrIls = activePaidMonthly * BILLING.monthly + activePaidYearly * BILLING.yearlyPerMonth
  const arrIls = mrrIls * 12
  const aiCost30dUsd = Math.round(params.totalAiCost30dUsd * 10000) / 10000
  const aiCost30dIls = Math.round(aiCost30dUsd * USD_TO_ILS * 100) / 100
  const grossMarginPct = mrrIls > 0 ? Math.round(((mrrIls - aiCost30dIls) / mrrIls) * 1000) / 10 : null

  return {
    accounts,
    kpis: {
      totalAccounts: accounts.length,
      activePaidMonthly,
      activePaidYearly,
      inTrial,
      trialEnded,
      compAccounts,
      exemptAccounts,
      suspendedAccounts,
      mrrIls,
      arrIls,
      aiCost30dUsd,
      aiCost30dIls,
      grossMarginPct,
      totalQuests,
    },
  }
}

/* חישוב סוף תקופה להארכת ניסיון: מוסיף ימים מהמאוחר מבין עכשיו או סוף הניסיון הקיים */
export function computeExtendedTrialEnd(currentTrialEndsAt: string | null | undefined, addDays: number, now: number): string {
  const cur = currentTrialEndsAt ? Date.parse(currentTrialEndsAt) : NaN
  const base = Number.isFinite(cur) && cur > now ? cur : now
  return new Date(base + addDays * 86_400_000).toISOString()
}
