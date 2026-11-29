import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useGameFeel } from '../gameFeel/engine'
import { swapScreens } from './lessonLaunch'

/* ההכנה שלפני הכניסה (טעינת השיעור) לא מעכבת אותה יותר מזה: אחר כך נכנסים, והנגן טוען בעצמו */
const PREPARE_MAX_MS = 9000
/* הכיתוב "טוען" מופיע רק אם ההכנה נמשכת יותר מזה, כדי שלא יהבהב כשהיא מיידית */
const LOADING_SHOW_MS = 160
/* כניסה לשיעור ממסך בחירת השיעורים: קודם ההכנה (טעינת השיעור, עם הכיתוב "טוען" על הפורטל), ואז החלפת הממשק אל מסך
   הפתיחה של השיעור (lessonLaunch). בלי תנועה (תנועה מופחתת, עוצמה עדינה), וכשההכנה לא הצליחה (אז הנגן מציג מסך טעינה
   משלו, ואין למה לעבור): ניווט מיד.
   busy: הכניסה התחילה (לחיצה נוספת לא עושה כלום). loading: להציג "טוען"; נשאר דולק עד שהמסך מתחלף, כדי שהכיתוב הרגיל
   לא יחזור לרגע לפני המעבר */
export function useLessonLaunch(): { busy: boolean; loading: boolean; launch: (to: string, prepare?: () => Promise<unknown>) => void } {
  const navigate = useNavigate()
  const feel = useGameFeel()
  const moving = !feel.reduced && feel.level !== 'gentle'
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)
  const target = useRef<string | null>(null)
  const launch = (to: string, prepare?: () => Promise<unknown>) => {
    if (target.current) return
    target.current = to
    setBusy(true)
    const go = () => navigate(to)
    const enter = (prepared: boolean) => { if (!(prepared && moving && swapScreens(go))) go() }
    if (!prepare) { enter(false); return }
    const show = window.setTimeout(() => setLoading(true), LOADING_SHOW_MS)
    const limit = new Promise<boolean>((resolve) => { window.setTimeout(() => resolve(false), PREPARE_MAX_MS) })
    void Promise.race([prepare().then(() => true), limit]).catch(() => false).then((prepared) => { window.clearTimeout(show); enter(prepared) })
  }
  return { busy, loading, launch }
}
