/* ── gameFeel — מערכת התחושה של המשחק: מודול אחד, שלוש עוצמות (CLAUDE.md "תחושת משחק: כללים") ──
   הפרמטרים לקוחים מאב־הטיפוס (docs/prototypes/game-feel-lab.html). הכללים שהמודול אוכף:
   · תנועה וצליל רק ברגעי משוב ומעבר. בזמן קריאת טקסט שום דבר לא זז, חוץ מזום איטי של תמונת הרקע.
   · טעות = נדנוד רך וצליל עמום. בלי הבזק אדום ובלי זמזם.
   · שום אנימציה לא חוסמת: כל הפונקציות כאן "יורות ושוכחות", והמשחק לא מחכה להן.
   · prefers-reduced-motion: בלי תנועה, בלי חלקיקים, בלי הבהוב; הגבישים מתמלאים מיד. הצלילים נשארים (יש כפתור השתקה).
   · מחשב חלש: מודדים FPS בשניות הראשונות של השיעור; מתחת ל-40 העוצמה יורדת אוטומטית לעדין.
   · canvas אחד לחלקיקים, על כל המסך. שום דבר כאן לא נוגע בלוגיקת האתגרים. */
import { useSyncExternalStore } from 'react'
import { getAudioContext, isMuted } from '../../../shared/lib/sound'
import { DEFAULT_EFFECT_LEVEL, type EffectLevel } from '../../../shared/lib/gemModel'
import { GEM_VIEW_H, GEM_VIEW_W, gemSvgMarkup } from '../../../shared/lib/gemShape'
import { tokenRgba, tokenValue } from '../../../styles/tokens'

export interface LevelConfig {
  particles: number; trail: boolean; shake: boolean; streak: boolean; ladder: boolean; glow: boolean
  confetti: number; holo: boolean; squash: boolean; arc: number; flightMs: number; stinger: boolean
  bigIntro: boolean; haptic: boolean; fillMs: number
}

export const LEVELS: Readonly<Record<EffectLevel, LevelConfig>> = {
  gentle: { particles: 0, trail: false, shake: false, streak: false, ladder: false, glow: false, confetti: 0, holo: false, squash: false, arc: 0.25, flightMs: 520, stinger: false, bigIntro: false, haptic: false, fillMs: 300 },
  medium: { particles: 14, trail: false, shake: false, streak: true, ladder: true, glow: true, confetti: 50, holo: true, squash: true, arc: 0.5, flightMs: 660, stinger: false, bigIntro: true, haptic: false, fillMs: 460 },
  full: { particles: 34, trail: true, shake: true, streak: true, ladder: true, glow: true, confetti: 150, holo: true, squash: true, arc: 0.65, flightMs: 760, stinger: true, bigIntro: true, haptic: true, fillMs: 520 },
}

/* FPS מתחת לזה בשניות הראשונות של השיעור → עוצמה עדינה */
export const LOW_FPS = 40
export const FPS_PROBE_MS = 3000
/* גובה הזום של תמונת הסצנה: מחזור של 26 שניות */
export const KEN_BURNS_SECONDS = 26

export type { HoloMood } from '../../../shared/lib/holoMoods'
import type { HoloMood } from '../../../shared/lib/holoMoods'

const isBrowser = typeof window !== 'undefined'
const reducedQuery = isBrowser && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null

interface FeelState { level: EffectLevel; requested: EffectLevel; autoLowered: boolean; streak: number; mood: HoloMood; reading: boolean }
let state: FeelState = { level: DEFAULT_EFFECT_LEVEL, requested: DEFAULT_EFFECT_LEVEL, autoLowered: false, streak: 0, mood: 'neutral', reading: false }

const listeners = new Set<() => void>()
function set(patch: Partial<FeelState>): void {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}
function subscribe(cb: () => void): () => void { listeners.add(cb); return () => { listeners.delete(cb) } }
const getState = (): FeelState => state

export const prefersReducedMotion = (): boolean => !!reducedQuery?.matches
export const feelLevel = (): EffectLevel => state.level
export const cfg = (): LevelConfig => LEVELS[state.level]

export function useGameFeel(): FeelState & { reduced: boolean; config: LevelConfig } {
  const s = useSyncExternalStore(subscribe, getState, getState)
  return { ...s, reduced: prefersReducedMotion(), config: LEVELS[s.level] }
}

/* העוצמה שהכיתה בחרה. ירידה אוטומטית שכבר קרתה בשיעור הזה נשארת */
export function setFeelLevel(level: EffectLevel): void {
  set({ requested: level, level: state.autoLowered ? 'gentle' : level })
}
export function resetFeel(): void {
  clearFx(false)
  set({ streak: 0, mood: 'neutral', reading: false })
}
/* שלב הקריאה: אלמנטים "חיים" (כמו הבהוב ההולוגרמה) נעצרים בזמן קריאת טקסט */
export function setReading(reading: boolean): void {
  if (state.reading !== reading) set({ reading })
}

