import { useNavigate } from 'react-router-dom'
import { BILLING_TEXT } from '../../shared/lib/billing'
import { useShowBillingLink } from '../../shared/lib/billingStatus'
import { leaveWith } from '../../shared/lib/leave'
import { useStaffAuth } from '../../shared/hooks/useStaffAuth'
import BrandIcon from '../../shared/ui/BrandIcon'
import BrandLogo from '../../shared/ui/BrandLogo'
import Tooltip from '../../shared/ui/Tooltip'
import { checkNavGuard } from '../../shared/lib/navGuard'
import { useSoundSettings } from '../../shared/lib/sound'
import { withGuestLens } from '../teacherUi/guestLens'
import { useCreatorStore } from './creatorStore'

export type TabId = 'create' | 'library' | 'results' | 'analytics' | 'students'

const TABS: { id: TabId; label: string; to: string; staffOnly?: boolean; lockedTip?: string }[] = [
  { id: 'create', label: 'שיעור חדש', to: '/creator' },
  { id: 'library', label: 'ספריית שיעורים', to: '/creator/library' },
  {
    id: 'results',
    label: 'סיכום שיעור',
    to: '/results',
    staffOnly: true,
    lockedTip: 'זמין בחשבון מורה (הרשמה חינם) — צפייה בתוצאות התלמידים בכל שיעור',
  },
  {
    id: 'analytics',
    label: 'התקדמות',
    to: '/analytics',
    staffOnly: true,
    lockedTip: 'זמין בחשבון מורה (הרשמה חינם) — מעקב אחר מגמות למידה ושליטה בנושאים',
  },
  {
    id: 'students',
    label: 'כיתות ותלמידים',
    to: '/manage/students',
    staffOnly: true,
    lockedTip: 'זמין בחשבון מורה (הרשמה חינם) — ניהול כיתות, תלמידים והתאמת רמה אישית',
  },
]

/* כותרת הסרגל העליון לפי הטאב הפעיל */
const TITLES: Record<TabId, string> = {
  create: 'יוצר השיעורים',
  library: 'ספריית שיעורים',
  results: 'סיכום שיעור',
  analytics: 'התקדמות',
  students: 'כיתות ותלמידים',
}

/* מורה אורח: העדשה שבחר (מחנך/ת | מורה מקצועי/ת | מנהל/ת + מקצוע) נשמרת במעבר בין תוצאות ↔ אנליטיקה — מצרפים אותה לכתובת.
   לכל משתמש אחר, ולטאבים האחרים, הכתובת נשארת כמות שהיא. */
const tabHref = (t: { id: TabId; to: string }): string => (t.id === 'results' || t.id === 'analytics' ? withGuestLens(t.to) : t.to)

/* עקרונות ממשק למסכי מורה: אזור לחיצה ≥44px, כפתור נושא מילה (לא אייקון בלבד), גוף טקסט 16px */
const TARGET = 44

function BarButton({ icon, label, onClick, pressed }: { icon: React.ReactNode; label: string; onClick: () => void; pressed?: boolean }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={pressed} className="holo-button holo-button--staff holo-button--sm"
      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minHeight: TARGET, padding: '0 10px', fontFamily: 'var(--font-display)', fontSize: 15, whiteSpace: 'nowrap', flexShrink: 0 }}>
      {icon}
      {label}
    </button>
  )
}

/* סרגל עליון משותף למסכי המורה והמנהל: פס ברקע "המכונה" עם טקסט בדיו.
   הלשוניות הן כפתורים בתכלת, והפעילה ברקע דיו עם טקסט לבן; שם המורה והאווטאר באפרסק; כפתורי הפעולה בתכלת. */
