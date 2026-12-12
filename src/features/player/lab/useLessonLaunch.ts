import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useGameFeel } from '../gameFeel/engine'
import { swapScreens } from './screenSwap'

/* ההכנה שלפני הכניסה (טעינת השיעור) לא מעכבת אותה יותר מזה: אחר כך נכנסים, והנגן טוען בעצמו */
const PREPARE_MAX_MS = 9000
/* הכיתוב "טוען" מופיע רק אם ההכנה נמשכת יותר מזה, כדי שלא יהבהב כשהיא מיידית */
const LOADING_SHOW_MS = 160
/* רשת ביטחון לצלילה: האנימציה לא חייבת להסתיים (לשונית מוסתרת), והניווט לא יכול להיתקע */
const DIVE_FALLBACK_MS = 1900

/* מה שההכנה יכולה להחזיר (lessonPreload: LaunchPlan): השיעור ממשיך מעמוד שאחרי מסך הפתיחה, והתמונה של העמוד */
interface Plan { resume?: boolean; imageUrl?: string | null }

/* כניסה לשיעור ממסך בחירת השיעורים: קודם ההכנה (טעינת השיעור, עם הכיתוב "טוען" על הפורטל), ואז אחד משני מעברים:
   · שיעור חדש (או שעוצר במסך הפתיחה): החלפת הממשק אל מסך הפתיחה של השיעור (screenSwap), כי זה אותו חדר.
   · המשך שיעור (לבקשת המשתמש): העמוד שבו התלמיד עצר נמצא בעולם שמעבר לפורטל, ולכן השיגור הוא צלילה לתוך הפורטל
     (dive: המצלמה נכנסת לפורטל, שמציג את התמונה של העמוד, עד שהיא ממלאת את המסך), ואז ניווט. הנגן ממשיך את התנועה:
     התמונה במסך מלא, חור התולעת, ובהבזק העמוד עצמו (GameScreen: resumeDive). ההיפוך של היציאה מאמצע שיעור.
   בלי תנועה (תנועה מופחתת, עוצמה עדינה), וכשההכנה לא הצליחה (אז הנגן מציג מסך טעינה משלו, ואין למה לעבור): ניווט מיד.
   busy: הכניסה התחילה (לחיצה נוספת לא עושה כלום). loading: להציג "טוען"; נשאר דולק עד שהמסך מתחלף, כדי שהכיתוב הרגיל
   לא יחזור לרגע לפני המעבר. diving: הצלילה התחילה (PortalHero מעביר אותה לבמה), ו-diveImage: התמונה שצוללים אליה */
export function useLessonLaunch(): {
  busy: boolean; loading: boolean; diving: boolean; diveImage: string | null; onDiveEnd: () => void
  launch: (to: string, prepare?: () => Promise<unknown>) => void
} {
  const navigate = useNavigate()
  const feel = useGameFeel()
  const moving = !feel.reduced && feel.level !== 'gentle'
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)
  const [diving, setDiving] = useState(false)
  const [diveImage, setDiveImage] = useState<string | null>(null)
  const target = useRef<string | null>(null)
  const went = useRef(false)
  const go = () => { const to = target.current; if (to && !went.current) { went.current = true; navigate(to) } }
  const launch = (to: string, prepare?: () => Promise<unknown>) => {
    if (target.current) return
    target.current = to
    setBusy(true)
    const enter = (prepared: boolean, plan: Plan | null) => {
      const isMobileLite = typeof document !== 'undefined' && document.documentElement.dataset.mobileMode === 'mobile-landscape'
      if (prepared && moving && !isMobileLite && plan?.resume) {
        setLoading(false)
        setDiveImage(plan.imageUrl ?? null)
        setDiving(true)
        window.setTimeout(go, DIVE_FALLBACK_MS)
        return
      }
      if (!(prepared && moving && swapScreens(go, to))) go()
    }
    if (!prepare) { enter(false, null); return }
    const show = window.setTimeout(() => setLoading(true), LOADING_SHOW_MS)
    const limit = new Promise<false>((resolve) => { window.setTimeout(() => resolve(false), PREPARE_MAX_MS) })
    void Promise.race([prepare().then((plan) => ({ plan: (plan ?? null) as Plan | null })), limit]).catch(() => false as const)
      .then((r) => { window.clearTimeout(show); enter(r !== false, r === false ? null : r.plan) })
  }
  return { busy, loading, diving, diveImage, onDiveEnd: go, launch }
}
