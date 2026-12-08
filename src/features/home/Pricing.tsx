/* מחירים לחשבון אישי של מורה — חלון שנפתח מהפס העליון של עמוד הפתיחה (לבקשת המשתמש, במקום "תקציר לרשויות ובתי ספר",
   שאינו רלוונטי עד שיתקבלו האישורים ממשרד החינוך).
   שני מנויים: שנתי וחודשי, וניסיון חינם לפני התשלום. המחירים ואורך הניסיון נקבעו על ידי המשתמש (shared/lib/billing).
   אין עדיין מערכת תשלום באתר: הכפתור מוביל להרשמת מורים הקיימת. כשהתשלום ייבנה, הכפתור של כל מנוי יפתח אותו.
   Escape, האיקס שבפינה ולחיצה מחוץ לחלון סוגרים, והפוקוס נשאר בתוך החלון וחוזר בסגירה לקישור שפתח אותו. */
import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import BrandIcon from '../../shared/ui/BrandIcon'
import EntryClose from '../../shared/ui/EntryClose'
import { holdEntryOpen, resetEntryFlow } from '../../shared/ui/entryMotion'
import { BILLING, BILLING_TEXT } from '../../shared/lib/billing'
import { modalBackdrop, panelStudent } from '../../styles/ui'

/* המחירים בשקלים, ממקור אחד (shared/lib/billing). השנתי משולם בתשלום אחד לשנה ומוצג גם כמחיר לחודש */
const PLANS = [
  { id: 'yearly', name: BILLING_TEXT.planName('yearly'), price: BILLING.yearlyPerMonth, note: BILLING_TEXT.planNote('yearly'), badge: BILLING_TEXT.yearlySaving },
  { id: 'monthly', name: BILLING_TEXT.planName('monthly'), price: BILLING.monthly, note: BILLING_TEXT.planNote('monthly'), badge: null },
] as const

/* מה שכל חשבון מורה כולל כבר היום. הניסוח של המשתמש: "חומר הלימוד" ולא "החומר" (שנשמע כמו סמים) */
const INCLUDED = [
  'ד״ר הולו יוצר שיעור הרפתקה מחומר הלימוד שלכם, עם סיפור, אתגרים ותמונות',
  'כיתות ותלמידים, עם קוד כניסה לכל תלמיד/ה',
  'התאמת רמות לימוד באופן אישי לכל תלמיד/ה',
  'סיכומי שיעורים וניתוח התקדמות של כל תלמיד/ה',
]

export default function Pricing({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const panelRef = useRef<HTMLDivElement>(null)
  const close = () => { resetEntryFlow(); onClose() }
  useEffect(() => holdEntryOpen(), [])
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    panelRef.current?.querySelector<HTMLElement>('[data-pricing-start]')?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { resetEntryFlow(); onClose(); return }
      if (e.key === 'Tab' && panelRef.current) {
        const f = [...panelRef.current.querySelectorAll<HTMLElement>('button')]
        const first = f[0], last = f[f.length - 1]
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey); prev?.focus?.() }
  }, [onClose])

  return (
    <div className="fixed inset-0 flex items-center justify-center entry-in-scrim" style={{ zIndex: 100, padding: 16, ...modalBackdrop }} onClick={close}>
      <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="pricing-title" data-pricing
        className="where-panel pricing-panel entry-in-pop" onClick={(e) => e.stopPropagation()} style={{ ...panelStudent, borderRadius: 20, position: 'relative' }}>
        <EntryClose onClose={close} />
        <h2 id="pricing-title" className="where-title">יצירת חשבון</h2>
        <p className="where-lead">חשבון אישי למורה: שיעורים אינטראקטיביים בהדמיה, על חומר הלימוד שלכם.</p>
        <p className="pricing-trial" data-pricing-trial>
          <BrandIcon name="check" size={18} />
          <span>{BILLING_TEXT.trialLine}</span>
        </p>

        <ul className="pricing-plans">
          {PLANS.map((p) => (
            <li key={p.id} className="pricing-plan" data-pricing-plan={p.id} data-best={p.badge ? '' : undefined}>
              <h3 className="pricing-plan-name">{p.name}</h3>
              <p className="pricing-price">
                <span className="pricing-amount" dir="ltr">₪{p.price}</span>
                <span className="pricing-per">לחודש</span>
              </p>
              <p className="pricing-note">{p.note}</p>
              {p.badge && <p className="pricing-badge">{p.badge}</p>}
            </li>
          ))}
        </ul>

        <div>
          <h3 className="pricing-included-title">שני המנויים כוללים</h3>
          <ul className="pricing-included">
            {INCLUDED.map((t) => (
              <li key={t}><BrandIcon name="check" size={16} /><span>{t}</span></li>
            ))}
          </ul>
        </div>

        <div className="where-actions">
          {/* קריאה לפעולה (לבקשת המשתמש): כפתור גדול ברוחב החלון, עם מה שמקבלים בלחיצה */}
          <button className="holo-button pricing-cta" onClick={() => navigate('/staff/signup')} data-pricing-start>
            התחילו {BILLING.trialDays} ימי ניסיון חינם ←
          </button>
        </div>
      </div>
    </div>
  )
}