export default function StudioTopBar({ active }: { active: TabId }) {
  const navigate = useNavigate()
  const { logout, user, isStaff, isGuest } = useStaffAuth()
  /* "המנוי שלי": רק למורה שחייב במנוי, כשהחיוב פעיל באתר. מורה אורח לא נשאל בכלל; תלמידים לא רואים את הסרגל הזה */
  const showBilling = useShowBillingLink(isStaff && !isGuest ? user?.userId ?? null : null)
  const { muted, toggleMuted } = useSoundSettings()

  const tabs = TABS

  /* מעבר טאב: מנגן יציאה (holo-tab-out) על תוכן העמוד ואז מנווט; היעד נכנס עם holo-tab-in */
  async function navTab(to: string) {
    if (!(await checkNavGuard())) return
    const el = document.querySelector('[data-studio-content]')
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (el && !reduce) {
      el.classList.remove('holo-tab-enter')
      el.classList.add('holo-tab-exit')
      window.setTimeout(() => navigate(to), 150)
    } else {
      navigate(to)
    }
  }

  const teacherName = user?.name ?? 'מורה'
  return (
    <header data-studio-shell data-teacher-ui style={{
      position: 'relative', zIndex: 2, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '6px 14px', flexWrap: 'nowrap',
      background: 'var(--color-machine)', color: 'var(--color-ink)', borderBottom: 'var(--border-staff)',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
        {/* האייקון של הלוגו באריח לבן (הלוגו לא מוצג ישר על הפס הסגול); השוליים של האריח הם השטח הנקי שלו */}
        <span aria-hidden="true" data-brand-tile style={{ display: 'grid', placeItems: 'center', width: 42, height: 42, flex: 'none', borderRadius: 12, background: 'var(--color-surface)', border: 'var(--border-staff)' }}>
          <BrandLogo variant="mark" height={24} clear={false} />
        </span>
        <div style={{ whiteSpace: 'nowrap' }}>
          <div style={{ fontSize: 17, fontWeight: 800, color: 'var(--color-ink)', lineHeight: 1.2 }}>{TITLES[active]}</div>
          {/* שם המותג — על רקע "המכונה" רק דיו עובר ניגודיות */}
          <div style={{ fontSize: 14, fontWeight: 600, letterSpacing: '.04em', color: 'var(--color-ink)', marginTop: 1 }}>HoloAcademy</div>
        </div>
      </div>
      <nav aria-label="ניווט ראשי" style={{ display: 'flex', gap: 6, flexWrap: 'nowrap', flexShrink: 0 }}>
        {tabs.map((t) => {
          const isActive = t.id === active
          const isLocked = !!t.staffOnly && !isStaff
          if (isLocked) {
            return (
              <Tooltip key={t.id} text={t.lockedTip} style={{ cursor: 'not-allowed' }}>
                <button
                  type="button"
                  disabled
                  aria-disabled="true"
                  className="holo-button holo-button--staff"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    minHeight: TARGET,
                    padding: '0 10px',
                    fontFamily: 'var(--font-display)',
                    fontSize: 15,
                    fontWeight: 600,
                    whiteSpace: 'nowrap',
                    background: 'var(--color-surface-subtle)',
                    color: 'var(--color-muted)',
                    borderColor: 'var(--color-line-strong)',
                    boxShadow: 'none',
                    opacity: 0.72,
                    pointerEvents: 'none',
                  }}
                >
                  {t.label}
                </button>
              </Tooltip>
            )
          }
          return (
            <button key={t.id} type="button" aria-current={isActive ? 'page' : undefined} onClick={() => { if (isActive) return; if (t.id === 'create') useCreatorStore.getState().reset(); void navTab(tabHref(t)) }}
              /* כפתור בתכלת על הפס הסגול; הלשונית הפעילה ברקע דיו עם טקסט לבן ובמשקל כבד (לא בצבע בלבד) */
              className={`holo-button holo-button--staff${isActive ? ' is-selected' : ''}`}
              style={{
                display: 'flex', alignItems: 'center', gap: 6, minHeight: TARGET, padding: '0 10px', cursor: isActive ? 'default' : 'pointer',
                fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: isActive ? 800 : 600, whiteSpace: 'nowrap',
              }}>
              {t.label}
            </button>
          )
        })}
      </nav>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'nowrap', justifyContent: 'flex-end', minWidth: 0 }}>
        {isStaff ? (
          <div data-staff-chip style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 36, padding: '3px 10px 3px 4px', borderRadius: 30, background: 'var(--color-human-soft)', border: 'var(--border-staff)', color: 'var(--color-ink)', minWidth: 0 }}>
            <span aria-hidden="true" style={{ display: 'grid', placeItems: 'center', width: 26, height: 26, flexShrink: 0, borderRadius: '50%', background: 'var(--color-human)', border: '2px solid var(--color-ink)', fontSize: 14, fontWeight: 900 }}>{teacherName.charAt(0)}</span>
            <span style={{ fontSize: 15, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 130 }}>{teacherName} מחובר</span>
          </div>
        ) : (
          /* יוצר אנונימי — יצירה חופשית; ההדמיות נשמרות בדפדפן ועוברות לחשבון בהרשמה */
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
            <span style={{ borderRadius: 30, padding: '6px 10px', fontSize: 14, color: 'var(--color-ink)', background: 'var(--color-surface)', border: 'var(--border-staff)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0, maxWidth: 165 }}>מצב ניסיון — נשמר בדפדפן</span>
            <button type="button" onClick={() => navigate('/staff/login')} className="holo-button holo-button--staff" style={{ minHeight: TARGET, padding: '0 12px', fontFamily: 'var(--font-display)', fontSize: 15, whiteSpace: 'nowrap', flexShrink: 0 }}>התחברות / הרשמה</button>
          </div>
        )}
        {showBilling && <BarButton onClick={() => { void navTab('/billing') }} label={BILLING_TEXT.myPlanLink} icon={<BrandIcon name="brief" size={16} />} />}
        <BarButton onClick={toggleMuted} pressed={muted} label={muted ? 'הפעל סאונד' : 'השתק סאונד'} icon={<BrandIcon name={muted ? 'speakerOff' : 'speaker'} size={16} />} />
        <BarButton
          onClick={() => leaveWith(() => { if (isStaff) logout(); navigate('/') })}
          label={isStaff ? 'התנתקות' : 'יציאה'}
          icon={<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transform: 'rotate(180deg)' }}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" /></svg>}
        />
      </div>
    </header>
  )
}
