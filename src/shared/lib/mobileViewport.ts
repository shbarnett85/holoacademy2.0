import { useSyncExternalStore } from 'react'

/* ── מובייל אופקי בלבד כגרסה מוקטנת של הדסקטופ ─────────────────────────────
   למה meta viewport ולא CSS transform: scale():
   · transform: scale() על body/#root שובר position: fixed (כל המודאלים), שובר
     100dvh, שובר getBoundingClientRect() (הפורטל וקווי ההתאמה), ושובר גלילה.
   · עדכון <meta name="viewport"> לרוחב דסקטופ מחושב (1280–1600px) עם scale מותאם
     גורם למנוע הרינדור של הדפדפן (iOS Safari, Android Chrome, Instagram WebView)
     להקטין את גרסת הדסקטופ המלאה בצורה חלקה ומקורית, תוך שמירה על pinch-zoom,
     מודאלים וגלילה טבעיים — ומבטל אוטומטית את ה-media queries של מסכים צרים (<1100px).

   במצב אנכי (portrait) במכשיר מגע (טלפון / טאבלט):
   · מחזירים viewport ל-device-width כדי ש-RotateGate ("סובבו למצב אופקי") יוצג חד
     ובגודל טבעי, ולא מפעילים את הדסקטופ עד שהמשתמש מסובב לרוחב. */

export type MobileMode = 'desktop' | 'mobile-portrait' | 'mobile-landscape'

export interface ViewportEnv {
  screenWidth: number
  screenHeight: number
  isPortrait: boolean
  isCoarsePointer: boolean
}

export interface ViewportPlan {
  mode: MobileMode
  targetWidth?: number
  scale?: number
  content: string
}

export const DEFAULT_VIEWPORT_CONTENT = 'width=device-width, initial-scale=1.0, viewport-fit=cover'

/* טלפון או טאבלט שבהם אצבע היא אמצעי ההצבעה הראשי (pointer: coarse).
   מחשבים ניידים עם מסך מגע (Windows touchscreen) הם pointer: fine ולכן לא מושפעים. */
export function isMobileTouchEnv(env: ViewportEnv): boolean {
  if (!env.isCoarsePointer) return false
  const shortSide = Math.min(env.screenWidth, env.screenHeight)
  const longSide = Math.max(env.screenWidth, env.screenHeight)
  if (shortSide <= 0 || longSide <= 0) return false
  /* טלפונים (320-540) וטאבלטים עד iPad 11" שרוחבם האופקי קטן מרוחב דסקטופ מלא */
  return shortSide <= 900 && longSide < 1280
}

/* חישוב רוחב הדסקטופ הווירטואלי במצב אופקי:
   · לפחות 1280px (מעל סף ה-1099px של כל ה-media queries של מסך צר).
   · יחס גובה אפקטיבי של לפחות 700px כך שעמוד הבית (min-height: 600px), השיעור
     והמודאלים נכנסים בשלמותם במסך אופקי של טלפון (2.16:1 -> ~1512×700). */
export function desktopViewportWidth(landscapeW: number, landscapeH: number): number {
  const aspect = landscapeH > 0 ? landscapeW / landscapeH : 16 / 9
  return Math.max(1280, Math.min(1600, Math.round(700 * aspect)))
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
  const landscapeW = Math.max(env.screenWidth, env.screenHeight)
  const landscapeH = Math.min(env.screenWidth, env.screenHeight)
  const targetWidth = desktopViewportWidth(landscapeW, landscapeH)
  const scale = Math.round((landscapeW / targetWidth) * 1000) / 1000
  return {
    mode: 'mobile-landscape',
    targetWidth,
    scale,
    content: `width=${targetWidth}, initial-scale=${scale}, minimum-scale=${scale}, maximum-scale=3, viewport-fit=cover`,
  }
}

function readBrowserEnv(): ViewportEnv {
  if (typeof window === 'undefined') {
    return { screenWidth: 1440, screenHeight: 900, isPortrait: false, isCoarsePointer: false }
  }
  const isCoarsePointer = window.matchMedia?.('(pointer: coarse)').matches ?? false
  const isPortrait = window.matchMedia?.('(orientation: portrait)').matches ?? (window.innerHeight > window.innerWidth)
  /* screen.width/height תמיד נשארים במימדי המכשיר הפיזיים (גם אחרי ששינינו meta viewport),
     ולכן min/max שלהם יציב הן ב-iOS (שלא מחליף width/height בסיבוב) והן ב-Android. */
  const sw = window.screen?.width || window.innerWidth
  const sh = window.screen?.height || window.innerHeight
  return { screenWidth: sw, screenHeight: sh, isPortrait, isCoarsePointer }
}

let currentMode: MobileMode = 'desktop'
let lastContent = ''
const listeners = new Set<() => void>()

export function syncMobileViewport(): MobileMode {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 'desktop'
  const plan = computeViewportPlan(readBrowserEnv())

  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')
  if (meta && plan.content !== lastContent) {
    meta.setAttribute('content', plan.content)
    lastContent = plan.content
  }
  document.documentElement.dataset.mobileMode = plan.mode

  if (plan.mode !== currentMode) {
    currentMode = plan.mode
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
    /* ב-iOS Safari חלק מהמידות מתעדכנות רק פריים אחרי orientationchange */
    window.setTimeout(onUpdate, 120)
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
