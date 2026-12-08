/* ניהול ה-session של צוות (מורה/מנהל) — Supabase session ב-localStorage.
   חיצוני ל-React (external store) כדי שכל הקומפוננטות יסונכרנו. */

export type StaffRole = 'teacher' | 'admin' | 'municipal_admin' | 'super_admin'

export interface StaffProfile {
  userId: string
  name: string
  role: StaffRole
  schoolId: string | null
  email: string
  /* הרשאת שיתוף — תצוגה בלבד (האכיפה בשרת). חסר/true = מותר */
  canShare?: boolean
  /* מורה אורח (חשבון הדגמה) — מוגדר ע"י guest-login; פעולות ציבוריות (שיתוף) מנוטרלות */
  isGuest?: boolean
}

export interface StaffSession {
  access_token: string
  refresh_token: string
  expires_at?: number /* unix seconds */
  staff: StaffProfile
}

const KEY = 'holo_staff_session'

function load(): StaffSession | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const s = JSON.parse(raw) as StaffSession
    /* session פגום/בפורמט ישן (חסר token או staff) → התנתקות נקייה, לא קריסה ל-ErrorBoundary */
    if (!s?.access_token || !s.staff?.role) {
      localStorage.removeItem(KEY)
      return null
    }
    if (s.expires_at && s.expires_at * 1000 < Date.now() && !s.refresh_token) {
      localStorage.removeItem(KEY)
      return null
    }
    return s
  } catch {
    return null
  }
}

let current: StaffSession | null = load()
const listeners = new Set<() => void>()
let refreshing: Promise<string | null> | null = null

export function getSession(): StaffSession | null {
  return current
}

export function setSession(session: StaffSession | null): void {
  current = session
  try {
    if (session) localStorage.setItem(KEY, JSON.stringify(session))
    else localStorage.removeItem(KEY)
  } catch {
    /* localStorage לא זמין — נשמר בזיכרון בלבד */
  }
  for (const l of listeners) l()
}

export function isTokenExpiringSoon(bufferSec = 60): boolean {
  const s = current
  if (!s?.expires_at) return false
  return s.expires_at * 1000 < Date.now() + bufferSec * 1000
}

export function getToken(): string | null {
  const s = current
  if (!s) return null
  if (s.expires_at && s.expires_at * 1000 < Date.now()) return null
  return s.access_token
}

/* רענון אוטומטי של access_token באמצעות refresh_token — קריאות מקבילות חולקות אותה הבטחה כדי לא לשרוף token rotated */
export async function refreshStaffSession(): Promise<string | null> {
  const s = current
  if (!s?.refresh_token) return null
  if (refreshing) return refreshing
  const usedRefresh = s.refresh_token
  refreshing = (async () => {
    try {
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: usedRefresh }),
      })
      if (!res.ok) {
        /* 401/403 — הרענון פג או החשבון הושבת; מנתקים רק אם ה-session לא התחלף בינתיים */
        if ((res.status === 401 || res.status === 403) && current?.refresh_token === usedRefresh) {
          setSession(null)
        }
        return null
      }
      const next = (await res.json()) as { access_token?: string; refresh_token?: string; expires_at?: number }
      if (!next.access_token || !current || current.refresh_token !== usedRefresh) return null
      setSession({
        ...current,
        access_token: next.access_token,
        refresh_token: next.refresh_token ?? current.refresh_token,
        expires_at: next.expires_at ?? current.expires_at,
      })
      return next.access_token
    } catch {
      /* תקלת רשת זמנית — לא מוחקים את ההתחברות */
      return null
    } finally {
      refreshing = null
    }
  })()
  return refreshing
}

/* אם נטען session שפג בזמן שהלשונית הייתה פתוחה/סגורה — מרעננים ברקע מיד */
if (typeof window !== 'undefined' && typeof fetch === 'function' && current?.refresh_token && isTokenExpiringSoon(60)) {
  void refreshStaffSession()
}

export function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}
