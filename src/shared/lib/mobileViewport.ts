import { useSyncExternalStore } from 'react'

/* ── מובייל אופקי בלבד כגרסה מוקטנת של הדסקטופ ─────────────────────────────
   למה meta viewport ולא CSS transform: scale():
   · transform: scale() על body/#root שובר position: fixed (כל המודאלים), שובר
     100dvh, שובר getBoundingClientRect() (הפורטל וקווי ההתאמה), ושובר גלילה.
   · עדכון <meta name="viewport"> לרוחב דסקטופ (1280px) עם scale שמחושב לפי
     הרוחב הפנוי האמיתי של חלון הדפדפן (visualViewport.width * scale, ולא
     screen.width שכולל את פס הניווט וחור המצלמה באנדרואיד!) גורם לדפדפן להקטין
     את גרסת הדסקטופ המלאה בדיוק מקצה לקצה בלי שום חיתוך בצד ימין.

   במצב אנכי (portrait) במכשיר מגע (טלפון / טאבלט):
   · מחזירים viewport ל-device-width כדי ש-RotateGate ("סובבו למצב אופקי") יוצג חד
     ובגודל טבעי. */

export type MobileMode = 'desktop' | 'mobile-portrait' | 'mobile-landscape'

export interface ViewportEnv {
  screenWidth: number
  screenHeight: number
  /* הרוחב הפנוי האמיתי של חלון הדפדפן בפיקסלים של המכשיר (בלי פס ניווט/מגרעת) */
  usableWidth: number
  isPortrait: boolean
  isCoarsePointer: boolean
}

export interface ViewportPlan {
  mode: MobileMode
  targetWidth?: number
  scale?: number
  content: string
}

export const DESKTOP_TARGET_WIDTH = 1280
export const DEFAULT_VIEWPORT_CONTENT = 'width=device-width, initial-scale=1.0'

/* טלפון או טאבלט שבהם אצבע היא אמצעי ההצבעה הראשי (pointer: coarse).
   מחשבים ניידים עם מסך מגע (Windows touchscreen) הם pointer: fine ולכן לא מושפעים. */
export function isMobileTouchEnv(env: ViewportEnv): boolean {
  if (!env.isCoarsePointer) return false
  const shortSide = Math.min(env.screenWidth, env.screenHeight)
  const longSide = Math.max(env.screenWidth, env.screenHeight)
  if (shortSide <= 0 || longSide <= 0) return false
  return shortSide <= 900 && longSide < DESKTOP_TARGET_WIDTH
}

export function computeViewportPlan(env: ViewportEnv): ViewportPlan {
  if (!isMobileTouchEnv(env)) {
    return { mode: 'desktop', content: DEFAULT_VIEWPORT_CONTENT }
  }
  if (env.isPortrait) {
    return {
      mode: 'mobile-portrait',
      content: DEFAULT_VIEWPORT_CONTENT,
    }
  }
  const maxPossibleW = Math.max(env.screenWidth, env.screenHeight)
  const shortSide = Math.min(env.screenWidth, env.screenHeight)
  /* משתמשים תמיד ברוחב השימושי האמיתי (בלי פס הניווט/מגרעת באנדרואיד) ומעגלים כלפי מטה
     כדי שהעמוד לעולם לא יגלוש אף פיקסל אחד מעבר לקצה הימני.
     אם ברגע הסיבוב visualViewport עדיין מדווח על רוחב האורך (<= shortSide), ממתינים לרוחב האופקי. */
  const usableW = env.usableWidth > shortSide
    ? Math.min(env.usableWidth, maxPossibleW)
    : maxPossibleW
  const targetWidth = DESKTOP_TARGET_WIDTH
  const scale = Math.max(0.25, Math.floor((usableW / targetWidth) * 1000) / 1000)
  return {
    mode: 'mobile-landscape',
    targetWidth,
    scale,
    /* בלי viewport-fit=cover ובלי לנעול minimum-scale ל-scale: כך אנדרואיד לעולם לא דוחף
       את צד ימין מאחורי פס הניווט או המגרעת, ויכול להתאים את הדף במלואו לחלון הפנוי */
    content: `width=${targetWidth}, initial-scale=${scale}, minimum-scale=0.25, maximum-scale=3`,
  }
}

