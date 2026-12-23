/* הבמה הקבועה של מסכי הפתיחה והסיכום. בכל שיעור משתנים רק מה שרואים בפורטל ומצב הרוח של ד"ר הולו.
   הרקע לפי המסך (labComposition.stageFor): בפתיחה "ספריית השרתים" הבהירה, וידאו בלולאה מעל תמונה קבועה
   (בעוצמה עדינה, בתנועה מופחתת ובמחשב חלש: התמונה בלבד); בסיכום המעבדה הכהה.
   הכול יושב בעולם אחד בקואורדינטות של תמונת המעבדה, עם טרנספורמציה אחת, ולכן נשאר מיושר בכל גודל מסך.
   · הפורטל: מסכה לפי הצורה, והתמונה של השיעור כהולוגרמה כחלחלה עם ריצוד עדין (PortalHologram), טבעת אור תכלת וזוהר סביבה,
     והשתקפות ברצפה. בסיפור שנסגר הצבע עובר מתכלת לכתום-זהוב (PORTAL_GOLD_MS) אחרי שהמצלמה נסוגה.
     בלי תנועה (עוצמה עדינה, תנועה מופחתת) או בלי WebGL: אותו מראה, קבוע, ב-CSS (גוון, קווי סריקה, שפה זוהרת), בלי השתקפות התמונה.
   · state=open (הסיפור נשאר פתוח): הפורטל לא יציב — מהבהב קלות, והריצוד חזק יותר.
   · הפורטל לחיץ (onPortalClick): בפתיחה כמו "המשך", בסיפור פתוח ניסיון נוסף, בסיפור שנסגר חזרה לספרייה (המסך הראשי של מי שמשחק).
   · התאורה מגיבה לפורטל: זוהר בצבע הממוצע של התמונה, על הרצפה ועל הקירות הקרובים.
   · מצלמה: טרנספורמציה אחת על כל הקומפוזיציה (.lab-camera). בפתיחה הרקע עומד במקום, וביציאה צלילה לפורטל (leaving=dive) עד שתמונתו ממלאת את המסך. בסיכום: נסיגה מתוך הפורטל, ואז במקום.
     סיכום: מתחילים בתוך הפורטל, נסוגים, ואז קירוב איטי אל ד"ר הולו. בעוצמה עדינה: דהייה בלבד. בתנועה מופחתת: בלי תנועת מצלמה.
   העולם הוא stacking context שכולל את המעבדה, ולכן המיזוג של ההולוגרמה עם המעבדה עובד. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useMobileMode } from '../../../shared/lib/mobileViewport'
import DrHoloHologram from '../DrHoloHologram'
import { HOLO_ASPECT, type HoloAnimation } from '../drHoloClips'
import { useGameFeel, type HoloMood } from '../gameFeel/engine'
import { PORTAL_TEXT } from '../gameFeel/text'
import PortalHologram, { PORTAL_GOLD_MS } from './PortalHologram'
import { cameraCss, cameraInsidePortal, cameraRest, hologramGeometry, labCover, portalClipPath, portalPoints, stageFor, type StageComposition } from './labComposition'

const CSS = `
.lab-stage { position: fixed; inset: 0; overflow: hidden; background: #040913; pointer-events: none; }
/* סוף הצלילה: המעבדה מעל הפריסה הרגילה, ונמוגה ממנה */
.lab-stage[data-leaving=reveal] { z-index: 40; animation: lab-reveal var(--lab-reveal-ms) ease-out both; }
@keyframes lab-reveal { to { opacity: 0; } }
.lab-world { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
.lab-camera { position: absolute; inset: 0; transform-origin: 0 0; }
html[data-mobile-mode="mobile-landscape"] .lab-rim__base,
html[data-mobile-mode="mobile-landscape"] .lab-rim__swirl,
html[data-mobile-mode="mobile-landscape"] .lab-ring-arrow svg { filter: none; animation: none; }
.lab-camera > img, .lab-camera > video { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
/* הווידאו נכנס מעל התמונה רק כשהוא מתנגן, כדי שלא ייראה פריים ריק */
.lab-camera > video { object-fit: fill; opacity: 0; transition: opacity .4s linear; }
.lab-camera > video[data-playing] { opacity: 1; }
.lab-glow { position: absolute; mix-blend-mode: screen; }
.lab-glow--floor { left: 400px; top: 1120px; width: 1760px; height: 320px; background: radial-gradient(closest-side, var(--lab-tint), transparent 100%); opacity: .42; }
.lab-glow--wall { left: 420px; top: 60px; width: 1720px; height: 1240px; background: radial-gradient(closest-side, var(--lab-tint), transparent 100%); opacity: .3; }
.lab-portal { position: absolute; overflow: hidden; background: #020409; }
.lab-portal__img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
/* תמונה חדשה בפורטל (הגרסה הקבועה בלבד): דהייה מעל הקודמת */
.lab-portal:not([data-holo-live]) > .lab-portal__img--fade { animation: lab-portal-img-in .32s ease-out both; }
@keyframes lab-portal-img-in { from { opacity: 0; } to { opacity: 1; } }
.lab-hologram { position: absolute; display: block; mix-blend-mode: screen; pointer-events: none; transition: opacity .5s linear; }
/* המראה ההולוגרפי הקבוע (בלי תנועה / בלי WebGL): גוון בצבע הפורטל, קווי סריקה ושפה זוהרת מעל התמונה. כשההולוגרמה החיה מוכנה, הם נמוגים */
.lab-portal > * { transition: opacity .5s linear; }
.lab-portal[data-holo-live] > * { opacity: 0; }
.lab-portal__light { position: absolute; inset: 0; mix-blend-mode: screen; }
.lab-portal__scan { position: absolute; inset: 0; background: repeating-linear-gradient(to bottom, rgba(0,0,0,0) 0 2px, rgba(0,0,0,.14) 2px 3px); }
/* פורטל דלוק ריק (אפשרות א׳): תכלת הולוגרפי זוהר עם טבעות אור עדינות, מרכז מואר וקווי סריקה — במקום הדלת האפורה־מתכתית */
.lab-portal__idle, .lab-portal__idle > * { position: absolute; inset: 0; pointer-events: none; }
.lab-portal__idle-base {
  background: radial-gradient(circle var(--p-r, 182px) at var(--p-at, 50% 50%), #9BE8FF 0%, #42BDF5 28%, #1680CC 62%, #0B3E78 88%, #C8F4FF 100%);
}
.lab-portal__idle-rings {
  background: repeating-radial-gradient(circle at var(--p-at, 50% 50%), rgba(220,250,255,.22) 0px, rgba(220,250,255,.22) 2px, transparent 2px, transparent 34px);
  opacity: .7;
}
.lab-portal__idle-core {
  background: radial-gradient(circle 115px at var(--p-at, 50% 50%), rgba(235,252,255,.62) 0%, rgba(110,224,255,.22) 55%, transparent 100%);
}
.lab-portal__idle-rim {
  background: radial-gradient(circle var(--p-r, 182px) at var(--p-at, 50% 50%), transparent 74%, rgba(160,235,255,.5) 90%, rgba(240,253,255,.95) 100%);
}
.lab-portal__idle-scan {
  background: repeating-linear-gradient(to bottom, rgba(0,0,0,0) 0 3px, rgba(4,24,52,.16) 3px 4px);
}
/* זוהר הפורטל (תמיד, גם בלי תנועה): הילה סביב הטבעת, טבעת אור, ואור על הבמה ועל הרצפה. משולב ב-screen עם הרקע.
   הדהייה בין התכלת לזהב היא על כל שכבה ולא על הקבוצה: שקיפות על הקבוצה הייתה מבודדת את המיזוג מהרקע באמצע המעבר */
.lab-pglow { --pg: 99 207 255; --pg-core: 234 251 255; position: absolute; inset: 0; pointer-events: none; }
.lab-pglow--gold { --pg: 255 153 46; --pg-core: 255 240 214; }
.lab-pglow > * { position: absolute; mix-blend-mode: screen; transition: opacity ${PORTAL_GOLD_MS}ms ease-in-out; }
.lab-pglow--gold > *, .lab-stage[data-portal-gold] .lab-pglow--cyan > * { opacity: 0; }
.lab-stage[data-portal-gold] .lab-pglow--gold > * { opacity: 1; }
.lab-pglow__halo { border-radius: 50%; background: radial-gradient(circle closest-side, rgb(var(--pg) / 0) 56%, rgb(var(--pg) / .62) 67.4%, rgb(var(--pg) / .22) 80%, rgb(var(--pg) / 0) 100%); transition: transform .22s ease-out, opacity .22s ease-out, filter .22s ease-out; }
.lab-pglow__steps { background: radial-gradient(ellipse closest-side, rgb(var(--pg) / .45), rgb(var(--pg) / 0)); transition: opacity .22s ease-out, filter .22s ease-out; }
.lab-pglow__floor { background: radial-gradient(ellipse closest-side, rgb(var(--pg) / .4), rgb(var(--pg) / .14) 60%, rgb(var(--pg) / 0)); transition: opacity .22s ease-out, filter .22s ease-out; }
.lab-pglow__ring { inset: 0; width: 100%; height: 100%; overflow: visible; }
.lab-pglow__ring circle { fill: none; }
.lab-portal .lab-pglow > .lab-portal__tint { inset: 0; mix-blend-mode: color; background: rgb(var(--pg) / .66); }
.lab-portal .lab-pglow > .lab-portal__light { inset: 0; }
/* אזור הלחיצה בצורת הפתח: מחוץ למסכה הלחיצה עוברת הלאה. הרים נדלק בהילה חיצונית מלבן לתכלת כסימן שאפשר ללחוץ / לשגר */
.lab-portal__wrap > .lab-portal, .lab-portal__wrap > .lab-hologram { transition: filter .2s ease-out; }
.lab-portal__wrap[data-portal-hot] > .lab-portal, .lab-portal__wrap[data-portal-hot] > .lab-hologram { filter: brightness(1.08) saturate(1.06); }
.lab-portal__wrap[data-portal-hot] .lab-pglow--cyan .lab-pglow__halo { transform: scale(1.05); filter: brightness(1.25); }
.lab-portal__wrap[data-portal-hot] .lab-pglow--cyan .lab-pglow__steps,
.lab-portal__wrap[data-portal-hot] .lab-pglow--cyan .lab-pglow__floor { filter: brightness(1.28); }
.lab-portal-hit { position: absolute; padding: 0; border: 0; background: transparent; cursor: pointer; pointer-events: auto; outline: none; }
.lab-rim { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
.lab-rim polygon, .lab-rim circle { transition: opacity .18s ease-out, stroke-width .18s ease-out, stroke .18s ease-out; }
.lab-rim__outer-glow { stroke: none; opacity: 0; mix-blend-mode: screen; }
.lab-rim__base { fill: none; stroke-linejoin: round; stroke: #5AB8FF; stroke-width: 7; opacity: .75; filter: drop-shadow(0 0 12px #5AB8FF); }
.lab-portal__wrap[data-portal-hot] .lab-rim__outer-glow,
.lab-portal-hit:hover + .lab-rim .lab-rim__outer-glow, .lab-portal-hit:focus-visible + .lab-rim .lab-rim__outer-glow, .lab-portal-hit[data-lit] + .lab-rim .lab-rim__outer-glow { opacity: 1; }
.lab-portal__wrap[data-portal-hot] .lab-rim__base,
.lab-portal-hit:hover + .lab-rim .lab-rim__base, .lab-portal-hit:focus-visible + .lab-rim .lab-rim__base, .lab-portal-hit[data-lit] + .lab-rim .lab-rim__base { opacity: 1; stroke-width: 10; }
.lab-rim__swirl { fill: none; stroke-linejoin: round; stroke: #D8F3FF; stroke-width: 11; stroke-dasharray: 340 300; stroke-linecap: round; filter: drop-shadow(0 0 16px #8FD3FF); animation: lab-rim-swirl 34s linear infinite; }
@keyframes lab-rim-swirl { to { stroke-dashoffset: -2560; } }
.lab-holo { position: absolute; pointer-events: none; }
/* חצי הניווט על הטבעת: חרוטים כסימני אנרגיה בתוך המתכת (ללא מסגרת כפתור מודבקת), מתלהטים לתכלת בהובר */
.lab-ring-arrow { position: absolute; width: 46px; height: 68px; margin: -34px 0 0 -23px; padding: 0; border: 0; background: transparent; cursor: pointer; pointer-events: auto; display: flex; align-items: center; justify-content: center; outline: none; -webkit-tap-highlight-color: transparent; transition: transform .18s ease-out; }
.lab-ring-arrow svg { width: 32px; height: 48px; overflow: visible; filter: drop-shadow(0 0 6px rgb(255 170 85 / .8)); transition: filter .18s ease-out, transform .18s ease-out; }
.lab-ring-arrow__bevel { fill: none; stroke: rgb(42 26 70 / .5); stroke-width: 7; stroke-linecap: round; stroke-linejoin: round; }
.lab-ring-arrow__aura { fill: none; stroke: rgb(255 168 72 / .75); stroke-width: 4.5; stroke-linecap: round; stroke-linejoin: round; transition: stroke .18s ease-out, stroke-width .18s ease-out; }
.lab-ring-arrow__core { fill: none; stroke: rgb(255 245 224 / .95); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; transition: stroke .18s ease-out; }
@media (hover: hover) {
  .lab-ring-arrow--prev:hover svg { transform: translateX(2px) scale(1.1); }
  .lab-ring-arrow--next:hover svg { transform: translateX(-2px) scale(1.1); }
  .lab-ring-arrow:hover svg { filter: drop-shadow(0 0 10px #5CE1FF) drop-shadow(0 0 18px #99EEFF); }
  .lab-ring-arrow:hover .lab-ring-arrow__aura { stroke: #4DD8FF; stroke-width: 5.5; }
  .lab-ring-arrow:hover .lab-ring-arrow__core { stroke: #FFFFFF; }
}
.lab-ring-arrow:focus-visible svg { filter: drop-shadow(0 0 10px #5CE1FF) drop-shadow(0 0 18px #99EEFF); transform: scale(1.1); }
.lab-ring-arrow:focus-visible .lab-ring-arrow__aura { stroke: #4DD8FF; stroke-width: 5.5; }
.lab-ring-arrow:focus-visible .lab-ring-arrow__core { stroke: #FFFFFF; }
.lab-ring-arrow:active svg { transform: scale(.94); }
/* רקע בהיר (ספריית השרתים): בלי שכבות הזוהר של המעבדה הכהה. בהובר/פוקוס/דריכה: פס לבן דק והילה חיצונית בגרדיאנט מלבן לתכלת (ללא פס תכלת פנימי) */
.lab-stage[data-lab-tone=light] { background: var(--color-machine-bg); }
.lab-stage[data-lab-tone=light] .lab-glow, .lab-stage[data-lab-tone=light] .lab-rim__swirl { display: none; }
.lab-stage[data-lab-tone=light] .lab-portal { background: transparent; }
.lab-stage[data-lab-tone=light] .lab-rim__base { stroke: #FFFFFF; stroke-width: 4.5; opacity: 0; filter: none; }
.lab-stage[data-lab-tone=light] .lab-portal__wrap[data-portal-hot] .lab-rim__base,
.lab-stage[data-lab-tone=light] .lab-portal-hit:hover + .lab-rim .lab-rim__base, .lab-stage[data-lab-tone=light] .lab-portal-hit:focus-visible + .lab-rim .lab-rim__base, .lab-stage[data-lab-tone=light] .lab-portal-hit[data-lit] + .lab-rim .lab-rim__base { opacity: 1; stroke: #FFFFFF; stroke-width: 4.5; }
/* פורטל לא יציב: הבהוב קל, לא יותר מפעמיים בשנייה. על כל שכבה בנפרד ולא על העוטף, כי שקיפות על העוטף הייתה מבודדת את המיזוג (screen) מהרקע */
.lab-stage[data-portal=open] :is(.lab-portal, .lab-hologram, .lab-pglow--cyan > *) { animation: lab-portal-unstable 5.5s steps(1, end) infinite; }
@keyframes lab-portal-unstable { 0%, 100% { opacity: 1; } 18% { opacity: .84; } 22% { opacity: 1; } 47% { opacity: .9; } 53% { opacity: .78; } 58% { opacity: 1; } 81% { opacity: .88; } 86% { opacity: 1; } }
.lab-stage[data-portal=open] .lab-rim__swirl { animation-duration: 15s; stroke: #BFD6E8; }
.lab-stage[data-portal=open] .lab-glow { opacity: .22; }
@media (prefers-reduced-motion: reduce) {
  .lab-rim__swirl, .lab-stage[data-portal=open] :is(.lab-portal, .lab-hologram, .lab-pglow--cyan > *), .lab-stage[data-leaving=reveal] { animation: none; }
}
`

/* hold של מסך הסיום: לכל היותר כך הבמה מחכה לפני שהתנועה מתחילה */
const SETTLE_MAX_MS = 1000

/* זוהר הפורטל בצבע אחד (תכלת או כתום-זהוב). בסיפור שנסגר שתי הקבוצות קיימות, והמעבר ביניהן הוא דהייה */
function PortalGlow({ comp, tone }: { comp: StageComposition; tone: 'cyan' | 'gold' }) {
  const h = comp.hologram
  if (!h) return null
  const stageTop = comp.portal.box.y + comp.portal.box.height
  const halo = h.r / 0.674
  const stop = (y: number) => `${((y - h.cy + halo) / (halo * 2)) * 100}%`
  return (
    <div className={`lab-pglow lab-pglow--${tone}`} data-lab-pglow={tone} aria-hidden="true">
      <span className="lab-pglow__halo" style={{ left: h.cx - halo, top: h.cy - halo, width: halo * 2, height: halo * 2,
        maskImage: `linear-gradient(to bottom, #000 ${stop(stageTop)}, transparent ${stop(h.stageFront)})` }} />
      <span className="lab-pglow__steps" style={{ left: h.cx - h.r * 1.45, top: stageTop - 26, width: h.r * 2.9, height: h.stageFront - stageTop + 40 }} />
      <span className="lab-pglow__floor" style={{ left: h.cx - h.r * 1.7, top: h.stageFront - 10, width: h.r * 3.4, height: h.r * 1.1 }} />
      <svg className="lab-pglow__ring" viewBox={`0 0 ${comp.width} ${comp.height}`}>
        <defs><clipPath id={`lab-pglow-clip-${tone}`}><rect x="0" y="0" width={comp.width} height={stageTop + 1} /></clipPath></defs>
        <g clipPath={`url(#lab-pglow-clip-${tone})`}>
          <circle cx={h.cx} cy={h.cy} r={h.r} strokeWidth={28} style={{ stroke: 'rgb(var(--pg) / .2)' }} />
          <circle cx={h.cx} cy={h.cy} r={h.r} strokeWidth={11} style={{ stroke: 'rgb(var(--pg) / .55)' }} />
          <circle cx={h.cx} cy={h.cy} r={h.r} strokeWidth={4} style={{ stroke: 'rgb(var(--pg-core) / 1)' }} />
        </g>
      </svg>
    </div>
  )
}

/* פורטל דלוק ריק: מוצג כבסיס מתחת לתמונת השיעור (ובזמן שהפורטל ריק או נטען), כך שלעולם לא נראית הדלת האפורה־מתכתית */
function PortalIdleBackdrop({ comp }: { comp: StageComposition }) {
  const h = comp.hologram
  if (!h) return null
  const { box } = comp.portal
  const at = `${h.cx - box.x}px ${h.cy - box.y}px`
  return (
    <div className="lab-portal__idle" data-portal-idle aria-hidden="true" style={{ ['--p-at' as string]: at, ['--p-r' as string]: `${h.r}px` }}>
      <span className="lab-portal__idle-base" />
      <span className="lab-portal__idle-rings" />
      <span className="lab-portal__idle-core" />
      <span className="lab-portal__idle-rim" />
      <span className="lab-portal__idle-scan" />
    </div>
  )
}

/* המראה ההולוגרפי הקבוע בתוך הפורטל (גוון ואור בשפה), בצבע אחד */
function PortalStaticLook({ comp, tone }: { comp: StageComposition; tone: 'cyan' | 'gold' }) {
  const h = comp.hologram
  if (!h) return null
  const { box } = comp.portal
  const at = `${h.cx - box.x}px ${h.cy - box.y}px`
  return (
    <div className={`lab-pglow lab-pglow--${tone}`}>
      <span className="lab-portal__tint" />
      <span className="lab-portal__light" style={{ background: `radial-gradient(circle ${h.r}px at ${at}, rgb(var(--pg) / .1) 50%, rgb(var(--pg) / .32) 86%, rgb(var(--pg-core) / .75) 100%)` }} />
    </div>
  )
}

/* הצבע הממוצע של תמונת הפורטל. תמונה שאוסרת קריאה (CORS): נשארים בכחול של המעבדה.
   נשמר לפי התמונה: מסך הסיום מציג בפורטל את אותה תמונה כמו מסך הפתיחה, וחישוב חוזר (פענוח התמונה וקריאת הפיקסל)
   נפל בדיוק על רגע ההחלפה למסך הסיום */
const tintCache = new Map<string, string>()
const DEFAULT_TINT = 'rgb(90,184,255)'
function useAverageColor(src?: string): string {
  const [computed, setColor] = useState<{ src: string; color: string } | null>(null)
  const cached = src ? tintCache.get(src) : undefined
  useEffect(() => {
    if (!src || tintCache.has(src)) return
    let cancelled = false
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      try {
        const c = document.createElement('canvas')
        c.width = 1
        c.height = 1
        const g = c.getContext('2d')
        if (!g) return
        g.drawImage(img, 0, 0, 1, 1)
        const [r, gr, b] = g.getImageData(0, 0, 1, 1).data
        const color = `rgb(${r},${gr},${b})`
        tintCache.set(src, color)
        if (!cancelled) setColor({ src, color })
      } catch { /* נשארים עם ברירת המחדל */ }
    }
    img.src = src
    return () => { cancelled = true }
  }, [src])
  return cached ?? (computed && computed.src === src ? computed.color : DEFAULT_TINT)
}

/* התמונה של הפורטל בגרסה הקבועה (עוצמה עדינה, או בלי WebGL): כשהיא מתחלפת, החדשה נמוגה פנימה מעל הקודמת.
   crossOrigin="anonymous" זהה ל-PortalHologram ול-preload ב-HTML, כדי שהדפדפן יוריד כל תמונה פעם אחת בלבד
   וישתף אותה בין <img>, WebGL וחישוב הצבע הממוצע (עם נפילה נקייה ללא CORS אם תמונה חיצונית דוחה אותו). */
function PortalImage({ src, onLoaded }: { src: string; onLoaded?: () => void }) {
  type Frame = { src: string; useCors: boolean }
  const [pair, setPair] = useState<{ cur: Frame; prev: Frame | null; loaded: boolean }>({
    cur: { src, useCors: true }, prev: null, loaded: false,
  })
  if (pair.cur.src !== src) {
    // Rapid navigation may skip several images before one finishes loading.
    const prev = pair.loaded ? pair.cur : pair.prev
    const returning = prev?.src === src
    setPair({
      cur: returning ? prev : { src, useCors: true },
      prev: returning ? null : prev,
      loaded: returning,
    })
  }
  const { cur, prev, loaded } = pair
  const frameKey = (frame: Frame) => `${frame.src}|${frame.useCors ? 'c' : 'n'}`
  return (
    <>
      {prev && <img key={frameKey(prev)} className="lab-portal__img" src={prev.src} crossOrigin={prev.useCors ? 'anonymous' : undefined} decoding="async" alt="" draggable={false} />}
      <img
        key={frameKey(cur)}
        className={`lab-portal__img lab-portal__img--in${loaded && prev ? ' lab-portal__img--fade' : ''}`}
        src={cur.src}
        crossOrigin={cur.useCors ? 'anonymous' : undefined}
        decoding="async"
        fetchPriority="high"
        alt=""
        draggable={false}
        onLoad={() => {
          setPair(p => p.cur === cur ? { ...p, loaded: true } : p)
          onLoaded?.()
        }}
        onError={() => {
          if (cur.useCors) setPair(p => p.cur === cur ? { ...p, cur: { src, useCors: false } } : p)
          else {
            setPair(p => p.cur === cur ? { ...p, prev: null } : p)
            onLoaded?.()
          }
        }}
        onAnimationEnd={() => setPair(p => p.cur === cur ? { ...p, prev: null } : p)}
      />
    </>
  )
}

export default function LabStage({ state, portalSrc, portalDir = 1, mood, holoAnimation, allowTalking = false, human = false, leaving, onDiveEnd, onRevealEnd, onPortalClick, onPortalPrev, onPortalNext, onPortalHover, onRingNavHover, portalLit, portalLabel, focalY, hold = false, onSettled, holoBuild = true, emerge = false }: {
  state: 'opening' | 'closed' | 'open'
  portalSrc?: string
  /* כשהתמונה שבפורטל מתחלפת: 1 קדימה, -1 אחורה (כיוון קו האור של המעבר) */
  portalDir?: 1 | -1
  mood: HoloMood
  /* אנימציה מסוימת של ד"ר הולו במקום זו של מצב הרוח */
  holoAnimation?: HoloAnimation
  /* אנימציות דיבור של ד"ר הולו מותרות רק בשיעור עם קריינות */
  allowTalking?: boolean
  human?: boolean
  /* יציאה מהפתיחה: dive = צלילה לפורטל, reveal = דהייה אל הסצנה הראשונה */
  leaving?: 'dive' | 'reveal'
  onDiveEnd?: () => void
  onRevealEnd?: () => void
  onPortalClick?: () => void
  onPortalPrev?: () => void
  onPortalNext?: () => void
  /* העכבר או הפוקוס על הפורטל (עמוד הפתיחה: השיעור שבפורטל לא מתחלף מתחת ליד) */
  onPortalHover?: (over: boolean) => void
  /* העכבר או הפוקוס על חיצי הניווט שעל הטבעת (עוצר החלפה אוטומטית בלי להדליק את הפורטל) */
  onRingNavHover?: (over: boolean) => void
  /* הטבעת של הפורטל דולקת כאילו העכבר עליו (כשהעכבר על הכפתור שנכנס אליו, בקונסולה שלפניו) */
  portalLit?: boolean
  /* השם של הפעולה לקוראי מסך ולמקלדת */
  portalLabel?: string
  /* מוקד אנכי אחר לחיתוך התמונה (PortalHero): אותה קומפוזיציה, והעולם כולו זז למעלה או למטה */
  focalY?: number
  /* מסך הסיום: הבמה נבנית מתחת לכיסוי לבן ואטום, והתנועה (נסיגת המצלמה, גל האור בפורטל, הופעת ד"ר הולו) מחכה עד ש-hold יורד.
     בלי זה כל ההכנה הכבדה (בניית המסך, WebGL, העלאת התמונה, הווידאו) קרתה בדיוק כשהמצלמה התחילה לנוע, ובמחשב חלש
     החלק הראשון והמהיר של הנסיגה "נבלע", והמעבר קרטע */
  hold?: boolean
  /* פעם אחת, כשהבמה מוכנה לתנועה: המידות נמדדו, ההולוגרמה בפורטל מוכנה (או שלא תהיה), ושני פריימים צוירו אחרי זה.
     לכל היותר SETTLE_MAX_MS מהרגע שהבמה נבנתה, כדי שמחשב שבו משהו לא נטען לא יישאר מאחורי הכיסוי */
  onSettled?: () => void
  /* ד"ר הולו נבנה מקווי סריקה כשהבמה עולה. false: הוא כבר שם (כניסה לשיעור ממסך בחירת השיעורים, שבה הדמות
     מתחלפת בדהייה כחלק מהחלפת הממשק, ובנייה מחדש הייתה נראית כמו הבהוב) */
  holoBuild?: boolean
  /* מסך בחירת השיעורים אחרי יציאה מאמצע שיעור (portalExit): גם בפתיחה המצלמה מתחילה בתוך הפורטל ונסוגה ממנו,
     כמו במסך הסיכום. יחד עם hold: עד שהכיסוי מתחיל לרדת היא עומדת בתוך הפורטל */
  emerge?: boolean
}) {
  const feel = useGameFeel()
  const mobileLite = useMobileMode() === 'mobile-landscape'
  const base = stageFor(state)
  const comp = useMemo(() => (focalY === undefined || focalY === base.focal.y ? base : { ...base, focal: { ...base.focal, y: focalY } }), [base, focalY])
  const [videoPlaying, setVideoPlaying] = useState(false)
  const ref = useRef<HTMLDivElement | null>(null)
  const [fit, setFit] = useState<{ scale: number; x: number; y: number } | null>(null)
  const tint = useAverageColor(portalSrc)
  const cameraRef = useRef<HTMLDivElement | null>(null)
  const anim = useRef<Animation | null>(null)
  const moving = !feel.reduced && feel.level !== 'gentle'
  const hasFit = !!fit
  /* בסיכום המצלמה מתחילה בתוך הפורטל והוא ממלא את המסך: לחיצה רק אחרי הנסיגה, כדי שלחיצה כפולה על "סיום" לא תוציא מהמסך */
  /* בפתיחה רגילה (ובמובייל אופקי, כדי למנוע גמגום מזום 4K) המצלמה עומדת במקום; בדסקטופ בסיכום וביציאה מהפורטל היא נסוגה ממנו */
  const still = (state === 'opening' && !emerge) || mobileLite
  const [armed, setArmed] = useState(still || !moving)
  useEffect(() => {
    if (armed || hold) return
    const t = window.setTimeout(() => setArmed(true), comp.camera.pullbackMs)
    return () => window.clearTimeout(t)
  }, [armed, hold, comp.camera.pullbackMs])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setFit(labCover(el.clientWidth, el.clientHeight, comp))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [comp])

  /* המצלמה (WAAPI): רק במעברים — הנסיגה מהפורטל בתחילת הסיכום והצלילה אליו ביציאה מהפתיחה. בין לבין הרקע עומד במקום:
     קירוב איטי (1–2 פיקסלים בשנייה) נראה על המסך כרעד, כי התמונה קופצת מפיקסל לפיקסל, ונעצר רק כשהקירוב נגמר */
  useEffect(() => {
    const cam = cameraRef.current
    const el = ref.current
    if (!cam || !el || !moving || leaving || still) return
    /* עד שהכיסוי מתחיל לרדת: המצלמה עומדת בתוך הפורטל (נקודת ההתחלה של הנסיגה) */
    if (hold) { cam.style.transform = cameraCss(cameraInsidePortal(el.clientWidth, el.clientHeight, comp)); return }
    cam.style.transform = ''
    const back = cam.animate([{ transform: cameraCss(cameraInsidePortal(el.clientWidth, el.clientHeight, comp)) }, { transform: cameraCss(cameraRest) }], { duration: comp.camera.pullbackMs, easing: 'cubic-bezier(.16,.8,.3,1)' })
    anim.current = back
    return () => anim.current?.cancel()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasFit, moving, state, hold, still])

  useEffect(() => {
    const cam = cameraRef.current
    const el = ref.current
    if (leaving !== 'dive' || !cam || !el) return
    const from = getComputedStyle(cam).transform
    anim.current?.cancel()
    const diveMs = mobileLite ? Math.min(comp.camera.diveMs, 650) : comp.camera.diveMs
    const dive = cam.animate([{ transform: from === 'none' ? cameraCss(cameraRest) : from }, { transform: cameraCss(cameraInsidePortal(el.clientWidth, el.clientHeight, comp)) }], { duration: diveMs, easing: 'cubic-bezier(.55,0,.75,.4)', fill: 'forwards' })
    /* הצלילה לא נשמרת ב-anim: ירידת עוצמה באמצע (מדידת FPS) מנקה את אפקט המצלמה, וביטול הצלילה היה תוקע את התלמיד */
    anim.current = null
    dive.onfinish = () => onDiveEnd?.()
    return () => { dive.onfinish = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leaving])

  /* גל אור בהולוגרמה: ביציאה מהפורטל בסיכום, וברגע הצלילה אליו */
  const splashKey = leaving === 'dive' ? 2 : still || hold ? 0 : 1
  const holoWidth = comp.holo.height * HOLO_ASPECT
  const box = comp.portal.box
  const scale = fit?.scale ?? 1
  const liveBg = !!comp.video && moving && !mobileLite
  /* דחיית טעינת וידאו הרקע (~288KB) עד שתמונת הפורטל הראשונה נטענה (או עד 450ms):
     library.webp כבר מוצגת מתחת, כך שהווידאו לא גוזל רוחב פס מהתמונה שבפורטל בעלייה הראשונה */
  const [videoUnlocked, setVideoUnlocked] = useState(!portalSrc)
  useEffect(() => {
    if (videoUnlocked) return
    const t = window.setTimeout(() => setVideoUnlocked(true), 450)
    return () => window.clearTimeout(t)
  }, [videoUnlocked])
  const geo = useMemo(() => hologramGeometry(comp), [comp])
  const [holoLive, setHoloLive] = useState(false)
  /* מוכנות לתנועה (onSettled): ההולוגרמה בפורטל סיימה להתכונן, או שלא תהיה הולוגרמה בכלל */
  // The same condition must mount the canvas and allow it to hide the still image.
  const expectHolo = !!portalSrc && moving && !mobileLite && !!geo
  const [holoSettled, setHoloSettled] = useState(false)
  const settledRef = useRef(onSettled)
  useEffect(() => { settledRef.current = onSettled })
  const reported = useRef(false)
  const wantsSettle = !!onSettled
  /* התקרה נמדדת מהרגע שהבמה נבנתה, ולא מתאפסת כשמשהו מתעדכן בדרך */
  useEffect(() => {
    if (!wantsSettle) return
    const cap = window.setTimeout(() => { if (!reported.current) { reported.current = true; settledRef.current?.() } }, SETTLE_MAX_MS)
    return () => window.clearTimeout(cap)
  }, [wantsSettle])
  useEffect(() => {
    if (!wantsSettle || reported.current || !hasFit || (expectHolo && !holoSettled)) return
    const report = () => { if (!reported.current) { reported.current = true; settledRef.current?.() } }
    let r2 = 0
    const r1 = requestAnimationFrame(() => { r2 = requestAnimationFrame(report) })
    return () => { cancelAnimationFrame(r1); cancelAnimationFrame(r2) }
  }, [wantsSettle, hasFit, holoSettled, expectHolo])
  const [portalHovered, setPortalHovered] = useState(false)
  const portalHot = portalHovered || !!portalLit
  /* סיפור שנסגר: הפורטל עובר לכתום-זהוב אחרי שהמצלמה נסוגה ממנו */
  const gold = state === 'closed' && armed
  const ringArrowOffset = geo ? geo.r + 26 : 0
  return (
    <div ref={ref} className="lab-stage" data-lab-stage data-lab-tone={comp.tone} data-portal={state} data-portal-gold={gold ? '' : undefined} data-leaving={leaving} style={{ ['--lab-reveal-ms' as string]: `${comp.camera.revealMs}ms` }} onAnimationEnd={(e) => { if (e.animationName === 'lab-reveal') onRevealEnd?.() }}>
      <style>{CSS}</style>
      {fit && (
        <div
          className="lab-world"
          style={{
            width: comp.width,
            height: comp.height,
            transform: `translate(${fit.x}px, ${fit.y}px) scale(${scale})`,
            ['--lab-tint' as string]: tint,
            /* קווי הסריקה בפיקסלים של המסך, לא של התמונה */
            ['--holo-scan-on' as string]: `${3 / scale}px`,
            ['--holo-scan-all' as string]: `${4 / scale}px`,
          }}
        >
          <div ref={cameraRef} className="lab-camera">
          <img src={comp.src} decoding="async" alt="" draggable={false} />
          {liveBg && videoUnlocked && (
            <video src={comp.video} poster={comp.src} muted loop playsInline autoPlay preload="auto" disablePictureInPicture data-lab-video
              data-playing={videoPlaying ? '' : undefined} onPlaying={() => setVideoPlaying(true)} onError={() => setVideoPlaying(false)} />
          )}
          {portalSrc && <span className="lab-glow lab-glow--wall" />}
          {portalSrc && <span className="lab-glow lab-glow--floor" />}
          <div className="lab-portal__wrap" data-lab-portal data-portal-hot={portalHot && armed && !leaving ? '' : undefined} style={{ position: 'absolute', inset: 0 }}>
            {geo && <PortalGlow comp={comp} tone="cyan" />}
            {geo && state === 'closed' && <PortalGlow comp={comp} tone="gold" />}
            <div className="lab-portal" data-holo-live={expectHolo && holoLive ? '' : undefined} style={{ left: box.x, top: box.y, width: box.width, height: box.height, clipPath: portalClipPath(comp) }}>
              {geo && <PortalIdleBackdrop comp={comp} />}
              {portalSrc && <PortalImage src={portalSrc} onLoaded={() => setVideoUnlocked(true)} />}
              {portalSrc && geo && <PortalStaticLook comp={comp} tone="cyan" />}
              {portalSrc && geo && state === 'closed' && <PortalStaticLook comp={comp} tone="gold" />}
              {portalSrc && geo && <span className="lab-portal__scan" />}
            </div>
            {expectHolo && (
              <PortalHologram src={portalSrc} swapDir={portalDir} geo={geo} screenScale={scale} agitated={state === 'open'} splashKey={splashKey} gold={gold} onReady={setHoloLive} onSettle={() => setHoloSettled(true)} />
            )}
            {onPortalClick && armed && !leaving && (
              <button type="button" className="lab-portal-hit" data-lab-portal-hit data-lit={portalLit ? '' : undefined} aria-label={portalLabel} onClick={onPortalClick} onMouseEnter={() => { setPortalHovered(true); onPortalHover?.(true) }} onMouseLeave={() => { setPortalHovered(false); onPortalHover?.(false) }} onFocus={() => { setPortalHovered(true); onPortalHover?.(true) }} onBlur={() => { setPortalHovered(false); onPortalHover?.(false) }} style={{ left: box.x, top: box.y, width: box.width, height: box.height, clipPath: portalClipPath(comp) }} />
            )}
            <svg className="lab-rim" viewBox={`0 0 ${comp.width} ${comp.height}`} aria-hidden="true">
              {geo ? (() => {
                const outerR = geo.r + 52
                const innerStop = ((geo.r + 1) / outerR) * 100
                const midWhite = ((geo.r + 12) / outerR) * 100
                const midCyan = ((geo.r + 28) / outerR) * 100
                return (
                  <>
                    <defs>
                      <clipPath id="lab-rim-clip"><rect x="0" y="0" width={comp.width} height={geo.stageTop + 1} /></clipPath>
                      <radialGradient id="lab-rim-outer-grad" gradientUnits="userSpaceOnUse" cx={geo.cx} cy={geo.cy} r={outerR}>
                        <stop offset={`${(geo.r / outerR) * 100}%`} stopColor="#FFFFFF" stopOpacity="0" />
                        <stop offset={`${innerStop}%`} stopColor="#FFFFFF" stopOpacity="0.95" />
                        <stop offset={`${midWhite}%`} stopColor="#94EDFF" stopOpacity="0.72" />
                        <stop offset={`${midCyan}%`} stopColor="#29C8FF" stopOpacity="0.34" />
                        <stop offset="100%" stopColor="#29C8FF" stopOpacity="0" />
                      </radialGradient>
                    </defs>
                    <g clipPath="url(#lab-rim-clip)">
                      <circle className="lab-rim__outer-glow" cx={geo.cx} cy={geo.cy} r={outerR} fill="url(#lab-rim-outer-grad)" />
                      <circle className="lab-rim__base" cx={geo.cx} cy={geo.cy} r={geo.r} />
                      <circle className="lab-rim__swirl" cx={geo.cx} cy={geo.cy} r={geo.r} />
                    </g>
                  </>
                )
              })() : (
                <>
                  <polygon className="lab-rim__base" points={portalPoints(comp)} />
                  <polygon className="lab-rim__swirl" points={portalPoints(comp)} />
                </>
              )}
            </svg>
            {geo && armed && !leaving && onPortalPrev && (
              <button
                type="button"
                className="lab-ring-arrow lab-ring-arrow--prev"
                data-ring-prev
                aria-label={PORTAL_TEXT.prev}
                onClick={onPortalPrev}
                onMouseEnter={() => onRingNavHover?.(true)}
                onMouseLeave={() => onRingNavHover?.(false)}
                onFocus={() => onRingNavHover?.(true)}
                onBlur={() => onRingNavHover?.(false)}
                style={{ left: geo.cx + ringArrowOffset, top: geo.cy }}
              >
                <svg viewBox="0 0 36 52" aria-hidden="true">
                  <path className="lab-ring-arrow__bevel" d="M12 10 L26 26 L12 42" />
                  <path className="lab-ring-arrow__aura" d="M12 10 L26 26 L12 42" />
                  <path className="lab-ring-arrow__core" d="M12 10 L26 26 L12 42" />
                  <path className="lab-ring-arrow__aura" d="M7 18 L14 26 L7 34" style={{ opacity: 0.65 }} />
                </svg>
              </button>
            )}
            {geo && armed && !leaving && onPortalNext && (
              <button
                type="button"
                className="lab-ring-arrow lab-ring-arrow--next"
                data-ring-next
                aria-label={PORTAL_TEXT.next}
                onClick={onPortalNext}
                onMouseEnter={() => onRingNavHover?.(true)}
                onMouseLeave={() => onRingNavHover?.(false)}
                onFocus={() => onRingNavHover?.(true)}
                onBlur={() => onRingNavHover?.(false)}
                style={{ left: geo.cx - ringArrowOffset, top: geo.cy }}
              >
                <svg viewBox="0 0 36 52" aria-hidden="true">
                  <path className="lab-ring-arrow__bevel" d="M24 10 L10 26 L24 42" />
                  <path className="lab-ring-arrow__aura" d="M24 10 L10 26 L24 42" />
                  <path className="lab-ring-arrow__core" d="M24 10 L10 26 L24 42" />
                  <path className="lab-ring-arrow__aura" d="M29 18 L22 26 L29 34" style={{ opacity: 0.65 }} />
                </svg>
              </button>
            )}
          </div>
          <div className="lab-holo" data-lab-holo style={{ left: comp.holo.centerX - holoWidth / 2, top: comp.holo.top }}>
            {/* בדסקטופ האנימציה מתנגנת גם מעל רקע וידאו; במובייל אופקי משתמשים בתמונת WebP חדה כדי שהכניסה לפורטל תרוץ חלק ב-60fps */}
            <DrHoloHologram mood={mood} animation={holoAnimation} allowTalking={allowTalking} build={holoBuild && !hold} video={!mobileLite} human={human} height={`${comp.holo.height}px`} />
          </div>
          </div>
        </div>
      )}
    </div>
  )
}
