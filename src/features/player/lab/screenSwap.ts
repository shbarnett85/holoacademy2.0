/* מעבר תזוזה בין המסכים שחולקים את אותו חדר (הספרייה): עמוד הפתיחה, הבית של התלמיד ומסך הפתיחה של שיעור.
   לבקשת המשתמש המעברים האלה הם החלפת ממשק ולא חיתוך ולא צלילה לפורטל, כי לא עוברים לחדר אחר:
   · תמונת הרקע (העולם כולו: הספרייה, הפורטל וד"ר הולו) זזה אל המקום שלה במסך החדש
   · הקונסולה של בחירת השיעור יורדת אל מחוץ למסך (בכניסה לשיעור) או עולה מלמטה (ביציאה ממנו)
   · הפס העליון משנה גובה, והבאנר התחתון של עמוד הפתיחה יורד או עולה; הטקסט שבפס מתחלף בהחלקה
   · החלון שבצד משנה גודל, והתוכן שלו מתחלף
   · ד"ר הולו מתחלף בדהייה, כחלק מהעולם
   כיוונים: 'in' (פנימה: עמוד הפתיחה ← הבית של התלמיד ← שיעור) ו-'back' (יציאה: אותה תנועה בכיוון ההפוך).
   המימוש: View Transitions של הדפדפן. לפני הניווט מסמנים את <html> ב-data-launch (הערך הוא הכיוון); הסגנון (index.css)
   נותן אז שמות לחלקים בשני המסכים, והדפדפן מצלם את המסך הישן, מחכה למסך החדש, ומנפיש כל חלק מהמקום הישן אל החדש.
   העולם הוא אותו אלמנט בכל המסכים (‎.lab-world, באותן קואורדינטות של תמונת הספרייה), ולכן הוא באמת זז ולא רק מתחלף.
   בדפדפן בלי View Transitions, בתנועה מופחתת ובעוצמה עדינה: אין מעבר, והקורא מנווט בעצמו. */

export type SwapDir = 'in' | 'back'

/* המסך החדש מוכן לצילום כשכל אלה כבר ב-DOM. מסכי הבחירה מסמנים data-home-ready כשהשיעורים שלהם נטענו:
   חלק שמופיע אחרי הצילום (הקונסולה, שמחכה לשיעורים) לא היה משתתף במעבר, והיה קופץ למקום בסופו */
function readyMarks(to: string): string[] | null {
  if (to.startsWith('/play/')) return ['.holo-scene-root [data-lab-stage] .lab-world', '.holo-scene-root .holo-hud-top']
  if (to === '/student') return ['[data-student-home][data-home-ready] .lab-world']
  if (to === '/') return ['[data-home-fit][data-home-ready] .lab-world']
  return null
}
/* הקוד של מסכי הבחירה נטען בנפרד (lazy): טוענים אותו לפני המעבר, כדי שהמסך הישן לא יעמוד קפוא בזמן ההורדה */
function warm(to: string): Promise<unknown> {
  if (to === '/student') return import('../StudentHome')
  if (to === '/') return import('../../home')
  return Promise.resolve()
}
const WARM_MAX_MS = 2500
/* הניווט של הראוטר אינו סינכרוני, ולכן מחכים שהמסך החדש ייבנה. לא יותר מזה: אחר כך המעבר ממשיך עם מה שיש */
const READY_MAX_MS = 1500
const POLL_MS = 16

type StartViewTransition = (update: () => Promise<void>) => { finished: Promise<void>; ready: Promise<void> }

function screenReady(marks: string[]): Promise<void> {
  return new Promise((resolve) => {
    const t0 = performance.now()
    const tick = () => {
      const built = marks.every((m) => !!document.querySelector(m))
      /* עוד סיבוב אחד אחרי שנבנה: המדידות של המסך (גובה הפס, מיקום העולם) נכתבות ב-layout effects */
      if (built || performance.now() - t0 > READY_MAX_MS) { window.setTimeout(resolve, built ? POLL_MS : 0); return }
      window.setTimeout(tick, POLL_MS)
    }
    tick()
  })
}

export const canSwapScreens = (to: string): boolean => {
  /* במובייל אופקי עם viewport מוקטן (width=1280, scale<1), View Transitions של כרום אנדרואיד
     מצלמות את המסך בקואורדינטות visual-viewport במקום layout-viewport — והמעבר קופץ/נחתך. */
  if (typeof document !== 'undefined' && document.documentElement.dataset.mobileMode === 'mobile-landscape') return false
  return readyMarks(to) !== null && typeof (document as unknown as { startViewTransition?: unknown }).startViewTransition === 'function'
}

/* מחליף את המסך עם המעבר. go: הניווט עצמו (נקרא פעם אחת, תמיד). מחזיר false כשאין מעבר, והקורא מנווט בעצמו */
export function swapScreens(go: () => void, to: string, dir: SwapDir = 'in'): boolean {
  const marks = readyMarks(to)
  if (!marks || !canSwapScreens(to)) return false
  const root = document.documentElement
  const clear = () => root.removeAttribute('data-launch')
  let went = false
  const goOnce = () => { if (!went) { went = true; go() } }
  const begin = () => {
    root.setAttribute('data-launch', dir)
    try {
      const start = (document as unknown as { startViewTransition: StartViewTransition }).startViewTransition.bind(document)
      const vt = start(async () => { goOnce(); await screenReady(marks) })
      /* המעבר לא התחיל (למשל שם כפול, או לשונית מוסתרת): המסך מתחלף בלי תנועה. בפיתוח הסיבה נכתבת לקונסול */
      vt.ready.catch((e: unknown) => { if (import.meta.env.DEV) console.warn('[swap] no transition:', e) })
      void vt.finished.then(clear, clear)
    } catch {
      clear()
      goOnce()
    }
  }
  const limit = new Promise<void>((resolve) => { window.setTimeout(resolve, WARM_MAX_MS) })
  void Promise.race([warm(to), limit]).catch(() => undefined).then(begin)
  return true
}
