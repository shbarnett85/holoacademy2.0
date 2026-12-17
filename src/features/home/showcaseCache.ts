/* מטמון וטעינה מוקדמת לשיעורי חלון הראווה בפורטל:
   1. זיכרון מודול (אפס קפיצות במעבר בין דף הבית למסכי כניסה צפים).
   2. נתונים שהוזרקו ע"י השרת ב-<script id="holo-showcase-data" type="application/json"> (0ms בכניסה ראשונה).
   3. localStorage ל-30 דקות (0ms בכניסות חוזרות / dev) עם רענון שקט ברקע.
   4. prefetch מוקדם מ-main.tsx עוד לפני ש-home.js נטען + טעינה מיידית של התמונה הראשונה עם crossOrigin="anonymous". */

export interface ShowcaseQuest {
  id: string
  title: string
  subject: string | null
  gradeMin: number | null
  gradeMax: number | null
  sceneCount: number
  thumbUrl: string | null
  hasNarration?: boolean
}

const STORAGE_KEY = 'holo_showcase_v1'
const STORAGE_TTL_MS = 30 * 60_000
const HOME_OVERLAY_RE = /^\/(?:$|staff\/(?:login|signup|forgot|reset)\/?$|join(?:\/[^/]+)?\/?$|class\/[^/]+\/?$)/

let memoryCache: ShowcaseQuest[] | null = null
let fromFreshServer = false
let inFlight: Promise<ShowcaseQuest[]> | null = null
const preloadedImages = new Set<string>()

function sanitize(raw: unknown): ShowcaseQuest[] {
  if (!Array.isArray(raw)) return []
  return (raw as ShowcaseQuest[])
    .filter((q) => q && typeof q.id === 'string' && typeof q.title === 'string' && typeof q.thumbUrl === 'string' && q.thumbUrl.length > 0)
    .slice(0, 8)
}

export function warmPortalImage(url: string | null | undefined, highPriority = false): void {
  if (!url || typeof Image === 'undefined' || preloadedImages.has(url)) return
  preloadedImages.add(url)
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.decoding = 'async'
  if (highPriority) {
    try { (img as HTMLImageElement & { fetchPriority?: string }).fetchPriority = 'high' } catch { /* ignore */ }
  }
  img.src = url
}

function readServerBootstrap(): ShowcaseQuest[] | null {
  if (typeof document === 'undefined') return null
  const el = document.getElementById('holo-showcase-data')
  if (!el?.textContent) return null
  try {
    const parsed = JSON.parse(el.textContent) as { quests?: unknown }
    const list = sanitize(parsed?.quests)
    return list.length > 0 ? list : null
  } catch {
    return null
  }
}

function readStorage(): ShowcaseQuest[] | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { at?: number; quests?: unknown }
    if (!parsed?.at || Date.now() - parsed.at > STORAGE_TTL_MS) return null
    const list = sanitize(parsed.quests)
    return list.length > 0 ? list : null
  } catch {
    return null
  }
}

function writeStorage(quests: ShowcaseQuest[]): void {
  if (typeof window === 'undefined' || quests.length === 0) return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ at: Date.now(), quests }))
  } catch { /* quota / private mode */ }
}

/* קריאה סינכרונית ראשונית ל-useState בדף הבית */
export function readInitialShowcase(): { quests: ShowcaseQuest[] | null; needsRevalidate: boolean } {
  if (memoryCache) return { quests: memoryCache, needsRevalidate: false }
  const boot = readServerBootstrap()
  if (boot) {
    memoryCache = boot
    fromFreshServer = true
    writeStorage(boot)
    warmPortalImage(boot[0]?.thumbUrl, true)
    return { quests: boot, needsRevalidate: false }
  }
  const stored = readStorage()
  if (stored) {
    memoryCache = stored
    warmPortalImage(stored[0]?.thumbUrl, true)
    return { quests: stored, needsRevalidate: true }
  }
  return { quests: null, needsRevalidate: true }
}

export function fetchShowcase(): Promise<ShowcaseQuest[]> {
  if (fromFreshServer && memoryCache) return Promise.resolve(memoryCache)
  if (inFlight) return inFlight
  inFlight = fetch('/api/quests/showcase')
    .then((res) => (res.ok ? res.json() : { quests: [] }))
    .then((body: { quests?: unknown }) => {
      const list = sanitize(body.quests)
      if (list.length > 0 || !memoryCache) {
        memoryCache = list
        writeStorage(list)
        warmPortalImage(list[0]?.thumbUrl, true)
      }
      return memoryCache ?? []
    })
    .catch(() => memoryCache ?? [])
    .finally(() => { inFlight = null })
  return inFlight
}

/* נקרא מ-main.tsx עוד לפני ש-Home (lazy) מסיים להיטען — מתחיל הורדת נתונים ותמונה ראשונה מיד */
export function prefetchShowcaseIfHome(): void {
  if (typeof window === 'undefined') return
  if (!HOME_OVERLAY_RE.test(window.location.pathname)) return
  const init = readInitialShowcase()
  if (init.quests?.[0]?.thumbUrl) warmPortalImage(init.quests[0].thumbUrl, true)
  if (init.needsRevalidate) void fetchShowcase()
}
