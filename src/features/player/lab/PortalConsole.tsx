/* הקונסולה שלפני הפורטל (לבקשת המשתמש, לפי תמונה שסיפק): בחירת השיעור היא חפץ בחדר ולא ממשק שמונח על התמונה.
   התמונה (public/lab/console.webp, נוצרת ב-scripts/genPortalConsole.ts) היא הגוף של הקונסולה, ומעליה, בדיוק במקומות
   שבתמונה, שלושה דברים חיים:
     · השדה הלבן: פס דק בצבע המקצוע עם שם המקצוע, ומתחתיו שם השיעור (טקסט אמיתי, מתחלף בהחלקה)
     · שני המקשים שבצדדים: השיעור הקודם והשיעור הבא (החצים מצוירים בתמונה; הכפתורים שקופים מעליהם)
     · הכפתור שלמעלה: "שגר אותי!" — נכנס לשיעור שבפורטל, כמו לחיצה על הפורטל עצמו
   מתחת למשטח: העמוד והבסיס שעליהם הקונסולה עומדת על הרצפה (חלק מהתמונה, בלי שום דבר חי).
   כל המידות ביחידות של רוחב הקונסולה (cqw), ולכן היא נראית אותו דבר בכל גודל. הרוחב נקבע מבחוץ (.home4-now).
   הסגנון כאן ולא ב-index.css, כמו שאר הפורטל: זה חלק מהעולם של החדר (זוהר וצבעי ניאון), ולא מהממשק. */
import type { HTMLAttributes, ReactNode } from 'react'
import BrandIcon from '../../../shared/ui/BrandIcon'
import SwapSlide from '../../../shared/ui/SwapSlide'
import { subjectTagColors } from '../../../shared/lib/subjects'
import { PORTAL_TEXT } from '../gameFeel/text'
import { useGameFeel } from '../gameFeel/engine'

/* רוחב חלקי גובה של התמונה, והמקומות של החלקים באחוזים ממנה (הפלט של genPortalConsole.ts) */
export const CONSOLE_ASPECT = 1.87
/* החלק העליון של התמונה, עד תחתית המשטח עם המקשים: מתחתיו העמוד והבסיס שעליהם הקונסולה עומדת */
export const CONSOLE_DECK_PART = 0.57
const AT = {
  field: { left: 24.59, top: 23.17, width: 50.82, height: 17.61 },
  left: { left: 12.2, top: 23.9, width: 9.5, height: 14.8 },
  right: { left: 78.0, top: 23.9, width: 9.7, height: 14.8 },
  launch: { left: 36.03, top: 5.44, width: 27.56, height: 13.36 },
}
const box = (b: { left: number; top: number; width: number; height: number }) => `left: ${b.left}%; top: ${b.top}%; width: ${b.width}%; height: ${b.height}%;`
/* שם ארוך מזה מוצג בשתי שורות ובאות קטנה יותר */
const LONG_TITLE = 22

