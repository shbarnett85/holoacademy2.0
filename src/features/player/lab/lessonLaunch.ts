/* "שגר אותי!": המעבר ממסך בחירת השיעורים (עמוד הפתיחה, הבית של התלמיד) אל מסך הפתיחה של השיעור.
   לבקשת המשתמש זו החלפת ממשק ולא צלילה לפורטל, כי לא עוברים לחדר אחר: שני המסכים הם אותה ספרייה.
   · תמונת הרקע (העולם כולו: הספרייה, הפורטל וד"ר הולו) זזה אל המקום שלה במסך הפתיחה
   · הקונסולה של בחירת השיעור יורדת אל מחוץ למסך
   · הפס העליון גדל או קטן לגובה של הפס שבשיעור, והבאנר התחתון יורד; הטקסט שבפס מתחלף בהחלקה
   · החלון שבצד משנה גודל, והתוכן שלו מתחלף
   · ד"ר הולו מתחלף לזה של מסך הפתיחה (דהייה, כחלק מהעולם)
   המימוש: View Transitions של הדפדפן. לפני הניווט מסמנים את <html> ב-data-launch; הסגנון (index.css) נותן אז שמות
   לחלקים בשני המסכים, והדפדפן מצלם את המסך הישן, מחכה למסך החדש, ומנפיש כל חלק מהמקום הישן אל החדש. העולם הוא אותו
   אלמנט בשני המסכים (‎.lab-world, באותן קואורדינטות של תמונת הספרייה), ולכן הוא באמת זז ולא רק מתחלף.
   בדפדפן בלי View Transitions, בתנועה מופחתת ובעוצמה עדינה: ניווט מיד, בלי מעבר. */

/* מסך הפתיחה מוכן לצילום: העולם של הבמה והפס העליון של השיעור כבר ב-DOM */
const OPENING_READY = '.holo-scene-root [data-lab-stage] .lab-world'
const HUD_READY = '.holo-scene-root .holo-hud-top'
/* הניווט של הראוטר אינו סינכרוני, ולכן מחכים שהמסך החדש ייבנה. לא יותר מזה: אחר כך המעבר ממשיך עם מה שיש */
const READY_MAX_MS = 1500
const POLL_MS = 16

type StartViewTransition = (update: () => Promise<void>) => { finished: Promise<void>; ready: Promise<void> }

function openingReady(): Promise<void> {
  return new Promise((resolve) => {
    const t0 = performance.now()
    const tick = () => {
      const built = !!document.querySelector(OPENING_READY) && !!document.querySelector(HUD_READY)
      /* עוד סיבוב אחד אחרי שנבנה: המדידות של המסך (גובה הפס, מיקום העולם) נכתבות ב-layout effects */
      if (built || performance.now() - t0 > READY_MAX_MS) { window.setTimeout(resolve, built ? POLL_MS : 0); return }
      window.setTimeout(tick, POLL_MS)
    }
    tick()
  })
}

export const canSwapScreens = (): boolean => typeof (document as unknown as { startViewTransition?: unknown }).startViewTransition === 'function'

/* מחליף את המסך עם המעבר. go: הניווט עצמו (נקרא פעם אחת, תמיד). מחזיר false כשאין מעבר, והקורא מנווט בעצמו */
export function swapScreens(go: () => void): boolean {
  if (!canSwapScreens()) return false
  const root = document.documentElement
  const clear = () => root.removeAttribute('data-launch')
  let went = false
  const goOnce = () => { if (!went) { went = true; go() } }
  root.setAttribute('data-launch', '')
  try {
    const start = (document as unknown as { startViewTransition: StartViewTransition }).startViewTransition.bind(document)
    const vt = start(async () => { goOnce(); await openingReady() })
    /* המעבר לא התחיל (למשל שם כפול, או לשונית מוסתרת): המסך מתחלף בלי תנועה. בפיתוח הסיבה נכתבת לקונסול */
    vt.ready.catch((e: unknown) => { if (import.meta.env.DEV) console.warn('[launch] no transition:', e) })
    void vt.finished.then(clear, clear)
  } catch {
    clear()
    goOnce()
  }
  return true
}