/* ── מדידת FPS בתחילת השיעור ── */
export function averageFps(frameTimes: readonly number[]): number {
  if (frameTimes.length < 2) return Infinity
  const span = frameTimes[frameTimes.length - 1] - frameTimes[0]
  return span > 0 ? ((frameTimes.length - 1) * 1000) / span : Infinity
}
export function shouldLowerLevel(fps: number): boolean { return fps < LOW_FPS }
/* פריים טיפוסי (חציון) מעל זה: הדפדפן כמעט לא מצייר — חלון מכוסה, ממוזער או לא בפוקוס מצייר בערך פעם בשנייה — ולא מחשב חלש.
   מחשב חלש מאוד עדיין מצייר כמה פריימים בשנייה (עד 500ms לפריים), והוא כן יורד לעדין */
export const THROTTLED_FRAME_MS = 500
/* כמה פעמים מודדים שוב אחרי מדידה שלא הכריעה, ובאיזה מרווח */
export const PROBE_RETRIES = 3
export const PROBE_RETRY_MS = 2500

export function medianFrameMs(frameTimes: readonly number[]): number {
  const gaps = frameTimes.slice(1).map((t, i) => t - frameTimes[i]).sort((a, b) => a - b)
  if (!gaps.length) return 0
  const m = gaps.length >> 1
  return gaps.length % 2 ? gaps[m] : (gaps[m - 1] + gaps[m]) / 2
}
/* ההכרעה לפי הפריים הטיפוסי ולא לפי הממוצע: עצירה אחת בזמן הטעינה (פענוח תמונה, וידאו, WebGL) מורידה את הממוצע מתחת ל-40
   גם במחשב מהיר, וכך כל השיעור עבר לעדין ונשאר בלי תנועה. 'throttled': הדפדפן לא באמת צייר, ולכן אין מסקנה ומודדים שוב */
export function probeVerdict(frameTimes: readonly number[], visible = true): 'ok' | 'slow' | 'throttled' {
  if (!visible || frameTimes.length < 3) return 'throttled'
  const ms = medianFrameMs(frameTimes)
  if (ms > THROTTLED_FRAME_MS) return 'throttled'
  return shouldLowerLevel(1000 / ms) ? 'slow' : 'ok'
}

let probing = false
let probeWaiters: (() => void)[] = []
/* מחכים לסוף המדידה לפני שמתחילים עבודה כבדה שאינה הכרחית (קטע הווידאו של ד"ר הולו), כדי שהטעינה שלה לא תיחשב כמחשב חלש. מחזיר ביטול */
export function whenFpsProbeDone(cb: () => void): () => void {
  if (!probing) { cb(); return () => {} }
  probeWaiters.push(cb)
  return () => { probeWaiters = probeWaiters.filter((w) => w !== cb) }
}
let retryTimer: number | undefined
export function startFpsProbe(attempt = 0): void {
  if (!isBrowser || probing || state.autoLowered || prefersReducedMotion() || state.level === 'gentle') return
  window.clearTimeout(retryTimer)
  probing = true
  const times: number[] = []
  const t0 = performance.now()
  const step = (now: number) => {
    times.push(now)
    if (now - t0 < FPS_PROBE_MS) { requestAnimationFrame(step); return }
    probing = false
    const verdict = probeVerdict(times, document.visibilityState === 'visible')
    if (verdict === 'slow') set({ level: 'gentle', autoLowered: true })
    const waiters = probeWaiters
    probeWaiters = []
    for (const w of waiters) w()
    if (verdict === 'throttled' && attempt + 1 < PROBE_RETRIES) retryTimer = window.setTimeout(() => startFpsProbe(attempt + 1), PROBE_RETRY_MS)
  }
  requestAnimationFrame(step)
}