const CSS = `
.pcon { position: relative; width: 100%; aspect-ratio: ${CONSOLE_ASPECT}; container-type: inline-size; direction: rtl; font-family: var(--font-display); user-select: none; }
.pcon__art { position: absolute; inset: 0; width: 100%; height: 100%; display: block; pointer-events: none; filter: drop-shadow(0 1.6cqw 1.2cqw rgb(24 12 60 / .5)); }
.pcon button { position: absolute; margin: 0; padding: 0; border: 0; background: none; cursor: pointer; font: inherit; -webkit-tap-highlight-color: transparent; }
.pcon button:focus-visible { outline: 3px solid rgb(255 255 255); outline-offset: 2px; }

/* הכפתור שלמעלה: האותיות עשויות אור, כמו המסגרת הכתומה שסביבן */
.pcon__launch { ${box(AT.launch)} border-radius: 999px; display: flex; align-items: center; justify-content: center; transition: transform .18s ease-out, filter .18s ease-out, background .18s ease-out; }
.pcon__launch-text { font-size: 4.1cqw; font-weight: 900; line-height: 1; letter-spacing: .02em; white-space: nowrap; color: rgb(255 255 255);
  text-shadow: 0 0 .12em rgb(255 255 255 / .9), 0 0 .38em rgb(255 110 220 / .95), 0 0 .9em rgb(255 110 220 / .6);
  transition: text-shadow .18s ease-out, filter .18s ease-out; }
.pcon__launch::after, .pcon__key::after { content: ''; position: absolute; inset: 0; border-radius: inherit; opacity: 0; transition: opacity .15s ease-out; pointer-events: none; }
.pcon__launch::after { box-shadow: 0 0 2.6cqw .7cqw rgb(255 155 60 / 1), 0 0 5.4cqw 1.5cqw rgb(255 90 215 / .88), inset 0 0 2.6cqw .35cqw rgb(255 225 160 / .95); }

/* המקשים שבצדדים */
.pcon__key { border-radius: 22%; }
.pcon__key--prev { ${box(AT.right)} }
.pcon__key--next { ${box(AT.left)} }
.pcon__key::after { box-shadow: 0 0 .9cqw .1cqw rgb(70 180 255 / .85), inset 0 0 1.6cqw rgb(120 205 255 / .55); }
@media (hover: hover) {
  .pcon__launch:hover::after, .pcon__key:hover::after { opacity: 1; }
  .pcon__launch:hover { transform: scale(1.045); background: radial-gradient(ellipse at center, rgb(255 140 215 / .28), rgb(255 145 55 / .12) 70%, transparent 100%); }
  .pcon__launch:hover .pcon__launch-text { filter: brightness(1.15); text-shadow: 0 0 .22em rgb(255 255 255), 0 0 .55em rgb(255 180 95), 0 0 1.2em rgb(255 95 210), 0 0 2.2em rgb(255 95 210 / .85); }
}
.pcon__launch:focus-visible::after, .pcon__key:focus-visible::after { opacity: 1; }
.pcon__launch:focus-visible { transform: scale(1.045); background: radial-gradient(ellipse at center, rgb(255 140 215 / .28), rgb(255 145 55 / .12) 70%, transparent 100%); }
.pcon__launch:focus-visible .pcon__launch-text { filter: brightness(1.15); text-shadow: 0 0 .22em rgb(255 255 255), 0 0 .55em rgb(255 180 95), 0 0 1.2em rgb(255 95 210), 0 0 2.2em rgb(255 95 210 / .85); }
/* העכבר על הפורטל או על שגר אותי: גם הכפתור שנכנס אליו נדלק בעוצמה מלאה */
[data-portal-hot] .pcon__launch { transform: scale(1.045); background: radial-gradient(ellipse at center, rgb(255 140 215 / .28), rgb(255 145 55 / .12) 70%, transparent 100%); }
[data-portal-hot] .pcon__launch .pcon__launch-text { filter: brightness(1.15); text-shadow: 0 0 .22em rgb(255 255 255), 0 0 .55em rgb(255 180 95), 0 0 1.2em rgb(255 95 210), 0 0 2.2em rgb(255 95 210 / .85); }
[data-portal-hot] .pcon__launch::after { opacity: 1; }
.pcon__launch:active, .pcon__key:active { filter: brightness(1.25); }
.pcon__launch:active .pcon__launch-text { transform: translateY(.25cqw); }

/* האור החי (לבקשת המשתמש: ההשתקפויות שעל השוליים הוורודים של הקונסולה לא עומדות במקום).
   (1) ההשתקפויות: שני פסי אור רכים נעים לאט הלוך וחזור מעל הקונסולה, ונראים רק דרך מסכה של נקודות האור שעל שפת
       המתכת (public/lab/console-sheen.webp, נוצרת ב-scripts/genConsoleSheen.ts). כך ההשתקפויות מתבהרות ונחלשות
       במקום שבו האור עובר, כאילו האור בחדר זז. רק transform משתנה.
   (2) מסגרות הניאון (הכפתור, השדה והמקשים): שכבת אור מעל כל מסגרת, שנושמת לאט. רק שקיפות משתנה.
   בלי תנועה (עוצמה עדינה או תנועה מופחתת): הכול כבוי, והקונסולה כמו בתמונה. */
/* הרקע הסגול מעמעם מעט את ההשתקפויות האפויות, כדי שיהיה להן לאן להתבהר כשהאור עובר (הן כמעט לבנות בתמונה) */
.pcon__sheen { position: absolute; inset: 0; overflow: hidden; pointer-events: none; display: none; background: rgb(96 44 150 / .28);
  -webkit-mask: url(/lab/console-sheen.webp) 0 0 / 100% 100% no-repeat; mask: url(/lab/console-sheen.webp) 0 0 / 100% 100% no-repeat; }
.pcon[data-live] .pcon__sheen { display: block; }
.pcon__sheen::before, .pcon__sheen::after { content: ''; position: absolute; top: 0; bottom: 0; left: 0; width: 42%;
  background: linear-gradient(100deg, rgb(255 240 255 / 0), rgb(255 240 255) 50%, rgb(255 240 255 / 0)); }
.pcon__sheen::before { animation: pcon-sheen 7s ease-in-out infinite alternate; }
.pcon__sheen::after { width: 30%; animation: pcon-sheen 11s ease-in-out -4s infinite alternate-reverse; }
@keyframes pcon-sheen { from { transform: translateX(-70%); } to { transform: translateX(310%); } }
.pcon__glow { position: absolute; pointer-events: none; opacity: 0; }
.pcon__glow--launch { ${box(AT.launch)} border-radius: 999px; box-shadow: 0 0 1.4cqw .22cqw rgb(255 140 60 / .72), inset 0 0 1.4cqw rgb(255 170 90 / .24); }
.pcon__glow--field { ${box(AT.field)} border-radius: 1.5cqw; box-shadow: 0 0 1.6cqw .35cqw rgb(70 180 255 / .9); }
.pcon__glow--prev, .pcon__glow--next { border-radius: 22%; box-shadow: 0 0 1.2cqw .18cqw rgb(70 180 255 / .9), inset 0 0 1.5cqw rgb(120 205 255 / .45); }
.pcon__glow--prev { ${box(AT.right)} }
.pcon__glow--next { ${box(AT.left)} }
.pcon[data-live] .pcon__glow { animation: pcon-breathe 3.6s ease-in-out infinite alternate; }
.pcon[data-live] .pcon__glow--launch { animation: pcon-breathe-launch 3.6s ease-in-out -.6s infinite alternate; }
.pcon[data-live] .pcon__glow--next { animation-delay: -1.2s; }
.pcon[data-live] .pcon__glow--prev { animation-delay: -2.4s; }
@keyframes pcon-breathe { from { opacity: .08; } to { opacity: .9; } }
@keyframes pcon-breathe-launch { from { opacity: .12; } to { opacity: .58; } }

/* השדה הלבן: פס המקצוע לאורך הקצה העליון, ומתחתיו שם השיעור */
.pcon__field { position: absolute; ${box(AT.field)} border-radius: 1.5cqw; overflow: hidden; }
.pcon__field .swap-slide { width: 100%; height: 100%; flex-direction: column; align-items: stretch; justify-content: flex-start; gap: 0; }
.pcon__subject { position: relative; flex: 0 0 auto; height: 3.1cqw; display: flex; align-items: center; justify-content: center; padding: 0 1.4cqw; font-size: 2.1cqw; font-weight: 800; line-height: 1; letter-spacing: .03em; white-space: nowrap; }
.pcon__narration { position: absolute; inset-inline-end: 1cqw; display: inline-flex; align-items: center; gap: .45cqw; padding: .24cqw .85cqw; border-radius: 999px; background: var(--color-surface); color: var(--color-ink); border: 1.5px solid var(--color-ink); font-size: 1.65cqw; font-weight: 800; line-height: 1; letter-spacing: 0; }
.pcon__narration > svg { width: 2.1cqw; height: 2.1cqw; flex: none; }
.pcon__title-box { flex: 1 1 0; min-height: 0; display: flex; align-items: center; justify-content: center; padding: 0 1.6cqw; }
.pcon__title { color: var(--color-ink); font-size: 3.7cqw; font-weight: 800; line-height: 1.12; text-align: center; text-wrap: balance;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.pcon__title[data-long] { font-size: 2.75cqw; }
.pcon__field[data-plain] .pcon__title { font-size: 4.2cqw; }
.pcon__field[data-plain] .pcon__title[data-long] { font-size: 3.4cqw; }
`

