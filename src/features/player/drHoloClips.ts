/* ד"ר הולו (הדמות החדשה, 2026-11): חצי גוף, כבר בגוון הולוגרפי. כל אנימציה היא MP4 על רקע שחור (השקיפות של המקור נצרבה על שחור,
   כי הדמות ממוזגת ב-screen והשחור הוא "אין אור"; כך גם דפדפן בלי וידאו שקוף מציג אותה נכון) + פריים ראשון כתמונה קבועה באותו שם.
   נטענים רק במסכי הפתיחה והסיכום. מקור: public/dr-holo/v2/<name>.{mp4,webp} */
import type { HoloMood } from './gameFeel/engine'
import { feelLevel, prefersReducedMotion } from './gameFeel/engine'

/* וידאו שלא התחיל לנגן אחרי הזמן הזה: נשארים עם התמונה */
export const HOLO_CLIP_START_TIMEOUT_MS = 5000

/* יחס הרוחב לגובה של הנכסים (896×706) */
export const HOLO_ASPECT = 896 / 706

/* האנימציות הקיימות (קובץ MP4 ותמונה קבועה לכל אחת):
   · welcome — ברוכים הבאים: ידיים פתוחות ודיבור (ברירת המחדל)
   · worried  — מודאג: ידיים אחוזות מול החזה, מבט הצידה ובחזרה. עדיין לא משויך למצב רוח (אין "מודאג" ברשימת מצבי הרוח)
   · scared   — פוחד: זרועות חובקות את הגוף, מבט מהיר הצידה. למצב "מפוחד"
   · troubled — מוטרד: יד על העורף, מבט למטה ובחזרה. למצב "כועס" (מדריך מוטרד, לא כועס)
   · confused — מבולבל: כפות ידיים פתוחות כלפי מעלה, ראש מוטה. עדיין לא משויך למצב רוח
   · startled — מופתע, בלי חיוך: כף יד אחת מורמת, גבות מורמות. עדיין לא משויך למצב רוח ("מופתע" מציג את surprised)
   · sad     — עצוב: מבט למטה ובחזרה אל הצופה, בפה סגור (אכזבה קלה שמזמינה לנסות שוב): לסיכום של סיפור שנשאר פתוח
   · thinking    — חושב: יד על הזקן, מבט למעלה ובחזרה אל הצופה
   · happy       — שמח: יד על החזה, חיוך בפה סגור והנהון קטן
   · celebrating — חוגג: אגודל למעלה והנהון מאשר
   · amused      — משועשע: ידיים מאחורי הגב וצחוק שקט בכתפיים
   · surprised   — מופתע: יד על מסגרת המשקפיים, גבות מורמות מעט
     (בחמש האלה תנוחת הידיים שונה בכל אחת, לבקשת המשתמש: בעמידה ובעצוב האצבעות צמודות מול המותן)
   · idle    — עמידה מחויכת עם מעט תנועה (חיוך בפה סגור, אצבעות צמודות, נשימה ומצמוץ): כשד"ר הולו ממתין ולא מדבר.
               לא קשורה למצב רוח: המסך מבקש אותה במפורש (עמוד הפתיחה והבית של התלמיד, PortalHero) */
export type HoloAnimation =
  | 'welcome' | 'idle'
  | 'thinking' | 'happy' | 'celebrating' | 'amused' | 'surprised'
  | 'sad' | 'worried' | 'scared' | 'troubled' | 'confused' | 'startled'

/* אנימציות דיבור (פה נע) — מותרות אך ורק בשיעור עם קריינות; ללא קריינות מוחלפות ב-idle (פה סגור) */
export const TALKING_ANIMATIONS: ReadonlySet<HoloAnimation> = new Set<HoloAnimation>(['welcome'])

/* האם השיעור כולל קריינות מוקלטת (TTS) — לפחות סצנה או סיום אחד עם audioUrl */
export function lessonHasNarration(gameData?: {
  scenes?: readonly { audioUrl?: string }[]
  endingGood?: { audioUrl?: string }
  endingBad?: { audioUrl?: string }
}): boolean {
  if (!gameData) return false
  return Boolean(
    gameData.scenes?.some((s) => Boolean(s.audioUrl))
    || gameData.endingGood?.audioUrl
    || gameData.endingBad?.audioUrl,
  )
}

/* איזו אנימציה לכל מצב רוח. מצב רוח בלי אנימציה משלו משתמש ב"ברוכים הבאים" רק כשמותר דיבור (שיעור עם קריינות), ואחרת ב-idle */
const ANIMATION_OF: Partial<Record<HoloMood, HoloAnimation>> = {
  scared: 'scared', angry: 'troubled', sad: 'sad',
  thinking: 'thinking', happy: 'happy', celebrating: 'celebrating', amused: 'amused', surprised: 'surprised',
}
/* animation: אנימציה שהמסך ביקש במפורש; גוברת על מצב הרוח (חוץ מאנימציות דיבור כשהשיעור ללא קריינות) */
export function resolveHoloAnimation(mood: HoloMood, animation?: HoloAnimation, allowTalking = false): HoloAnimation {
  const chosen = animation ?? ANIMATION_OF[mood] ?? (allowTalking ? 'welcome' : 'idle')
  if (!allowTalking && TALKING_ANIMATIONS.has(chosen)) return 'idle'
  return chosen
}

export function holoClipFor(mood: HoloMood, animation?: HoloAnimation, allowTalking = false): string {
  return `/dr-holo/v2/${resolveHoloAnimation(mood, animation, allowTalking)}.mp4`
}

export function holoStillFor(mood: HoloMood, animation?: HoloAnimation, allowTalking = false): string {
  return `/dr-holo/v2/${resolveHoloAnimation(mood, animation, allowTalking)}.webp`
}

/* מסך הסיכום מתחיל להיטען כשמתחיל האתגר האחרון, כדי שיהיה מוכן כשהוא מופיע: הרקעים של שני מצבי הסיפור (תמונה, וידאו כשמותר לזוז)
   ונכסי ד"ר הולו של שני המצבים */
export function preloadSummary(moods: readonly HoloMood[], stages: readonly { src: string; video?: string }[], allowTalking = false): void {
  if (typeof document === 'undefined') return
  for (const m of moods) new Image().src = holoStillFor(m, undefined, allowTalking)
  for (const st of stages) new Image().src = st.src
  if (prefersReducedMotion() || feelLevel() === 'gentle') return
  const videos = [...stages.flatMap((st) => (st.video ? [st.video] : [])), ...moods.map((m) => holoClipFor(m, undefined, allowTalking))]
  for (const src of new Set(videos)) {
    if (document.querySelector(`video[data-holo-preload="${src}"]`)) continue
    const el = document.createElement('video')
    el.dataset.holoPreload = src
    el.muted = true
    el.preload = 'auto'
    el.src = src
    el.hidden = true
    document.body.appendChild(el)
  }
}