/* ── צלילים: מסונתזים ב-Web Audio, בעוצמה כללית נמוכה, בלי קבצי שמע ── */
const MASTER_GAIN = 0.13
const LADDER = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66]
let masterCtx: AudioContext | null = null
let master: GainNode | null = null
function audioOut(): { ac: AudioContext; out: GainNode } | null {
  if (!isBrowser || isMuted()) return null
  const ac = getAudioContext()
  if (!ac) return null
  if (masterCtx !== ac || !master) {
    masterCtx = ac
    master = ac.createGain()
    master.gain.value = MASTER_GAIN
    master.connect(ac.destination)
  }
  return { ac, out: master }
}
function tone(freq: number, dur: number, type: OscillatorType = 'sine', vol = 0.5, when = 0, glideTo?: number): void {
  const a = audioOut()
  if (!a) return
  try {
    const t = a.ac.currentTime + when
    const o = a.ac.createOscillator()
    const g = a.ac.createGain()
    o.type = type
    o.frequency.setValueAtTime(freq, t)
    if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t + dur)
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    o.connect(g)
    g.connect(a.out)
    o.start(t)
    o.stop(t + dur + 0.03)
  } catch { /* צליל לעולם לא מפיל את המשחק */ }
}
/* פעמון: יסוד ועוד שני עליונים, התקפה מהירה ודעיכה — צליל בהיר ו"שמח" (כמו קסילופון), במקום סינוס חשוף */
function chime(freq: number, dur: number, vol = 0.4, when = 0): void {
  tone(freq, dur, 'sine', vol, when)
  tone(freq * 2, dur * 0.6, 'sine', vol * 0.28, when)
  tone(freq * 3, dur * 0.35, 'triangle', vol * 0.1, when)
}
/* ריצת נצנוץ עולה: כמה פעמונים גבוהים וקצרים */
function sparkle(freqs: readonly number[], when = 0, gap = 0.055, vol = 0.2): void {
  freqs.forEach((f, i) => chime(f, 0.22, vol, when + i * gap))
}
/* רשרוש: רעש לבן דרך מסנן שהתדר שלו נע (נייר שמתהפך, משב קצר). peakAt: איפה לאורך הצליל העוצמה בשיאה */
let noiseBuf: AudioBuffer | null = null
let noiseCtx: AudioContext | null = null
function swish(dur: number, from: number, to: number, vol = 1, when = 0, q = 0.9, peakAt = 0.35): void {
  const a = audioOut()
  if (!a) return
  try {
    if (noiseCtx !== a.ac || !noiseBuf) {
      noiseCtx = a.ac
      noiseBuf = a.ac.createBuffer(1, a.ac.sampleRate, a.ac.sampleRate)
      const d = noiseBuf.getChannelData(0)
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
    }
    const t = a.ac.currentTime + when
    const s = a.ac.createBufferSource()
    const f = a.ac.createBiquadFilter()
    const g = a.ac.createGain()
    s.buffer = noiseBuf
    s.loop = true
    f.type = 'bandpass'
    f.Q.value = q
    f.frequency.setValueAtTime(from, t)
    f.frequency.exponentialRampToValueAtTime(to, t + dur)
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(vol, t + dur * peakAt)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    s.connect(f)
    f.connect(g)
    g.connect(a.out)
    s.start(t)
    s.stop(t + dur + 0.03)
  } catch { /* צליל לעולם לא מפיל את המשחק */ }
}
/* הצלילים שמחים יותר (לבקשת המשתמש): הצלחות הן שלושה צלילים עולים במז'ור עם נצנוץ, והסיום הוא תרועה קצרה.
   הטעות נשארת רכה ועמומה (כלל 2), ושום צליל לא מתנגן בזמן קריאה (כלל 1) */
