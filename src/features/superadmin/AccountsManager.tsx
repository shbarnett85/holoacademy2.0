/* ──────────────────────────────────────────────────────────────────────────
   AccountsManager — מערכת ניהול חשבונות, מנויים ורווחיות למנהל-על.
   מציגה MRR/ARR מול עלות AI אמיתית ל-30 יום, טבלת כל המורים עם סינון וחיפוש,
   ופעולות ניהול בלחיצה אחת (הארכת ניסיון, הפעלת מנוי ידני, VIP חינם, הפסקה, השבתה).
   ────────────────────────────────────────────────────────────────────────── */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { apiFetch, apiJson } from '../../shared/lib/api'
import { fieldStyle, infoChip, panelAi, panelCorrect, panelWrong } from '../../styles/ui'

interface AccountRow {
  id: string
  name: string
  email: string | null
  role: string
  schoolName: string | null
  isActive: boolean
  canShare: boolean
  createdAt: string | null
  accessState: 'free' | 'trial' | 'active' | 'ended'
  subscriptionStatus: 'trial' | 'active' | 'canceled' | 'comp' | null
  plan: 'monthly' | 'yearly' | null
  until: string | null
  daysLeft: number | null
  provider: string | null
  isExempt: boolean
  questCount: number
  aiCost30dUsd: number
  aiCost30dIls: number
}

interface BusinessKpis {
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

interface BillingConfig {
  enforced: boolean
  subscriptionsReady: boolean
  usageReady: boolean
  paymentProvider: string | null
  collectedIls: number
  prices: { monthly: number; yearlyPerMonth: number; yearly: number; trialDays: number }
}

interface FeatureCost {
  feature: string
  calls: number
  costUsd: number
  costIls: number
}

interface BillingEventRow {
  id: string
  userId: string
  userName: string
  type: string
  plan: string | null
  amount: number | null
  provider: string | null
  createdAt: string
}

interface AccountsPayload {
  kpis: BusinessKpis
  billingConfig: BillingConfig
  featureCosts: FeatureCost[]
  accounts: AccountRow[]
  recentEvents: BillingEventRow[]
}

type FilterKey = 'all' | 'paid' | 'trial' | 'ended' | 'comp' | 'suspended'

const ROLE_HE: Record<string, string> = {
  teacher: 'מורה',
  admin: 'מנהל בי״ס',
  municipal_admin: 'מנהל רשות',
  super_admin: 'מנהל-על',
}

const FEATURE_HE: Record<string, string> = {
  quest_gen: 'יצירת שיעורים',
  image_gen: 'יצירת תמונות',
  image_edit: 'עריכת תמונות',
  image_review: 'בקרת תמונות',
  tts_gen: 'קריינות (TTS)',
  fact_text: 'בדיקת עובדות',
  safety_check: 'בטיחות',
  enhance_content: 'עיבוי חומר/PDF',
}

const EVENT_HE: Record<string, string> = {
  trial_started: 'תחילת/הארכת ניסיון',
  paid: 'תשלום / הפעלת מנוי',
  canceled: 'ביטול / הפסקת מנוי',
  refund: 'החזר כספי',
}

function fmtDate(iso: string | null): string {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric', year: '2-digit' })
  } catch {
    return iso.slice(0, 10)
  }
}

function statusMeta(a: AccountRow): { label: string; style: React.CSSProperties } {
  if (!a.isActive) {
    return { label: 'מושבת', style: { ...panelWrong, padding: '2px 9px', borderRadius: 999, fontSize: 12, fontWeight: 700 } }
  }
  if (a.isExempt) {
    return { label: a.role === 'super_admin' ? 'מנהל-על' : 'חשבון הדגמה', style: { ...infoChip, padding: '2px 9px', borderRadius: 999, fontSize: 12, fontWeight: 700 } }
  }
  if (a.subscriptionStatus === 'comp') {
    return { label: 'VIP חינם', style: { ...panelAi, padding: '2px 9px', borderRadius: 999, fontSize: 12, fontWeight: 700 } }
  }
  if (a.accessState === 'active') {
    const planLabel = a.plan === 'yearly' ? 'מנוי שנתי' : 'מנוי חודשי'
    return { label: `${planLabel}${a.subscriptionStatus === 'canceled' ? ' (מבוטל)' : ''}`, style: { ...panelCorrect, padding: '2px 9px', borderRadius: 999, fontSize: 12, fontWeight: 700 } }
  }
  if (a.accessState === 'trial') {
    return { label: `ניסיון · ${a.daysLeft ?? 0} י׳`, style: { ...infoChip, padding: '2px 9px', borderRadius: 999, fontSize: 12, fontWeight: 700 } }
  }
  if (a.accessState === 'ended') {
    return { label: 'פג תוקף', style: { ...panelWrong, padding: '2px 9px', borderRadius: 999, fontSize: 12, fontWeight: 700 } }
  }
  return { label: 'טרם הופעל מנוי', style: { ...infoChip, background: 'var(--color-ink-wash)', padding: '2px 9px', borderRadius: 999, fontSize: 12, fontWeight: 600 } }
}

