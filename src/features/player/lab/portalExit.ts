/* יציאה מאמצע שיעור אל מסך בחירת השיעורים (לבקשת המשתמש): מי שנמצא בעמודי השיעור נמצא בתוך העולם שמעבר לפורטל,
   ולכן היציאה היא יציאה מהפורטל, כמו במעבר אל מסך הסיכום: חלקיקי חור התולעת, המסך מתכסה, ומסך הבחירה נפתח מתוך
   הפורטל, כשהמצלמה נסוגה ממנו. (יציאה ממסך הפתיחה וממסך הסיכום, שהם כבר בספרייה, היא מעבר תזוזה: screenSwap.)
   הנגן מסמן כאן את היציאה רגע לפני הניווט, ומסך הבחירה (PortalHero) קורא את הסימון כשהוא עולה. */

export interface PortalExit { questId?: string }

/* הסימון תקף לזמן קצר: רק למסך שעולה מיד אחרי הניווט */
const FRESH_MS = 5000
let armed: (PortalExit & { at: number }) | null = null

export function armPortalExit(questId?: string): void { armed = { questId, at: Date.now() } }
/* לא נמחק בקריאה (React קורא לאתחול פעמיים בפיתוח, והמסך והבמה שלו קוראים שניהם); המסך מוחק אחרי שעלה */
export function pendingPortalExit(): PortalExit | null { return armed && Date.now() - armed.at < FRESH_MS ? armed : null }
export function clearPortalExit(): void { armed = null }

/* המסכים שיש בהם פורטל לצאת ממנו */
export const hasPortal = (to: string): boolean => to === '/' || to === '/student'
/* הקוד של מסך הבחירה נטען בנפרד: טוענים אותו בזמן החלקיקים, כדי שהמסך יעלה מיד כשהכיסוי נסגר */
export function warmPortalScreen(to: string): Promise<unknown> {
  if (to === '/student') return import('../StudentHome')
  if (to === '/') return import('../../home')
  return Promise.resolve()
}