export const sounds = {
  /* צעד-ביניים באתגר: זוג שנמצא, אות נכונה, אריח במקום. "בלופ" קטן שעולה */
  step(): void { tone(660, 0.1, 'sine', 0.3, 0, 990); tone(1320, 0.08, 'sine', 0.1, 0.05) },
  /* תשובה נכונה: שלושה צלילים עולים (יסוד, טרצה, קווינטה) + פופ קונפטי עדין + אוקטבה ונצנוץ בסוף. ברצף הצלחות הגובה עולה */
  correct(n: number): void {
    const f = cfg().ladder ? LADDER[Math.min(Math.max(n - 1, 0), LADDER.length - 1)] : 659.25
    swish(0.09, 1100, 3400, 0.55, 0, 1.1, 0.25)
    chime(f, 0.2, 0.52)
    chime(f * 1.26, 0.2, 0.45, 0.08)
    chime(f * 1.5, 0.36, 0.45, 0.16)
    chime(f * 2, 0.32, 0.26, 0.23)
    tone(f * 3, 0.22, 'sine', 0.14, 0.28)
  },
  /* מעבר בין עמודים: דף שמתהפך — רשרוש קצר שעולה (בחזרה לעמוד קודם: יורד), רפרוף קטן ונחיתה רכה. שליש שנייה.
     החליף במעברים בין עמודים את קובץ ה"פורטל" (1.3 שניות, וחזק פי כמה משאר הצלילים); שקט יותר מצליל של תשובה נכונה, כי הוא מתנגן בכל עמוד */
  page(dir: 'forward' | 'back' = 'forward'): void {
    const fwd = dir === 'forward'
    swish(0.2, fwd ? 1300 : 4200, fwd ? 4200 : 1300, 1.3, 0, 0.8, 0.4)
    swish(0.11, fwd ? 3200 : 1800, fwd ? 1800 : 3200, 0.6, 0.19, 1.1, 0.3)
    tone(170, 0.07, 'sine', 0.22, 0.27, 110)
  },
  drop(): void { tone(1568, 0.14, 'sine', 0.3) },
  gem(): void { sparkle([2093, 2637, 3136], 0, 0.055, 0.26) },
  /* טעות: צליל עמום ויורד. לא זמזם */
  wrong(): void { tone(200, 0.17, 'sine', 0.5, 0, 128) },
  streak(): void { [784, 988, 1175, 1568].forEach((f, i) => tone(f, 0.13, 'triangle', 0.3, i * 0.06)) },
  big(): void { tone(110, 0.6, 'triangle', 0.35, 0, 220); tone(330, 0.4, 'sine', 0.18, 0.3) },
  chain(i: number): void { chime(LADDER[Math.min(i, LADDER.length - 1)], 0.14, 0.3) },
  gate(): void { chime(392, 0.22, 0.3); chime(523.25, 0.26, 0.28, 0.13); chime(659.25, 0.3, 0.26, 0.26); chime(783.99, 0.45, 0.26, 0.39) },
  /* גביש שקופץ למקומו במסך הסיום: כל גביש גבוה מהקודם */
  pop(i: number): void {
    const f = LADDER[Math.min(Math.max(i, 0), LADDER.length - 1)]
    chime(f * 1.5, 0.2, 0.3)
    tone(f * 3, 0.12, 'sine', 0.08, 0.04)
  },
  /* סוף הפרק. סיפור פתוח: שני צלילים רכים ועולים (מזמין לנסות שוב). סיפור שנסגר: תרועה — ארבעה צלילים עולים, אקורד ונצנוץ.
     חמישה גבישים: אותה תרועה, ואחריה משפט שני גבוה יותר ונצנוץ ארוך */
  end(kind: 'open' | 'closed' | 'radiant'): void {
    if (kind === 'open') { chime(523.25, 0.4, 0.3); chime(659.25, 0.55, 0.26, 0.2); return }
    ;[392, 523.25, 659.25, 783.99].forEach((f, i) => chime(f, 0.2, 0.36, i * 0.11))
    ;[523.25, 659.25, 783.99, 1046.5].forEach((f) => chime(f, 1.1, 0.24, 0.5))
    sparkle([1568, 2093, 2637], 0.72)
    if (kind === 'radiant') {
      /* אחרי שחמשת הגבישים קפצו למקומם (מסך הסיום: 1.25 עד 2.4 שניות) */
      ;[659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => chime(f, 0.2, 0.3, 2.6 + i * 0.1))
      ;[783.99, 1046.5, 1318.5, 1568].forEach((f) => chime(f, 1.3, 0.2, 3.05))
      sparkle([2093, 2637, 3136, 3520, 4186], 3.25, 0.07)
    }
  },
  /* איסוף 3 קריסטלים להיתוך: משב עולה עדין ושלושה צלילי קריסטל קצרים שמכינים לרגע ההתחברות */
  fusionCharge(): void {
    swish(0.45, 700, 2600, 0.75, 0, 1.0, 0.55)
    ;[523.25, 659.25, 783.99].forEach((f, i) => chime(f, 0.22, 0.24, 0.14 + i * 0.16))
  },
  /* רגע ההתחברות של קריסטל-העל (3 קריסטלים): פיצוץ שמח ומיידי — אקורד מז'ור בהיר, פופ קונפטי, עלייה חגיגית ונצנוץ גבוה */
  fusionBurst(): void {
    swish(0.14, 900, 3800, 0.9, 0, 1.1, 0.25)
    ;[523.25, 659.25, 783.99, 1046.5].forEach((f) => chime(f, 0.55, 0.34, 0))
    ;[659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => chime(f, 0.28, 0.32, 0.08 + i * 0.075))
    ;[783.99, 1046.5, 1318.5, 1568].forEach((f) => chime(f, 0.95, 0.22, 0.38))
    sparkle([1568, 2093, 2637, 3136], 0.36, 0.055, 0.25)
  },
  /* הישג שיא (5 קריסטלים מלאים): תרועה רחבה ושמחה במיוחד — אקורד מז'ור-9 מלא, עלייה כפולה וגשם נצנוצים */
  masteryBurst(): void {
    swish(0.18, 800, 4200, 1.0, 0, 1.0, 0.25)
    ;[523.25, 659.25, 783.99, 1046.5, 1174.66].forEach((f) => chime(f, 0.65, 0.32, 0))
    ;[523.25, 659.25, 783.99, 1046.5, 1318.5, 1568].forEach((f, i) => chime(f, 0.3, 0.3, 0.07 + i * 0.065))
    ;[783.99, 1046.5, 1318.5, 1568, 2093].forEach((f) => chime(f, 1.15, 0.22, 0.46))
    sparkle([1568, 2093, 2637, 3136, 3520, 4186], 0.44, 0.055, 0.26)
  },
}
function vibrate(ms: number): void {
  try { if (cfg().haptic && navigator.vibrate) navigator.vibrate(ms) } catch { /* ignore */ }
}

