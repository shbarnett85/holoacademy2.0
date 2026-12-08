/* wrapper מרכזי ל-fetch של קריאות הצוות — מצרף אוטומטית את ה-Bearer token.
   אם הטוקן פג (או עומד לפוג), מרענן אוטומטית דרך /api/auth/refresh לפני שמנתק את ה-session. */
import { getSession, getToken, isTokenExpiringSoon, refreshStaffSession, setSession } from './staffSession'

export async function apiFetch(path: string, options: RequestInit = {}): Promise<Response> {
  let token = getToken()
  if ((!token || isTokenExpiringSoon(60)) && getSession()?.refresh_token) {
    token = (await refreshStaffSession()) ?? token
  }
  const makeHeaders = (t: string | null) => {
    const headers = new Headers(options.headers)
    if (t) headers.set('Authorization', `Bearer ${t}`)
    if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
    return headers
  }

  let res = await fetch(path, { ...options, headers: makeHeaders(token) })
  if (res.status === 401 && getSession()?.refresh_token) {
    const fresh = await refreshStaffSession()
    if (fresh) {
      res = await fetch(path, { ...options, headers: makeHeaders(fresh) })
    }
  }
  if (res.status === 401) setSession(null)
  return res
}

/* שגיאת API: ההודעה מהשרת + קוד מכונה אופציונלי (למשל EMAIL_NOT_CONFIRMED) שהמסכים יכולים להסתעף לפיו */
export class ApiError extends Error {
  code?: string
  status?: number
  constructor(message: string, code?: string, status?: number) {
    super(message)
    this.code = code
    this.status = status
  }
}

/* מחזיר JSON; זורק ApiError (תת-מחלקה של Error) עם הודעת השרת אם הקריאה נכשלה */
export async function apiJson<T = unknown>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await apiFetch(path, options)
  const body = (await res.json().catch(() => null)) as { error?: string; code?: string } | null
  if (!res.ok) throw new ApiError(body?.error ?? 'שגיאה בלתי צפויה', body?.code, res.status)
  return body as T
}
