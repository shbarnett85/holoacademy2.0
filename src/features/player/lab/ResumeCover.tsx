/* שיגור להמשך שיעור (לבקשת המשתמש), הצד של הנגן: מסך הבחירה צלל לתוך הפורטל, שבו התמונה של העמוד שבו התלמיד עצר
   הייתה הולוגרמה תכלכלה. כאן התמונה ממלאת את המסך (במקום מסך "טוען"), מתחת לחור התולעת (z 80) ולהבזק (81) ועד הפריים
   הלבן: הגוון וקווי הסריקה של ההולוגרמה נמוגים, והעולם שמעבר לפורטל מקבל את הצבעים שלו.
   עד שהתמונה נטענת (רגע קצר אחרי הניווט) נשאר הגוון של ההולוגרמה, ולא משטח ריק; התמונה נכנסת בדהייה.
   crossOrigin: באותה צורת בקשה כמו הטעינה המוקדמת (lessonPreload) וההולוגרמה שבפורטל, כדי שהדפדפן ישתמש באותו עותק.
   הצבעים כאן הם של ההולוגרמה (כמו בשאר player/lab), ולכן לא מהטוקנים. */
import { useState } from 'react'

const CSS = `
.holo-resume-cover { position: fixed; inset: 0; z-index: 79; pointer-events: none; background: rgb(176 228 246); overflow: hidden; }
.holo-resume-cover > img { width: 100%; height: 100%; object-fit: cover; display: block; opacity: 0; transition: opacity .18s ease-out; animation: holo-resume-push 2.4s ease-out both; }
.holo-resume-cover[data-loaded] > img { opacity: 1; }
.holo-resume-cover::after { content: ''; position: absolute; inset: 0; background: repeating-linear-gradient(to bottom, rgb(190 240 255 / .5) 0 2px, rgb(150 220 255 / .34) 2px 4px); mix-blend-mode: screen; animation: holo-resume-tint .75s ease-out both; }
@keyframes holo-resume-tint { to { opacity: 0; } }
/* המשך התנועה של הצלילה: עוד קירוב קטן */
@keyframes holo-resume-push { from { transform: scale(1); } to { transform: scale(1.05); } }
`

export default function ResumeCover({ src }: { src: string }) {
  const [loaded, setLoaded] = useState(false)
  return (
    <div className="holo-resume-cover" aria-hidden="true" data-loaded={loaded ? '' : undefined}>
      <style>{CSS}</style>
      <img src={src} crossOrigin="anonymous" alt="" draggable={false} onLoad={() => setLoaded(true)} />
    </div>
  )
}