/* ── חלקיקים: canvas אחד על כל המסך ── */
interface Part { x: number; y: number; vx: number; vy: number; g: number; drag?: number; life: number; max: number; size: number; color: string; shape: 'dot' | 'shard' | 'rect' | 'star' | 'square'; rot: number; vr: number }
/* הצבעים נקראים מהטוקנים בזמן ריצה (canvas לא מכיר var()). נשמרים אחרי הקריאה המוצלחת הראשונה */
function palette(tokens: readonly `--${string}`[]): () => string[] {
  let cached: string[] | null = null
  return () => {
    if (cached) return cached
    const colors = tokens.map((t) => tokenRgba(t, 1))
    if (tokenValue(tokens[0])) cached = colors
    return colors
  }
}
/* שברי גביש ושובל המעוף: צבעי הקריסטל */
const partColors = palette(['--color-holo', '--color-crystal-full-bottom', '--color-holo', '--color-human', '--color-crystal-empty'])
/* קונפטי של סיפור שנסגר */
/* קונפטי: פלטה עליזה יותר — תכלת, כתום, סגול, צהוב, ורוד וירוק (צבעים קיימים מהטוקנים, בלי ערך חדש) */
const confettiColors = palette(['--color-holo', '--color-human', '--color-machine-deep', '--subject-math', '--subject-literature', '--color-correct', '--color-crystal-full-bottom', '--color-machine'])
const CONFETTI_SHAPES = ['rect', 'star', 'square', 'shard'] as const
let canvas: HTMLCanvasElement | null = null
let ctx: CanvasRenderingContext2D | null = null
const parts: Part[] = []
let raf = 0
let W = 0
let H = 0
/* הזמן האחרון שנמדד בפריים של חלקיקים — למדידת ביצועים בבדיקות (window.__holoFx) */
let frameLog: number[] | null = null

function ensureCanvas(): CanvasRenderingContext2D | null {
  if (!isBrowser) return null
  if (canvas && canvas.isConnected && ctx) return ctx
  canvas = document.createElement('canvas')
  canvas.setAttribute('aria-hidden', 'true')
  canvas.setAttribute('data-game-feel-fx', '')
  canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:85;'
  document.body.appendChild(canvas)
  ctx = canvas.getContext('2d')
  sizeCanvas()
  window.addEventListener('resize', sizeCanvas)
  return ctx
}
function sizeCanvas(): void {
  if (!canvas || !ctx) return
  const d = Math.min(2, window.devicePixelRatio || 1)
  W = window.innerWidth
  H = window.innerHeight
  canvas.width = Math.round(W * d)
  canvas.height = Math.round(H * d)
  ctx.setTransform(d, 0, 0, d, 0, 0)
}
function addPart(p: Part): void {
  parts.push(p)
  if (!raf) raf = requestAnimationFrame(tick)
}
/* נקודות הכוכב (רדיוס 1), מחושבות פעם אחת ולא לכל חלקיק בכל פריים */
const STAR = Array.from({ length: 10 }, (_, k) => { const r = k % 2 ? 0.45 : 1; const a = (k * Math.PI) / 5 - Math.PI / 2; return [Math.cos(a) * r, Math.sin(a) * r] as const })
/* פריים של חלקיקים. במחשב חלש זה רץ בכל פריים לאורך כל מסך הסיום (גלי קונפטי), ולכן בלי הקצאות ובלי שמירה ושחזור של
   מצב הציור לכל חלקיק: טרנספורמציה אחת (מיקום וסיבוב) לכל חלקיק, וחלקיק שמחוץ למסך (קונפטי שעוד לא נפל לתוכו) לא מצויר */
