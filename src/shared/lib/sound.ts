import { useSyncExternalStore } from 'react'

/* ── מערכת סאונד מרכזית ל-HoloAcademy ─────────────────────────────────────────
   Web Audio API: כל ניגון = BufferSource חדש → סאונדים קצרים (click/good) נשמעים
   ברצף מהיר בלי לחתוך זה את זה. סאונדים ארוכים (win/fusion/portal/wormhole) — אם
   מופעלים שוב לפני שנגמרו, ה-source הקודם נעצר (איפוס). preload פעם אחת.
   Autoplay: ה-AudioContext נוצר suspended ומתעורר (resume) ב-user-gesture הראשון.
   mute/volume נשמרים ב-localStorage. כשל טעינה (404)/קובץ חסר → **fallback סינתטי**
   (osc/noise ב-Web Audio) כך ששום צליל לא "נעלם". 'click', 'reveal' ו-'welcome' מסונתזים תמיד (בלי קובץ).
   אין צליל ריחוף (לבקשת המשתמש): ריחוף מעל כפתור מתבטא רק ויזואלית (index.css).
   ─────────────────────────────────────────────────────────────────────────── */

export type SoundName = 'click' | 'good' | 'win' | 'error' | 'fusion' | 'portal' | 'wormhole' | 'type' | 'reveal' | 'welcome'

/* 'click'/'reveal'/'welcome' ללא קובץ → תמיד סינתזה. Partial כי לא לכל שם יש קובץ. */
const FILES: Partial<Record<SoundName, string>> = {
  good: '/sounds/good.mp3',
  win: '/sounds/crystal_win.mp3',
  error: '/sounds/digital_error.mp3',
  fusion: '/sounds/3fusion.mp3',
  portal: '/sounds/portal_neon.wav',
  wormhole: '/sounds/wormhole.mp3',
  type: '/sounds/type.wav',
}

/* נטענים מראש רק הצלילים שמתנגנים היום מקובץ: היציאה מהמעבדה וחור התולעת (כ-350KB במקום כ-600KB).
   שאר הקבצים נטענים בפעם הראשונה שמבקשים אותם, ועד אז מתנגן הצליל המסונתז. */
const PRELOAD: SoundName[] = ['portal', 'wormhole']

/* ארוכים — ניגון יחיד שמתאפס אם מופעל שוב לפני שנגמר */
const LONG = new Set<SoundName>(['win', 'fusion', 'portal', 'wormhole'])

const MUTED_KEY = 'holo_sound_muted'
const VOLUME_KEY = 'holo_sound_volume'

const isBrowser = typeof window !== 'undefined'

/* הבחירה בהשתקה נשמרת לכל תלמיד/ה: במחשב כיתתי משותף אותו דפדפן משרת כמה תלמידים. בלי זהות — מפתח כללי */
let mutedKey = MUTED_KEY
function loadMuted(): boolean {
  try { return localStorage.getItem(mutedKey) === '1' } catch { return false }
}
function loadVolume(): number {
  try {
    const v = parseFloat(localStorage.getItem(VOLUME_KEY) ?? '')
    return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.7
  } catch { return 0.7 }
}

let muted = isBrowser ? loadMuted() : false
let volume = isBrowser ? loadVolume() : 0.7

let ctx: AudioContext | null = null
const buffers: Partial<Record<SoundName, AudioBuffer>> = {}
const activeLong: Partial<Record<SoundName, AudioBufferSourceNode>> = {}
let preloadStarted = false

/* מנוי לשינויי mute/volume (לכפתורי ה-UI) */
const listeners = new Set<() => void>()
function emit() { listeners.forEach((l) => l()) }

function getCtx(): AudioContext | null {
  if (!isBrowser) return null
  if (!ctx) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return null
    try { ctx = new AC() } catch { return null }
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
  return ctx
}

/* קונטקסט השמע המשותף — גם הצלילים המסונתזים של תחושת המשחק משתמשים בו */
export const getAudioContext = (): AudioContext | null => getCtx()

