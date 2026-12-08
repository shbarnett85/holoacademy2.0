/* כניסה חלקה לחלונות הכניסה (לבקשת המשתמש: בלי חיתוך) — חלון קוד הכיתה בעמוד הפתיחה וכל החלונות של EntryShell
   (מורים ומנהלים, הרשמה, שכחתי סיסמה, מי את/ה?, PIN). שכבת ההכהיה נכנסת בדהייה, והחלון בדהייה ועלייה קטנה (index.css: entry-in).
   רק כשחלון נפתח מעל הדף: מעבר בין שלבים בתוך הזרימה (מורים → הרשמה, קוד כיתה → מי את/ה?) מחליף רק את התוכן, ושכבת
   הכהיה שנדלקת מחדש הייתה מהבהבת. לכן כל חלון רושם כאן שהוא פתוח, וחלון שעולה כשאחר עדיין פתוח, או מיד אחרי שנסגר,
   לא נכנס שוב. */
let open = 0
let closedAt = -Infinity
/* כשנסגר מפורשות חזרה לבית (resetEntryFlow), הניקוי שרץ ב-unmount לא דורס את closedAt */
let skipCloseStamp = false
/* חלון שעולה בתוך הזמן הזה אחרי שאחר נסגר הוא המשך של אותה זרימה */
const SAME_FLOW_MS = 400

export function entryOpensFresh(): boolean {
  return open === 0 && performance.now() - closedAt > SAME_FLOW_MS
}
/* לקריאה מ-effect: נרשם כשהחלון עולה, ומחזיר את הניקוי לסגירה */
export function holdEntryOpen(): () => void {
  skipCloseStamp = false
  open++
  return () => {
    open = Math.max(0, open - 1)
    if (skipCloseStamp) {
      skipCloseStamp = false
      closedAt = -Infinity
    } else {
      closedAt = performance.now()
    }
  }
}
/* סגירה מפורשת (✕ / Escape / רקע) חזרה לדף הבית — הפתיחה הבאה היא תמיד כניסה חדשה */
export function resetEntryFlow(): void {
  skipCloseStamp = true
  closedAt = -Infinity
}