function tick(now: number): void {
  const c = ctx
  if (!c) { raf = 0; return }
  frameLog?.push(now)
  const dpr = canvas ? canvas.width / Math.max(1, W) : 1
  c.setTransform(dpr, 0, 0, dpr, 0, 0)
  c.clearRect(0, 0, W, H)
  let alive = 0
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    if (p.life >= p.max) continue
    parts[alive++] = p
    p.life++
    const d = p.drag ?? 0.98
    p.vx *= d
    p.vy = p.vy * d + p.g
    p.x += p.vx
    p.y += p.vy
    p.rot += p.vr
    const m = p.size + 2
    if (p.y < -m || p.y > H + m || p.x < -m || p.x > W + m) continue
    c.globalAlpha = Math.max(0, Math.min(1, (1 - p.life / p.max) * 1.5))
    c.fillStyle = p.color
    const cos = Math.cos(p.rot) * dpr, sin = Math.sin(p.rot) * dpr
    c.setTransform(cos, sin, -sin, cos, p.x * dpr, p.y * dpr)
    const z = p.size
    if (p.shape === 'dot') { c.beginPath(); c.arc(0, 0, z, 0, 6.2832); c.fill() }
    else if (p.shape === 'shard') { c.beginPath(); c.moveTo(0, -z); c.lineTo(z * 0.6, 0); c.lineTo(0, z); c.lineTo(-z * 0.6, 0); c.closePath(); c.fill() }
    else if (p.shape === 'star') { c.beginPath(); for (const [x, y] of STAR) c.lineTo(x * z, y * z); c.closePath(); c.fill() }
    else if (p.shape === 'square') c.fillRect(-z / 2, -z / 2, z, z)
    else c.fillRect(-z / 2, -z / 4, z, z / 2)
  }
  parts.length = alive
  c.setTransform(dpr, 0, 0, dpr, 0, 0)
  c.globalAlpha = 1
  raf = parts.length ? requestAnimationFrame(tick) : 0
}
export function burst(x: number, y: number, n: number, kind: 'shard' | 'dot'): void {
  if (prefersReducedMotion() || n <= 0 || !ensureCanvas()) return
  const PCOL = partColors()
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2
    const sp = (kind === 'shard' ? 2 : 1.2) + Math.random() * (kind === 'shard' ? 4 : 2.4)
    addPart({
      x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - (kind === 'shard' ? 1.4 : 0.4), g: kind === 'shard' ? 0.13 : 0.03,
      life: 0, max: 34 + Math.random() * 26, size: kind === 'shard' ? 3 + Math.random() * 3 : 1.4 + Math.random() * 1.8,
      color: PCOL[i % PCOL.length], shape: kind === 'shard' ? 'shard' : 'dot', rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3,
    })
  }
}
function trailDot(x: number, y: number): void {
  const PCOL = partColors()
  addPart({ x: x + (Math.random() - 0.5) * 8, y: y + (Math.random() - 0.5) * 8, vx: (Math.random() - 0.5) * 0.5, vy: (Math.random() - 0.5) * 0.5, g: 0, life: 0, max: 24, size: 1.4 + Math.random() * 2, color: PCOL[Math.floor(Math.random() * PCOL.length)], shape: 'dot', rot: 0, vr: 0 })
}
export function confetti(n: number): void {
  if (prefersReducedMotion() || n <= 0 || !ensureCanvas()) return
  const CCOL = confettiColors()
  for (let i = 0; i < n; i++) {
    addPart({
      x: Math.random() * W, y: -12 - Math.random() * H * 0.45, vx: (Math.random() - 0.5) * 1.6, vy: 1.4 + Math.random() * 2.4, g: 0.025, drag: 0.995,
      life: 0, max: 190 + Math.random() * 90, size: 4 + Math.random() * 4, color: CCOL[i % CCOL.length], shape: CONFETTI_SHAPES[i % CONFETTI_SHAPES.length], rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.25,
    })
  }
}
/* פיצוץ חגיגי מנקודה (הצלחה באתגר): קונפטי צבעוני שנזרק גבוה ולצדדים ומרחף בכיף */
export function party(x: number, y: number, n: number): void {
  if (prefersReducedMotion() || n <= 0 || !ensureCanvas()) return
  const CCOL = confettiColors()
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.75
    const sp = 4 + Math.random() * 8.5
    addPart({
      x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 2.6, g: 0.16, drag: 0.972,
      life: 0, max: 72 + Math.random() * 44, size: 5 + Math.random() * 5, color: CCOL[i % CCOL.length], shape: CONFETTI_SHAPES[i % CONFETTI_SHAPES.length], rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.5,
    })
  }
}
/* פיצוץ קונפטי צבעוני ב-360° ממרכז ההיתוך — מפזר הרבה חלקיקים צבעוניים שמרחפים לאט אחרי ההדף */
export function confettiBurst(x: number, y: number, n: number): void {
  if (prefersReducedMotion() || n <= 0 || !ensureCanvas()) return
  const CCOL = confettiColors()
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2
    const sp = 4 + Math.random() * 11
    addPart({
      x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 2.2, g: 0.14, drag: 0.968,
      life: 0, max: 95 + Math.random() * 65, size: 5 + Math.random() * 6,
      color: CCOL[i % CCOL.length], shape: CONFETTI_SHAPES[i % CONFETTI_SHAPES.length],
      rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.45,
    })
  }
}
/* שני "תותחי קונפטי" מהפינות התחתונות של המסך, פנימה ולמעלה (סוף הפרק) */
export function cannons(n: number): void {
  if (prefersReducedMotion() || n <= 0 || !ensureCanvas()) return
  const CCOL = confettiColors()
  for (let i = 0; i < n; i++) {
    const left = i % 2 === 0
    const a = (left ? -Math.PI / 3 : (-2 * Math.PI) / 3) + (Math.random() - 0.5) * 0.7
    const sp = 9 + Math.random() * 11
    addPart({
      x: left ? -6 : W + 6, y: H * (0.78 + Math.random() * 0.2), vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, g: 0.17, drag: 0.985,
      life: 0, max: 130 + Math.random() * 80, size: 5 + Math.random() * 5, color: CCOL[i % CCOL.length], shape: CONFETTI_SHAPES[i % CONFETTI_SHAPES.length], rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
    })
  }
}