/* קבצים שהטעינה שלהם כבר התחילה (גם אם נכשלה): כל קובץ מתבקש פעם אחת */
const requested = new Set<SoundName>()

async function decodeOne(name: SoundName, ac: AudioContext) {
  const url = FILES[name]
  if (!url) return /* אין קובץ (למשל click) → סינתזה בלבד */
  if (requested.has(name)) return
  requested.add(name)
  try {
    const res = await fetch(url)
    if (!res.ok) return /* 404 → יישאר ללא buffer → fallback סינתטי בזמן ניגון */
    const arr = await res.arrayBuffer()
    buffers[name] = await ac.decodeAudioData(arr)
  } catch { /* כשל → fallback סינתטי */ }
}

/* כשהדפדפן פנוי (ולכל היותר אחרי 2 שניות): הורדת הצלילים לא מתחרה בקוד, בגופנים ובתמונות של המסך הראשון */
function whenIdle(run: () => void) {
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback
  if (ric) ric(run, { timeout: 2000 })
  else window.setTimeout(run, 300)
}

/* preload של הצלילים שב-PRELOAD, פעם אחת */
export function initSound() {
  if (!isBrowser || preloadStarted) return
  preloadStarted = true
  const ac = getCtx()
  if (!ac) return
  whenIdle(() => { PRELOAD.forEach((name) => { void decodeOne(name, ac) }) })
}

/* התעוררות ב-user-gesture ראשון (autoplay policy) — מאזין חד-פעמי */
let unlockBound = false
function bindUnlock() {
  if (!isBrowser || unlockBound) return
  unlockBound = true
  const unlock = () => {
    initSound()
    const ac = getCtx()
    if (ac) {
      const warm = () => {
        /* ניגון buffer שקט בתוך ה-gesture — מפעיל את פלט האודיו במלואו (חלק מהדפדפנים
           דורשים ניגון בפועל, לא רק resume) כך שצליל ההקלדה הראשון לא נחסם */
        try {
          const b = ac.createBuffer(1, 1, ac.sampleRate)
          const s = ac.createBufferSource()
          s.buffer = b
          s.connect(ac.destination)
          s.start(0)
        } catch { /* noop */ }
      }
      if (ac.state === 'suspended') void ac.resume().then(warm).catch(() => {})
      else warm()
    }
    window.removeEventListener('pointerdown', unlock)
    window.removeEventListener('keydown', unlock)
    window.removeEventListener('touchstart', unlock)
  }
  window.addEventListener('pointerdown', unlock)
  window.addEventListener('keydown', unlock)
  window.addEventListener('touchstart', unlock)
}
if (isBrowser) bindUnlock()

/* ── fallback סינתטי ─────────────────────────────────────────────────────────
   מנגן קירוב מסונתז (oscillator/noise) כשאין buffer — קובץ חסר/נכשל, או צליל
   שאין לו קובץ. כך שום שם צליל לא "נעלם". עוצמה כפופה ל-volume הגלובלי. */
