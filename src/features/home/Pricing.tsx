/* מחירים לחשבון אישי של מורה — חלון שנפתח מהפס העליון של עמוד הפתיחה (לבקשת המשתמש, במקום "תקציר לרשויות ובתי ספר",
   שאינו רלוונטי עד שיתקבלו האישורים ממשרד החינוך).
   שני מנויים: שנתי וחודשי, וניסיון חינם לפני התשלום. המחירים ואורך הניסיון נקבעו על ידי המשתמש, והם כאן במקום אחד (PLANS).
   אין עדיין מערכת תשלום באתר: הכפתור מוביל להרשמת מורים הקיימת. כשהתשלום ייבנה, הכפתור של כל מנוי יפתח אותו.
   Escape, "סגירה" ולחיצה מחוץ לחלון סוגרים, והפוקוס נשאר בתוך החלון וחוזר בסגירה לקישור שפתח אותו. */
import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import BrandIcon from '../../shared/ui/BrandIcon'
import { modalBackdrop, panelStudent } from '../../styles/ui'

/* המחירים בשקלים. השנתי משולם בתשלום אחד לשנה ומוצג גם כמחיר לחודש */
export const TRIAL_DAYS = 14
export const MONTHLY_PRICE = 39
export const YEARLY_PER_MONTH = 29
export const YEARLY_PRICE = YEARLY_PER_MONTH * 12
export const YEARLY_SAVING = MONTHLY_PRICE * 12 - YEARLY_PRICE

const PLANS = [
  { id: 'yearly', name: 'מנוי שנתי', price: YEARLY_PER_MONTH, note: `₪${YEARLY_PRICE} בתשלום אחד לשנה`, badge: `חיסכון של ₪${YEARLY_SAVING} בשנה` },
  { id: 'monthly', name: 'מנוי חודשי', price: MONTHLY_PRICE, note: 'תשלום בכל חודש', badge: null },
] as const

/* מה שכל חשבון מורה כולל כבר היום */
const INCLUDED = [
  'ד״ר הולו יוצר שיעור הרפתקה מהחומר שלכם, עם סיפור, אתגרים ותמונות',
  'כיתות ותלמידים, עם קוד כניסה לכל כיתה',
  'התאמת קושי אישית לכל תלמיד',
  'סיכום שיעור והתקדמות של כל תלמיד',
]

export default function Pricing({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const closeRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { onClose(); return }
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
    <div className="fixed inset-0 flex items-center justify-center" style={{ zIndex: 100, padding: 16, ...modalBackdrop }} onClick={onClose}>
      <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="pricing-title" data-pricing
        className="where-panel pricing-panel" onClick={(e) => e.stopPropagation()} style={{ ...panelStudent, borderRadius: 20 }}>
        <h2 id="pricing-title" className="where-title">מחירים למורים</h2>
        <p className="where-lead">חשבון אישי למורה: שיעורים אינטראקטיביים בהדמיה, על החומר שלכם.</p>
        <p className="pricing-trial" data-pricing-trial>
          <BrandIcon name="check" size={18} />
          <span>ניסיון חינם של {TRIAL_DAYS} יום, לפני התשלום הראשון</span>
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
          <button className="holo-button" onClick={() => navigate('/staff/signup')} data-pricing-start>הרשמה למורים</button>
          <button ref={closeRef} className="holo-button" onClick={onClose} data-pricing-close>סגירה</button>
        </div>
      </div>
    </div>
  )
}