/* אלמנט שהופיע בתחתית פאנל האתגר (רמז, הסבר, "המשך") נגלל לתוך התצוגה. קבוע: ref שמופעל פעם אחת בהרכבה */
export const revealEl = (el: HTMLElement | null): void => {
  el?.scrollIntoView?.({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
}

/* ── תנועות ── */
export function wobble(el: Element | null): void {
  if (!el || prefersReducedMotion() || typeof el.animate !== 'function') return
  const a = state.level === 'gentle' ? 3 : 7
  try {
    el.animate(
      [{ transform: 'translateX(0)' }, { transform: `translateX(${a}px)` }, { transform: `translateX(${-a}px)` }, { transform: `translateX(${a / 2}px)` }, { transform: 'translateX(0)' }],
      { duration: 340, easing: 'ease-out' },
    )
  } catch { /* ignore */ }
}
export function shakeScreen(): void {
  if (prefersReducedMotion() || !cfg().shake) return
  const el = document.querySelector('.holo-scene-root')
  if (!el || typeof el.animate !== 'function') return
  try {
    el.animate(
      [{ transform: 'translate(0,0)' }, { transform: 'translate(-4px,1px)' }, { transform: 'translate(4px,-1px)' }, { transform: 'translate(-2px,0)' }, { transform: 'translate(0,0)' }],
      { duration: 280, easing: 'ease-out' },
    )
  } catch { /* ignore */ }
}
/* כניסה מודגשת של האתגר האחרון */
export function bigEntrance(el: Element | null): void {
  if (!cfg().bigIntro || prefersReducedMotion() || !el || typeof el.animate !== 'function') return
  try {
    el.animate(
      [{ transform: 'scale(.92)', opacity: 0.3 }, { transform: 'scale(1.03)', opacity: 1 }, { transform: 'scale(1)', opacity: 1 }],
      { duration: 520, easing: 'cubic-bezier(.2,1.2,.4,1)' },
    )
  } catch { /* ignore */ }
  if (cfg().stinger) sounds.big()
}

/* ── ד"ר הולו: הבעה קצרה ואז חזרה לרגילה ── */
let moodTimer: ReturnType<typeof setTimeout> | undefined
export function setMood(mood: HoloMood): void {
  if (moodTimer) clearTimeout(moodTimer)
  set({ mood })
  if (mood !== 'neutral') moodTimer = setTimeout(() => set({ mood: 'neutral' }), 1600)
}

/* ── אירועי המילוי: ה-HUD מאזין, כדי שהשקע יתמלא כשהגביש מגיע ── */
export const GEM_ARRIVED = 'holo-gem-arrived'
const gemTarget = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-gem-target]') ?? document.querySelector<HTMLElement>('[data-gem-bar]')

function arrive(): void {
  sounds.drop()
  window.dispatchEvent(new Event(GEM_ARRIVED))
}

/* הגביש שעף: קריסטל תכול מלא, באותה צורה כמו ברכיב Gem */
const GEM_SVG = gemSvgMarkup()
const activeFlyers = new Set<(syncHud: boolean) => void>()

/* ניקוי מיידי של כל הקונפטי, החלקיקים והקריסטלים המעופפים (במעבר לדף הבא או ביציאה מהשיעור) */
export function clearFx(syncHud = false): void {
  parts.length = 0
  if (raf) { cancelAnimationFrame(raf); raf = 0 }
  if (ctx) {
    const dpr = canvas ? canvas.width / Math.max(1, W) : 1
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)
  }
  for (const cancel of [...activeFlyers]) cancel(syncHud)
  activeFlyers.clear()
  if (isBrowser) {
    document.querySelectorAll('[data-gem-flyer]').forEach((el) => el.remove())
  }
}

/* מעוף הגביש מהתשובה אל השקע שמתמלא. לא חוסם: המשחק ממשיך בלעדיו */
export function flyGem(from: Element | null, gain: number): void {
  const c = cfg()
  const target = isBrowser ? gemTarget() : null
  /* בלי מעוף: המילוי מיד, אבל אחרי שהמונה קיבל את הערך החדש (אותה לחיצה עדיין מתעדכנת) */
  if (!from || !target || prefersReducedMotion()) { window.setTimeout(arrive, 0); return }
  const a = from.getBoundingClientRect()
  const b = target.getBoundingClientRect()
  const sx = a.left + a.width / 2
  const sy = a.top + a.height / 2
  const ex = b.left + b.width / 2
  const ey = b.top + b.height / 2
  const w = Math.max(18, b.width)
  const h = (w * GEM_VIEW_H) / GEM_VIEW_W
  const endScale = gain >= 1 ? 1 : 0.65
  const el = document.createElement('div')
  el.setAttribute('data-gem-flyer', '')
  el.style.cssText = `position:fixed;left:0;top:0;z-index:86;pointer-events:none;transform-origin:center;will-change:transform;width:${w}px;height:${h}px;`
  el.innerHTML = GEM_SVG
  document.body.appendChild(el)
  const dist = Math.hypot(ex - sx, ey - sy)
  const cx = (sx + ex) / 2 + c.arc * dist * 0.22
  const cy = Math.min(sy, ey) - c.arc * dist * 0.55
  if (c.particles) burst(sx, sy, Math.round(c.particles * 0.4), 'dot')
  const t0 = performance.now()
  let done = false
  let flyRaf = 0
  let fallbackTimer = 0
  const cancel = (syncHud: boolean) => {
    if (done) return
    done = true
    activeFlyers.delete(cancel)
    cancelAnimationFrame(flyRaf)
    window.clearTimeout(fallbackTimer)
    el.remove()
    if (syncHud) window.dispatchEvent(new Event(GEM_ARRIVED))
  }
  const finish = () => {
    if (done) return
    done = true
    activeFlyers.delete(cancel)
    cancelAnimationFrame(flyRaf)
    window.clearTimeout(fallbackTimer)
    el.remove()
    arrive()
  }
  activeFlyers.add(cancel)
  const step = (now: number) => {
    if (done) return
    const t = Math.min(1, (now - t0) / c.flightMs)
    const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
    const u = 1 - e
    const x = u * u * sx + 2 * u * e * cx + e * e * ex
    const y = u * u * sy + 2 * u * e * cy + e * e * ey
    const sc = 1.9 - (1.9 - endScale) * e
    const rot = c.trail ? 360 * e : 0
    el.style.transform = `translate(${x - w / 2}px,${y - h / 2}px) scale(${sc}) rotate(${rot}deg)`
    if (c.trail && t < 0.97 && ensureCanvas()) trailDot(x, y)
    frameLog?.push(now)
    if (t < 1) flyRaf = requestAnimationFrame(step)
    else finish()
  }
  flyRaf = requestAnimationFrame(step)
  /* לשונית ברקע: requestAnimationFrame קופא. המילוי לא מחכה לו */
  fallbackTimer = window.setTimeout(finish, c.flightMs + 400)
}