function synth(name: SoundName) {
  const ac = getCtx()
  if (!ac) return
  const t0 = ac.currentTime
  const out = ac.createGain()
  out.gain.value = volume
  out.connect(ac.destination)

  const beep = (freq: number, dur: number, type: OscillatorType, peak: number, slideTo?: number, attack = 0.006, when = 0) => {
    const t = t0 + when
    const o = ac.createOscillator()
    const g = ac.createGain()
    o.type = type
    o.frequency.setValueAtTime(freq, t)
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(1, slideTo), t + dur)
    g.gain.setValueAtTime(0.0001, t)
    g.gain.linearRampToValueAtTime(peak, t + attack)
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    o.connect(g).connect(out)
    o.start(t)
    o.stop(t + dur + 0.02)
  }
  /* פעמון: יסוד ועוד שני עליונים — אותו גוון כמו צלילי המשחק (gameFeel) */
  const bell = (freq: number, dur: number, peak: number, when = 0) => {
    beep(freq, dur, 'sine', peak, undefined, 0.008, when)
    beep(freq * 2, dur * 0.6, 'sine', peak * 0.28, undefined, 0.008, when)
    beep(freq * 3, dur * 0.35, 'triangle', peak * 0.1, undefined, 0.008, when)
  }
  const noise = (dur: number, peak: number) => {
    const b = ac.createBuffer(1, Math.max(1, Math.floor(ac.sampleRate * dur)), ac.sampleRate)
    const d = b.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
    const s = ac.createBufferSource()
    const g = ac.createGain()
    s.buffer = b
    g.gain.setValueAtTime(peak, t0)
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
    s.connect(g).connect(out)
    s.start(t0)
  }

  switch (name) {
    /* לחיצה: "בועה" קצרה ורכה שעולה. החליפה את הקובץ digital_click.wav (לבקשת המשתמש); שקטה, כי היא מתנגנת בכל לחיצה */
    case 'click': beep(520, 0.07, 'sine', 0.09, 900, 0.004); break
    /* fallback סינתטי תואם לקובץ החדש — סינוס רך עם גלישה, לא square נוקשה */
    case 'type': beep(520, 0.05, 'sine', 0.06, 340, 0.004); break
    /* צליל "חומריאליזציה" עדין מאוד — מלווה את אנימציית פתיחת החלונות (DigitalEntrance) */
    case 'reveal': beep(950, 0.16, 'sine', 0.045, 1500, 0.02); break
    case 'error': beep(300, 0.32, 'sawtooth', 0.38, 120); break
    case 'good': beep(660, 0.12, 'sine', 0.32, 880); break
    case 'win': beep(523, 0.14, 'triangle', 0.32); beep(784, 0.2, 'triangle', 0.28, 988); break
    case 'fusion': beep(300, 0.4, 'triangle', 0.3, 1200); noise(0.3, 0.12); break
    case 'portal': beep(180, 0.5, 'sine', 0.32, 900); noise(0.4, 0.14); break
    /* פיצוץ הספלאש — בום תת-נמוך קומפקטי + הדף רעש קצר */
    /* צליל הכניסה למשתמש (אחרי התחברות): שלושה פעמונים עולים (דו, מי, סול) ונצנוץ קטן בסוף. הוחלף לבקשת המשתמש */
    case 'welcome':
      bell(523.25, 0.24, 0.13)
      bell(659.25, 0.24, 0.11, 0.1)
      bell(783.99, 0.6, 0.11, 0.2)
      bell(1568, 0.22, 0.05, 0.4)
      bell(2093, 0.3, 0.05, 0.46)
      break
    /* רעם נמוך + בום תת-צונח — בלי סוויפ גבוה (שריקה) */
    case 'wormhole': beep(55, 0.5, 'sine', 0.26, 62); noise(0.5, 0.2); beep(90, 1.0, 'sine', 0.45, 34); noise(0.9, 0.26); break
    default: beep(440, 0.05, 'triangle', 0.28)
  }
}

/* הניגון בפועל — מניח ש-ac כבר 'running'. buffer אם נטען, אחרת fallback סינתטי. */
function renderSound(name: SoundName, ac: AudioContext) {
  const buf = buffers[name]
  if (!buf) {
    synth(name) /* אין buffer (חסר/נכשל/בלי קובץ/עוד לא נטען) → סינתזה */
    void decodeOne(name, ac) /* קובץ שלא נטען מראש נטען עכשיו, לפעם הבאה */
    return
  }
  try {
    if (LONG.has(name)) {
      const prev = activeLong[name]
      if (prev) { try { prev.stop() } catch { /* כבר נעצר */ } }
    }
    const src = ac.createBufferSource()
    src.buffer = buf
    const gain = ac.createGain()
    gain.gain.value = volume
    src.connect(gain).connect(ac.destination)
    src.start(0)
    if (LONG.has(name)) {
      activeLong[name] = src
      src.onended = () => { if (activeLong[name] === src) delete activeLong[name] }
    }
  } catch { /* דילוג שקט */ }
}