function readBrowserEnv(): ViewportEnv {
  if (typeof window === 'undefined') {
    return { screenWidth: 1440, screenHeight: 900, usableWidth: 1440, isPortrait: false, isCoarsePointer: false }
  }
  const isCoarsePointer = window.matchMedia?.('(pointer: coarse)').matches ?? false
  const isPortrait = window.matchMedia?.('(orientation: portrait)').matches ?? (window.innerHeight > window.innerWidth)
  const sw = window.screen?.width || window.innerWidth
  const sh = window.screen?.height || window.innerHeight
  /* visualViewport.width * visualViewport.scale מחזיר את רוחב החלון הפנוי האמיתי (בפיקסלים של
     המכשיר, אחרי קיזוז פס הניווט והמגרעת) גם אחרי ש-meta viewport כבר הוגדר ל-1280px */
  const vv = window.visualViewport
  const usableWidth = vv && vv.width > 0 && vv.scale > 0
    ? Math.floor(vv.width * vv.scale)
    : window.innerWidth
  return { screenWidth: sw, screenHeight: sh, usableWidth, isPortrait, isCoarsePointer }
}

let currentMode: MobileMode = 'desktop'
let lastContent = ''
let appliedLandscapeW: number | null = null
const listeners = new Set<() => void>()

/* סף שינוי מינימלי ברוחב הפנוי לפני כתיבה מחדש של meta viewport במצב אופקי —
   מונע לולאת resize באנדרואיד בגלל עיגול של 1–2px ב-visualViewport.width * scale */
export const LANDSCAPE_JITTER_PX = 48

export function shouldSkipLandscapeUpdate(prevMode: MobileMode, nextMode: MobileMode, prevW: number | null, nextW: number): boolean {
  return prevMode === 'mobile-landscape' && nextMode === 'mobile-landscape' && prevW !== null && Math.abs(nextW - prevW) < LANDSCAPE_JITTER_PX
}

export function syncMobileViewport(): MobileMode {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 'desktop'
  const env = readBrowserEnv()
  const plan = computeViewportPlan(env)

  if (shouldSkipLandscapeUpdate(currentMode, plan.mode, appliedLandscapeW, env.usableWidth)) {
    return currentMode
  }

  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')
  if (meta && plan.content !== lastContent) {
    meta.setAttribute('content', plan.content)
    lastContent = plan.content
  }
  appliedLandscapeW = plan.mode === 'mobile-landscape' ? env.usableWidth : null
  document.documentElement.dataset.mobileMode = plan.mode

  if (plan.mode !== currentMode) {
    currentMode = plan.mode
    if (plan.mode === 'mobile-landscape') {
      /* מאפס היסט גלילה אופקי ב-RTL אחרי סיבוב */
      try { window.scrollTo(0, 0) } catch { /* ignore */ }
    }
    listeners.forEach((fn) => fn())
  }
  return currentMode
}

let installed = false
function ensureListeners() {
  if (installed || typeof window === 'undefined') return
  installed = true
  syncMobileViewport()
  const onUpdate = () => { syncMobileViewport() }
  window.addEventListener('resize', onUpdate)
  window.addEventListener('orientationchange', () => {
    onUpdate()
    /* אחרי סיבוב ב-Android/iOS מידות ה-visualViewport מתייצבות רק ~150-300ms מאוחר יותר */
    window.setTimeout(onUpdate, 150)
    window.setTimeout(onUpdate, 350)
  })
  const mq = window.matchMedia?.('(orientation: portrait)')
  if (mq) {
    if (mq.addEventListener) mq.addEventListener('change', onUpdate)
    else mq.addListener(onUpdate)
  }
}

function subscribe(cb: () => void): () => void {
  ensureListeners()
  listeners.add(cb)
  return () => { listeners.delete(cb) }
}

export function useMobileMode(): MobileMode {
  return useSyncExternalStore(
    subscribe,
    () => {
      ensureListeners()
      return currentMode
    },
    () => 'desktop',
  )
}