/* גביש שמתמלא עד הסוף: הבזק, שברי גביש וצליל */
export function gemCompleted(socket: Element | null): void {
  sounds.gem()
  vibrate(18)
  const c = cfg()
  if (socket && c.particles && !prefersReducedMotion()) {
    const r = socket.getBoundingClientRect()
    burst(r.left + r.width / 2, r.top + r.height / 2, c.particles, 'shard')
  }
}

/* ── רגעי המשוב ── */
const STREAK_MIN = 3
export const STREAK_EVENT = 'holo-streak'

/* קפיצת שמחה עדינה לאלמנט שהצליח (לא חוסמת, שומרת על קריאות) */
export function celebratePop(el: Element | null): void {
  if (!el || !cfg().squash || prefersReducedMotion() || typeof el.animate !== 'function') return
  try {
    el.animate(
      [{ transform: 'scale(1)' }, { transform: 'scale(1.038)' }, { transform: 'scale(0.992)' }, { transform: 'scale(1)' }],
      { duration: 300, easing: 'cubic-bezier(.2,1.4,.4,1)' },
    )
  } catch { /* ignore */ }
}

/* תשובה נכונה. clean=false: הצלחה אחרי טעות — לא מאריך רצף. gain: כמה גבישים נוספו (0 = בלי מעוף) */
export function feelCorrect(opts: { from?: Element | null; gain: number; clean: boolean }): void {
  const streak = opts.clean ? state.streak + 1 : 0
  set({ streak })
  sounds.correct(opts.clean ? streak : 1)
  vibrate(14)
  setMood('happy')
  /* פיצוץ קונפטי חגיגי מהמקום שבו נענתה התשובה (או ממרכז המסך) + מטר קונפטי קל מלמעלה */
  const c = cfg()
  const origin = opts.from ?? document.querySelector('[data-puzzle-panel]')
  celebratePop(origin)
  if (c.particles && !prefersReducedMotion()) {
    const r = origin?.getBoundingClientRect()
    const ox = r ? r.left + r.width / 2 : (isBrowser ? window.innerWidth / 2 : 0)
    const oy = r ? r.top + Math.min(r.height / 2, 120) : (isBrowser ? window.innerHeight * 0.45 : 0)
    party(ox, oy, Math.round(c.particles * (opts.clean ? 2.5 : 1.5)))
    if (opts.clean) confetti(Math.round(c.particles * 0.7))
  }
  if (opts.gain > 0) flyGem(opts.from ?? null, opts.gain)
  if (c.streak && opts.clean && streak >= STREAK_MIN) {
    window.dispatchEvent(new CustomEvent(STREAK_EVENT, { detail: { streak } }))
    sounds.streak()
    if (c.particles && !prefersReducedMotion()) cannons(Math.round(c.particles * 0.8))
    shakeScreen()
  }
}
/* טעות: נדנוד רך, צליל עמום, ד"ר הולו חושב. בלי הבזק אדום */
export function feelWrong(el?: Element | null): void {
  set({ streak: 0 })
  sounds.wrong()
  setMood('thinking')
  wobble(el ?? document.querySelector('[data-puzzle-panel]'))
}

/* למדידה בבדיקות הביצועים בלבד */
if (isBrowser) {
  ;(window as unknown as { __holoFx?: unknown }).__holoFx = {
    startLog(): void { frameLog = [] },
    stopLog(): number[] { const l = frameLog ?? []; frameLog = null; return l },
    level: () => state.level,
    setLevel: setFeelLevel,
    confetti,
    party,
    cannons,
    page: sounds.page,
    flyGem,
    setMood,
  }
}