const kpiCard: React.CSSProperties = {
  background: 'var(--color-surface)',
  border: '2px solid var(--color-ink)',
  borderRadius: 14,
  padding: '12px 14px',
  display: 'flex',
  flexDirection: 'column',
  gap: 3,
}

const actionBtn = 'holo-button holo-button--staff holo-button--sm text-xs'

export default function AccountsManager() {
  const [data, setData] = useState<AccountsPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<FilterKey>('all')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const payload = await apiJson<AccountsPayload>('/api/admin/accounts')
      setData(payload)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'טעינת החשבונות נכשלה')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  function showToast(msg: string) {
    setToast(msg)
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200)
  }

  async function runSubAction(userId: string, body: Record<string, unknown>, okLabel: string) {
    if (busyId) return
    setBusyId(userId)
    setError(null)
    try {
      const res = await apiFetch(`/api/admin/accounts/${encodeURIComponent(userId)}/subscription`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = (await res.json().catch(() => null)) as { error?: string } | null
      if (!res.ok) throw new Error(json?.error ?? 'הפעולה נכשלה')
      showToast(okLabel)
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'הפעולה נכשלה')
    } finally {
      setBusyId(null)
    }
  }

  async function toggleActive(a: AccountRow) {
    if (busyId) return
    setBusyId(a.id)
    setError(null)
    try {
      const ep = a.isActive ? `/api/admin/users/${encodeURIComponent(a.id)}/deactivate` : `/api/admin/users/${encodeURIComponent(a.id)}/reactivate`
      const res = await apiFetch(ep, { method: 'POST' })
      if (!res.ok) throw new Error('עדכון סטטוס המשתמש נכשל')
      showToast(a.isActive ? `החשבון של ${a.name} הושבת` : `החשבון של ${a.name} הופעל מחדש`)
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'עדכון הסטטוס נכשל')
    } finally {
      setBusyId(null)
    }
  }

  const filtered = useMemo(() => {
    if (!data) return []
    const q = search.trim().toLowerCase()
    return data.accounts.filter((a) => {
      if (filter === 'paid' && a.accessState !== 'active') return false
      if (filter === 'trial' && a.accessState !== 'trial') return false
      if (filter === 'ended' && a.accessState !== 'ended') return false
      if (filter === 'comp' && a.subscriptionStatus !== 'comp') return false
      if (filter === 'suspended' && a.isActive) return false
      if (!q) return true
      return (
        a.name.toLowerCase().includes(q) ||
        (a.email ?? '').toLowerCase().includes(q) ||
        (a.schoolName ?? '').toLowerCase().includes(q)
      )
    })
  }, [data, search, filter])

  if (loading && !data) {
    return <p style={{ color: 'var(--color-muted)' }}>טוען נתוני חשבונות ומנויים…</p>
  }

  const k = data?.kpis
  const cfg = data?.billingConfig

  return (
    <div className="w-full flex flex-col gap-4" data-superadmin-accounts>
      {/* פס סטטוס סליקה */}
      {cfg && (
        <div
          className="holo-panel holo-panel--staff flex flex-wrap items-center justify-between gap-3"
          style={{ padding: '10px 16px', background: cfg.paymentProvider ? 'var(--color-correct-tint)' : 'var(--color-human-tint)' }}
        >
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <strong>מצב סליקה:</strong>
            <span>{cfg.enforced ? '🔒 אכיפת מנויים פעילה (BILLING_ENFORCE=1)' : '🟢 מצב פתוח (BILLING_ENFORCE כבוי)'}</span>
            <span>·</span>
            <span>{cfg.paymentProvider ? `💳 ספק מחובר: ${cfg.paymentProvider}` : '⏳ טרם חובר ספק סליקה (ניתן להפעיל מנויים ידנית מכאן)'}</span>
            {!cfg.subscriptionsReady && <span>· ⚠️ נדרשת מיגרציית billing_subscriptions.sql</span>}
          </div>
          <button type="button" className={actionBtn} onClick={() => void load()} disabled={loading}>
            {loading ? 'מרענן…' : 'רענון ↻'}
          </button>
        </div>
      )}

      {error && <p className="text-sm" style={{ ...panelWrong, padding: '8px 12px', margin: 0 }}>⚠️ {error}</p>}
      {toast && <p role="status" className="text-sm" style={{ ...panelCorrect, padding: '8px 12px', margin: 0, fontWeight: 700 }}>✓ {toast}</p>}

      {/* כרטיסי KPI עסקיים */}
      {k && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', gap: 10 }}>
          <div style={kpiCard}>
            <span className="text-xs font-bold" style={{ color: 'var(--color-muted)' }}>MRR (חודשי חוזר)</span>
            <strong className="text-2xl font-black" style={{ color: 'var(--color-machine-deep)' }}>₪{k.mrrIls.toLocaleString('he-IL')}</strong>
            <span className="text-xs" style={{ color: 'var(--color-muted)' }}>ARR: ₪{k.arrIls.toLocaleString('he-IL')} · נגבה: ₪{(cfg?.collectedIls ?? 0).toLocaleString('he-IL')}</span>
          </div>
          <div style={kpiCard}>
            <span className="text-xs font-bold" style={{ color: 'var(--color-muted)' }}>מנויים משלמים</span>
            <strong className="text-2xl font-black" style={{ color: 'var(--color-correct-text)' }}>{k.activePaidMonthly + k.activePaidYearly}</strong>
            <span className="text-xs" style={{ color: 'var(--color-muted)' }}>{k.activePaidMonthly} חודשי · {k.activePaidYearly} שנתי</span>
          </div>
          <div style={kpiCard}>
            <span className="text-xs font-bold" style={{ color: 'var(--color-muted)' }}>משפך מנויים</span>
            <strong className="text-2xl font-black">{k.inTrial} בניסיון</strong>
            <span className="text-xs" style={{ color: 'var(--color-muted)' }}>{k.trialEnded} פג תוקף · {k.compAccounts} VIP · {k.totalAccounts} סה״כ</span>
          </div>
          <div style={kpiCard}>
            <span className="text-xs font-bold" style={{ color: 'var(--color-muted)' }}>עלות AI (30 יום)</span>
            <strong className="text-2xl font-black" style={{ color: 'var(--color-human-deep)' }}>₪{k.aiCost30dIls.toFixed(1)}</strong>
            <span className="text-xs" style={{ color: 'var(--color-muted)' }}>${k.aiCost30dUsd.toFixed(2)} · {k.totalQuests} שיעורים סה״כ</span>
          </div>
          <div style={kpiCard}>
            <span className="text-xs font-bold" style={{ color: 'var(--color-muted)' }}>רווחיות גולמית (AI)</span>
            <strong className="text-2xl font-black" style={{ color: k.grossMarginPct !== null && k.grossMarginPct >= 70 ? 'var(--color-correct-text)' : 'var(--color-ink)' }}>
              {k.grossMarginPct !== null ? `${k.grossMarginPct}%` : '—'}
            </strong>
            <span className="text-xs" style={{ color: 'var(--color-muted)' }}>
              {k.grossMarginPct !== null ? `יתרה חודשית: ₪${(k.mrrIls - k.aiCost30dIls).toFixed(0)}` : 'ממתין למנוי משלם ראשון'}
            </span>
          </div>
        </div>
      )}

      {/* פילוח עלויות AI לפי פיצ'ר (30 יום) */}
      {data && data.featureCosts.length > 0 && (
        <div className="holo-panel holo-panel--staff flex flex-wrap items-center gap-2" style={{ padding: '10px 14px' }}>
          <span className="text-xs font-bold" style={{ color: 'var(--color-machine-deep)', marginInlineEnd: 6 }}>פילוח AI (30 יום):</span>
          {data.featureCosts.map((f) => (
            <span key={f.feature} className="text-xs rounded-full px-2.5 py-1" style={{ ...infoChip, fontWeight: 600 }}>
              {FEATURE_HE[f.feature] ?? f.feature}: ₪{f.costIls.toFixed(2)} ({f.calls})
            </span>
          ))}
        </div>
      )}

      {/* חיפוש וסינון */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="חיפוש לפי שם, אימייל או בית ספר…"
          style={{ ...fieldStyle, flex: '1 1 220px', padding: '0.45rem 0.75rem', fontSize: 14 }}
        />
        {(
          [
            ['all', `הכול (${data?.accounts.length ?? 0})`],
            ['paid', `משלמים (${(k?.activePaidMonthly ?? 0) + (k?.activePaidYearly ?? 0)})`],
            ['trial', `ניסיון (${k?.inTrial ?? 0})`],
            ['ended', `פג תוקף (${k?.trialEnded ?? 0})`],
            ['comp', `VIP (${k?.compAccounts ?? 0})`],
            ['suspended', `מושבתים (${k?.suspendedAccounts ?? 0})`],
          ] as [FilterKey, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`holo-button holo-button--staff holo-button--sm text-xs${filter === key ? ' is-selected' : ''}`}
            onClick={() => setFilter(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* טבלת חשבונות ומנויים */}
      <div className="holo-panel holo-panel--staff w-full" style={{ padding: '10px 14px', overflowX: 'auto' }}>
        {filtered.length === 0 ? (
          <p className="text-sm text-center py-4" style={{ color: 'var(--color-muted)', margin: 0 }}>אין חשבונות התואמים לסינון.</p>
        ) : (
          <table className="w-full text-sm" style={{ borderCollapse: 'collapse', minWidth: 680 }}>
            <thead>
              <tr style={{ color: 'var(--color-muted)', textAlign: 'right', borderBottom: '2px solid var(--color-line-strong)' }}>
                <th style={{ padding: '6px 8px' }}>מורה / חשבון</th>
                <th style={{ padding: '6px 8px' }}>שיוך</th>
                <th style={{ padding: '6px 8px' }}>מצב מנוי</th>
                <th style={{ padding: '6px 8px' }}>בתוקף עד</th>
                <th style={{ padding: '6px 8px' }}>שיעורים</th>
                <th style={{ padding: '6px 8px' }}>עלות AI (30י׳)</th>
                <th style={{ padding: '6px 8px' }}>ניהול</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((a) => {
                const st = statusMeta(a)
                const isBusy = busyId === a.id
                const open = expandedId === a.id
                return (
                  <tr key={a.id} style={{ borderTop: '1px solid var(--color-line)', opacity: a.isActive ? 1 : 0.6 }}>
                    <td style={{ padding: '8px' }}>
                      <div className="font-bold">{a.name}</div>
                      <div className="text-xs" dir="ltr" style={{ color: 'var(--color-muted)', textAlign: 'right' }}>{a.email ?? '—'}</div>
                    </td>
                    <td style={{ padding: '8px' }}>
                      <div>{ROLE_HE[a.role] ?? a.role}</div>
                      <div className="text-xs" style={{ color: 'var(--color-muted)' }}>{a.schoolName ?? 'עצמאי'}</div>
                    </td>
                    <td style={{ padding: '8px', whiteSpace: 'nowrap' }}>
                      <span style={st.style}>{st.label}</span>
                    </td>
                    <td style={{ padding: '8px', whiteSpace: 'nowrap', fontSize: 12.5 }}>{fmtDate(a.until)}</td>
                    <td style={{ padding: '8px', fontWeight: 700 }}>{a.questCount}</td>
                    <td style={{ padding: '8px', whiteSpace: 'nowrap' }}>
                      ₪{a.aiCost30dIls.toFixed(2)}
                    </td>
                    <td style={{ padding: '8px' }}>
                      <div className="flex flex-wrap gap-1.5 items-center">
                        {!a.isExempt && cfg?.subscriptionsReady && (
                          <button
                            type="button"
                            className={actionBtn}
                            disabled={isBusy}
                            onClick={() => setExpandedId(open ? null : a.id)}
                          >
                            {open ? 'סגור ▴' : 'נהל מנוי ▾'}
                          </button>
                        )}
                        {a.role !== 'super_admin' && (
                          <button type="button" className={actionBtn} disabled={isBusy} onClick={() => void toggleActive(a)}>
                            {a.isActive ? 'השבת' : 'הפעל'}
                          </button>
                        )}
                      </div>
                      {open && !a.isExempt && (
                        <div className="flex flex-wrap gap-1.5 mt-2 p-2 rounded-lg" style={panelAi}>
                          <button
                            type="button"
                            className={actionBtn}
                            disabled={isBusy}
                            onClick={() => void runSubAction(a.id, { action: 'extend_trial', days: 14 }, `הוארך ניסיון ל-${a.name} ב-14 ימים`)}
                          >
                            +14 ימי ניסיון
                          </button>
                          <button
                            type="button"
                            className={actionBtn}
                            disabled={isBusy}
                            onClick={() => void runSubAction(a.id, { action: 'grant_plan', plan: 'monthly' }, `הופעל מנוי חודשי (₪${cfg?.prices.monthly ?? 39}) ל-${a.name}`)}
                          >
                            הפעל חודשי (₪{cfg?.prices.monthly ?? 39})
                          </button>
                          <button
                            type="button"
                            className={actionBtn}
                            disabled={isBusy}
                            onClick={() => void runSubAction(a.id, { action: 'grant_plan', plan: 'yearly' }, `הופעל מנוי שנתי (₪${cfg?.prices.yearly ?? 348}) ל-${a.name}`)}
                          >
                            הפעל שנתי (₪{cfg?.prices.yearly ?? 348})
                          </button>
                          <button
                            type="button"
                            className={actionBtn}
                            disabled={isBusy}
                            onClick={() => void runSubAction(a.id, { action: 'grant_comp' }, `ניתנה גישת VIP חינם ל-${a.name}`)}
                          >
                            VIP חינם
                          </button>
                          <button
                            type="button"
                            className={actionBtn}
                            disabled={isBusy}
                            onClick={() => void runSubAction(a.id, { action: 'expire_now' }, `המנוי של ${a.name} הופסק`)}
                          >
                            הפסק מנוי
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* יומן אירועי חיוב אחרונים */}
      {data && data.recentEvents.length > 0 && (
        <div className="holo-panel holo-panel--staff w-full" style={{ padding: '12px 16px' }}>
          <h3 className="font-bold text-sm mb-2" style={{ color: 'var(--color-machine-deep)', marginTop: 0 }}>🧾 אירועי חיוב ומנויים אחרונים</h3>
          <div style={{ overflowX: 'auto' }}>
            <table className="w-full text-xs" style={{ borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ color: 'var(--color-muted)', textAlign: 'right' }}>
                  <th style={{ padding: '4px 6px' }}>תאריך</th>
                  <th style={{ padding: '4px 6px' }}>חשבון</th>
                  <th style={{ padding: '4px 6px' }}>אירוע</th>
                  <th style={{ padding: '4px 6px' }}>תוכנית</th>
                  <th style={{ padding: '4px 6px' }}>סכום</th>
                  <th style={{ padding: '4px 6px' }}>מקור</th>
                </tr>
              </thead>
              <tbody>
                {data.recentEvents.map((ev) => (
                  <tr key={ev.id} style={{ borderTop: '1px solid var(--color-line)' }}>
                    <td style={{ padding: '5px 6px', whiteSpace: 'nowrap' }}>{fmtDate(ev.createdAt)}</td>
                    <td style={{ padding: '5px 6px', fontWeight: 700 }}>{ev.userName}</td>
                    <td style={{ padding: '5px 6px' }}>{EVENT_HE[ev.type] ?? ev.type}</td>
                    <td style={{ padding: '5px 6px' }}>{ev.plan === 'yearly' ? 'שנתי' : ev.plan === 'monthly' ? 'חודשי' : '—'}</td>
                    <td style={{ padding: '5px 6px' }}>{ev.amount !== null ? `₪${ev.amount}` : '—'}</td>
                    <td style={{ padding: '5px 6px', color: 'var(--color-muted)' }}>{ev.provider ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
