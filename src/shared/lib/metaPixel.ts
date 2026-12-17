/* Meta Pixel (פייסבוק ואינסטגרם) — טעינה עצלה, מאובטחת, נטולת PII וכפופה להסכמת עוגיות (Opt-in).
   - מופעל רק אם הוגדר מזהה פיקסל תקין (ספרות בלבד) ב-VITE_META_PIXEL_ID או ב-META_PIXEL_ID בשרת (/api/config/public).
   - חסום באופן מוחלט במסכי תלמידים ובנגן השיעור (/class, /join, /student, /play) וכן בכל דפדפן שבו פעיל סשן תלמיד או חדר חי.
   - לא נטען ולא יורה שום בקשה אל connect.facebook.net לפני הסכמה מפורשת (Opt-in) של מבוגר/מורה.
   - best-effort מוחלט: חוסם פרסומות, אופליין או חוסר הגדרה לעולם לא זורקים שגיאה ולא מפריעים לחוויה. */

import { getStudentToken } from './studentSession'
import { getLiveRoomSession } from './liveRoomSession'

export type MetaStandardEvent =
  | 'PageView'
  | 'ViewContent'
  | 'CompleteRegistration'
  | 'InitiateCheckout'
  | 'Subscribe'
  | 'Purchase'

export type MarketingConsent = 'granted' | 'denied'

type FbqFn = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void
  queue?: unknown[][]
  push?: (...args: unknown[]) => void
  loaded?: boolean
  version?: string
}

declare global {
  interface Window {
    fbq?: FbqFn
    _fbq?: FbqFn
  }
}

const PIXEL_ID_RE = /^\d{5,25}$/
const STUDENT_PREFIXES = ['/class', '/join', '/student', '/play']
const CONSENT_KEY = 'holo_marketing_consent'
const GUEST_STUDENT_FLAG = 'holo_guest_student'

const consentListeners = new Set<() => void>()

export function normalizePixelId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const clean = raw.trim()
  return PIXEL_ID_RE.test(clean) ? clean : null
}

/* מסכי תלמידים ומסך המשחק מוחרגים תמיד ממעקב פרסומי */
export function isStudentRoute(pathname: string): boolean {
  return STUDENT_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + '/'))
}

/* זיהוי סשן תלמיד/חדר-חי פעיל בדפדפן — חוסם פיקסל גם אם תלמיד ניווט לעמוד הבית */
export function hasActiveStudentSession(): boolean {
  if (typeof window === 'undefined') return false
  try {
    if (getStudentToken()) return true
    if (getLiveRoomSession()) return true
    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(GUEST_STUDENT_FLAG) === '1') return true
  } catch { /* ignore */ }
  return false
}

export function getMarketingConsent(): MarketingConsent | null {
  if (typeof window === 'undefined') return null
  try {
    const v = localStorage.getItem(CONSENT_KEY)
    return v === 'granted' || v === 'denied' ? v : null
  } catch {
    return null
  }
}

export function setMarketingConsent(choice: MarketingConsent | null): void {
  if (typeof window === 'undefined') return
  try {
    if (choice === null) localStorage.removeItem(CONSENT_KEY)
    else localStorage.setItem(CONSENT_KEY, choice)
  } catch { /* ignore */ }
  consentListeners.forEach((cb) => cb())
  if (choice === 'granted') {
    lastPageViewPath = null
    trackMetaPageView(window.location.pathname)
  }
}

export function subscribeMarketingConsent(cb: () => void): () => void {
  consentListeners.add(cb)
  return () => { consentListeners.delete(cb) }
}

export function isMarketingTrackingAllowed(pathname: string): boolean {
  if (typeof window === 'undefined') return false
  if (isStudentRoute(pathname)) return false
  if (hasActiveStudentSession()) return false
  return getMarketingConsent() === 'granted'
}

let initializedId: string | null = null
let configPromise: Promise<string | null> | null = null
let lastPageViewPath: string | null = null

function installStubAndScript(pixelId: string): void {
  if (initializedId === pixelId) return
  initializedId = pixelId

  if (!window.fbq) {
    const fbq: FbqFn = function (...args: unknown[]) {
      if (fbq.callMethod) fbq.callMethod(...args)
      else (fbq.queue ??= []).push(args)
    }
    fbq.queue = []
    fbq.loaded = true
    fbq.version = '2.0'
    fbq.push = fbq
    window.fbq = fbq
    if (!window._fbq) window._fbq = fbq
  }

  if (!document.querySelector('script[data-meta-pixel="1"]')) {
    const s = document.createElement('script')
    s.async = true
    s.src = 'https://connect.facebook.net/en_US/fbevents.js'
    s.dataset.metaPixel = '1'
    document.head.appendChild(s)
  }

  window.fbq('init', pixelId)
}

export async function resolveMetaPixelId(): Promise<string | null> {
  const buildId = normalizePixelId(import.meta.env.VITE_META_PIXEL_ID)
  if (buildId) return buildId
  if (!configPromise) {
    configPromise = fetch('/api/config/public')
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { metaPixelId?: unknown } | null) => normalizePixelId(body?.metaPixelId))
      .catch(() => null)
  }
  return configPromise
}

export async function ensureMetaPixel(pathname: string): Promise<boolean> {
  try {
    if (!isMarketingTrackingAllowed(pathname)) return false
    const id = await resolveMetaPixelId()
    if (!id) return false
    installStubAndScript(id)
    return true
  } catch {
    return false
  }
}

export function trackMetaPageView(pathname: string): void {
  if (!isMarketingTrackingAllowed(pathname)) return
  if (lastPageViewPath === pathname) return
  lastPageViewPath = pathname
  void ensureMetaPixel(pathname).then((ready) => {
    if (!ready) return
    try { window.fbq?.('track', 'PageView') } catch { /* ignore */ }
  })
}

export function trackMetaEvent(event: Exclude<MetaStandardEvent, 'PageView'>, params?: Record<string, string | number | boolean>): void {
  if (typeof window === 'undefined' || !isMarketingTrackingAllowed(window.location.pathname)) return
  void ensureMetaPixel(window.location.pathname).then((ready) => {
    if (!ready) return
    try {
      if (params) window.fbq?.('track', event, params)
      else window.fbq?.('track', event)
    } catch { /* ignore */ }
  })
}

/* לאיפוס נקי בבדיקות יחידה בלבד */
export function _resetMetaPixelForTests(): void {
  initializedId = null
  configPromise = null
  lastPageViewPath = null
}