export function playSound(name: SoundName) {
  if (!isBrowser || muted) return
  const ac = getCtx()
  if (!ac) return
  /* קונטקסט מושהה (autoplay policy, או resume עדיין באוויר) — לנגן על קונטקסט מושהה
     גורם לדפדפן להשמיט את הצליל בשקט (הבאג של "צליל ההקלדה נעלם בשקופית הראשונה").
     לכן: מחכים לסיום ה-resume ואז מנגנים. אם אין עדיין user-gesture — resume נדחה
     והצליל פשוט לא יישמע (התנהגות תקינה), עד שהאינטראקציה הראשונה תשחרר. */
  if (ac.state !== 'running') {
    ac.resume().then(() => { if (ac.state === 'running') renderSound(name, ac) }).catch(() => {})
    return
  }
  renderSound(name, ac)
}

const INTERACTIVE = 'button, [role="button"], a[href], summary, input[type="checkbox"], input[type="radio"]'

/* עוקף/משתיק פר-אלמנט: data-holo-silent (או אב עם התכונה) → ללא צליל;
   data-holo-sound="name" → מנגן שם צליל אחר במקום 'click'. */
function holoTarget(e: Event): { el: HTMLElement; sound: SoundName } | null {
  const src = e.target as HTMLElement | null
  const el = src?.closest?.(INTERACTIVE) as HTMLElement | null
  if (!el) return null
  if ((el as HTMLButtonElement).disabled) return null
  if (el.getAttribute('aria-disabled') === 'true') return null
  if (el.hasAttribute('data-holo-silent') || el.closest('[data-holo-silent]')) return null
  const custom = el.getAttribute('data-holo-sound')
  return { el, sound: (custom as SoundName) || 'click' }
}

/* צליל לחיצה גלובלי — מאזין יחיד (capture) בכל האפליקציה (מורה/תלמיד/משחק).
   pointerdown → click (או data-holo-sound). בלי צליל ריחוף. מותקן פעם אחת. */
let clickBound = false
export function installGlobalClickSound() {
  if (!isBrowser || clickBound) return
  clickBound = true

  document.addEventListener('pointerdown', (e) => {
    const hit = holoTarget(e)
    if (hit) playSound(hit.sound)
  }, true)

}

export function isMuted() { return muted }
export function getVolume() { return volume }

export function setMuted(v: boolean) {
  muted = v
  try { localStorage.setItem(mutedKey, v ? '1' : '0') } catch { /* noop */ }
  emit()
}
/* התלמיד/ה המחובר/ת לפי הטוקן (בלי אימות: רק כדי לדעת של מי ההעדפה) */
export function setSoundOwnerFromToken() {
  try {
    const token = sessionStorage.getItem('holo_token') ?? localStorage.getItem('holo_token')
    const payload = token ? JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { userId?: string } : null
    if (payload?.userId) setSoundOwner(payload.userId)
  } catch { /* נשאר המפתח הכללי */ }
}
/* נקרא כשיודעים מי התלמיד/ה: טוען את הבחירה השמורה שלו/ה */
export function setSoundOwner(ownerId: string | null) {
  mutedKey = ownerId ? `${MUTED_KEY}:${ownerId}` : MUTED_KEY
  muted = loadMuted()
  emit()
}
export function toggleMuted() { setMuted(!muted) }

export function setVolume(v: number) {
  volume = Math.min(1, Math.max(0, v))
  try { localStorage.setItem(VOLUME_KEY, String(volume)) } catch { /* noop */ }
  emit()
}

function subscribe(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb) } }

/* hook דק — קריאה/שינוי של mute/volume מכל רכיב, עם רינדור-מחדש בשינוי */
export function useSoundSettings() {
  const m = useSyncExternalStore(subscribe, () => muted, () => false)
  const v = useSyncExternalStore(subscribe, () => volume, () => 0.7)
  return { muted: m, volume: v, toggleMuted, setMuted, setVolume, play: playSound }
}