export default function PortalConsole({ title, subjectCode, hasNarration = false, swapKey, dir, onPrev, onNext, onLaunch, launchLabel, fieldProps, titleProps, prevProps, nextProps, children }: {
  title: string
  /* בלי ערך (undefined): בלי פס מקצוע. null: "לא סווג" */
  subjectCode?: string | null
  /* האם בשיעור קיימת קריינות מוקלטת (TTS) — מציג תגית רמקול קטנה בפס המקצוע */
  hasNarration?: boolean
  /* כשהמפתח מתחלף (שיעור אחר) השם מתחלף בהחלקה */
  swapKey: string
  dir?: 1 | -1
  /* בלי ערך: אין שיעורים לדפדף ביניהם, והמקשים שבתמונה אינם לחיצים */
  onPrev?: () => void
  onNext?: () => void
  onLaunch: () => void
  /* השם של הכפתור לקוראי מסך (למשל עם שם השיעור); על המסך תמיד "שגר אותי!" */
  launchLabel?: string
  fieldProps?: HTMLAttributes<HTMLDivElement> & Record<`data-${string}`, string | undefined>
  titleProps?: Record<`data-${string}`, string | undefined>
  prevProps?: Record<`data-${string}`, string | undefined>
  nextProps?: Record<`data-${string}`, string | undefined>
  /* תוכן נוסף בתוך השדה (למשל טקסט לקוראי מסך) */
  children?: ReactNode
}) {
  const subject = subjectCode === undefined ? null : subjectTagColors(subjectCode)
  const feel = useGameFeel()
  const live = !feel.reduced && feel.level !== 'gentle'
  return (
    <div className="pcon" data-portal-console data-live={live ? '' : undefined}>
      <style>{CSS}</style>
      <img className="pcon__art" src="/lab/console.webp" alt="" draggable={false} />
      <span className="pcon__sheen" aria-hidden="true" />
      <span className="pcon__glow pcon__glow--launch" aria-hidden="true" />
      <span className="pcon__glow pcon__glow--field" aria-hidden="true" />
      {onPrev && <span className="pcon__glow pcon__glow--prev" aria-hidden="true" />}
      {onNext && <span className="pcon__glow pcon__glow--next" aria-hidden="true" />}
      <button type="button" className="pcon__launch" onClick={onLaunch} aria-label={launchLabel} data-portal-launch>
        <span className="pcon__launch-text">{PORTAL_TEXT.launch}</span>
      </button>
      {onPrev && <button type="button" className="pcon__key pcon__key--prev" onClick={onPrev} aria-label={PORTAL_TEXT.prev} {...prevProps} />}
      <div className="pcon__field" aria-live="polite" data-plain={subject ? undefined : ''} {...fieldProps}>
        <SwapSlide swapKey={swapKey} dir={dir}>
          {subject && (
            <span className="pcon__subject" data-subject-tag={subject.code} style={{ background: subject.bg, color: subject.fg }}>
              <span>{subject.label}</span>
              {hasNarration && (
                <span className="pcon__narration" data-portal-narration title="שיעור עם הקראה קולית">
                  <BrandIcon name="voiceRead" size={14} strokeWidth={2.2} />
                  <span>קריינות</span>
                </span>
              )}
            </span>
          )}
          <span className="pcon__title-box">
            <span className="pcon__title" data-long={title.length > LONG_TITLE ? '' : undefined} {...titleProps}>{title}</span>
          </span>
        </SwapSlide>
        {children}
      </div>
      {onNext && <button type="button" className="pcon__key pcon__key--next" onClick={onNext} aria-label={PORTAL_TEXT.next} {...nextProps} />}
    </div>
  )
}
