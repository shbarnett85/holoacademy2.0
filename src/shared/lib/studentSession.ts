/* ── ניהול סשן תלמיד חוצה-לשוניות (כולל קישורי וואטסאפ אל /play/:id) ─────────
   בעבר הטוקן נשמר ב-sessionStorage בלבד, ולכן קישור שהמורה שלח בוואטסאפ נפתח
   בלשונית חדשה בלי זהות תלמיד והמורה ראה "לא התחיל".
   שמירה מקבילה ב-localStorage עם בדיקת תפוגת JWT (12 שעות) משמרת את זהות התלמיד
   בין לשוניות, ועדיין מנקה אוטומטית טוקנים שפגו ומכבדת יציאה מפורשת ומצב אורח. */

const TOKEN_KEY = 'holo_token'
const NAME_KEY = 'holo_student_name'
const GUEST_FLAG = 'holo_guest_student'

function safeSession(): Storage | null {
  try { return typeof sessionStorage !== 'undefined' ? sessionStorage : null } catch { return null }
}
function safeLocal(): Storage | null {
  try { return typeof localStorage !== 'undefined' ? localStorage : null } catch { return null }
}

export function isStudentTokenExpired(token: string): boolean {
  try {
    const part = token.split('.')[1]
    if (!part) return false
    const payload = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: number }
    return typeof payload.exp === 'number' && payload.exp * 1000 < Date.now()
  } catch {
    return false
  }
}

export function saveStudentSession(token: string, name: string): void {
  const s = safeSession()
  const l = safeLocal()
  try {
    s?.removeItem(GUEST_FLAG)
    s?.setItem(TOKEN_KEY, token)
    s?.setItem(NAME_KEY, name)
  } catch { /* ignore */ }
  try {
    l?.setItem(TOKEN_KEY, token)
    l?.setItem(NAME_KEY, name)
  } catch { /* ignore */ }
}

export function getStudentToken(): string | null {
  const s = safeSession()
  /* תלמיד אורח מפורש בלשונית הזאת לא מושך טוקן ישן מ-localStorage */
  if (s?.getItem(GUEST_FLAG) === '1' && !s.getItem(TOKEN_KEY)) return null

  const tabToken = s?.getItem(TOKEN_KEY) ?? null
  if (tabToken) {
    if (isStudentTokenExpired(tabToken)) {
      clearStudentSession()
      return null
    }
    return tabToken
  }

  const l = safeLocal()
  const persisted = l?.getItem(TOKEN_KEY) ?? null
  if (!persisted) return null
  if (isStudentTokenExpired(persisted)) {
    clearStudentSession()
    return null
  }
  /* הידרציה ללשונית החדשה (למשל פתיחת קישור וואטסאפ) */
  try {
    s?.setItem(TOKEN_KEY, persisted)
    const persistedName = l?.getItem(NAME_KEY)
    if (persistedName) s?.setItem(NAME_KEY, persistedName)
  } catch { /* ignore */ }
  return persisted
}

export function getStudentName(): string | null {
  const s = safeSession()
  const tabName = s?.getItem(NAME_KEY) ?? null
  if (tabName) return tabName
  /* אם יש טוקן תקף מ-localStorage, מאחזר גם את השם */
  if (getStudentToken()) {
    return safeSession()?.getItem(NAME_KEY) ?? safeLocal()?.getItem(NAME_KEY) ?? null
  }
  return null
}

export function clearStudentSession(): void {
  try {
    safeSession()?.removeItem(TOKEN_KEY)
    safeSession()?.removeItem(NAME_KEY)
  } catch { /* ignore */ }
  try {
    safeLocal()?.removeItem(TOKEN_KEY)
    safeLocal()?.removeItem(NAME_KEY)
  } catch { /* ignore */ }
}
