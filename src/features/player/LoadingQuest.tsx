import { useState } from 'react'

/* ── מסך "טוען הדמיה" ──────────────────────────────────────────────────────
   מוצג בשני שלבים רצופים, באותו מראה בדיוק כדי שהתפר יהיה בלתי-נראה:
   1. ב-Player, בזמן שליפת ההדמיה מהשרת (לפני ש-GameScreen קיים).
   2. כשכבת-על בתוך GameScreen (z 79 — מתחת לקנבס חור-התולעת ב-80 ולהבזק ב-81),
      עד רגע הפריים הלבן המלא של ההבזק — שם מתבצעת ההחלפה לשקופית הראשונה.
   כך הרצף לעין הוא: טוען → חור תולעת → לבן מלא → הסצנה.
   הטבעת יושבת בדיוק במרכז המסך, הנקודה שממנה נפתח חור-התולעת (WormholeTransition), והכיתוב תלוי מתחתיה ולא
   משתתף במרכוז. המידות בפיקסלים ולא ב-rem: בכניסה למשחק גודל הבסיס של העמוד גדל (holo-playing), והכיתוב היה קופץ. */
const RING = 96
/* כל הרכבה מחדש (טעינת הקוד → שליפת השיעור → שכבת-העל) ממשיכה את הסיבוב מאותה זווית, במקום להתחיל מאפס */
const inPhase = (ms: number) => `-${Math.round(performance.now() % ms)}ms`

export default function LoadingQuest({ overlay = false }: { overlay?: boolean }) {
  const [delay] = useState(() => ({ ring: inPhase(1300), rev: inPhase(2100), core: inPhase(1800), dots: inPhase(1200) }))
  return (
    <div
      dir="rtl"
      style={{
        position: 'fixed', inset: 0,
        zIndex: overlay ? 79 : undefined,
        background: 'var(--page-background)',
        fontFamily: 'var(--font-display)',
      }}
    >
      <style>{`
        @keyframes lq-ring { to { transform: rotate(360deg); } }
        @keyframes lq-ring-rev { to { transform: rotate(-360deg); } }
        @keyframes lq-core { 0%,100% { opacity: .55; transform: scale(.92); } 50% { opacity: 1; transform: scale(1.05); } }
        @keyframes lq-dots { 0%,100% { opacity: .25; } 50% { opacity: 1; } }
        @media (prefers-reduced-motion: reduce) {
          .lq-a { animation: none !important; }
        }
      `}</style>

      {/* פורטל מסתחרר — רמז ויזואלי לחור-התולעת שתכף ייפתח */}
      <div style={{ position: 'absolute', top: '50%', left: '50%', width: RING, height: RING, margin: `${-RING / 2}px 0 0 ${-RING / 2}px` }}>
        <div className="lq-a" style={{
          position: 'absolute', inset: 0, borderRadius: '50%',
          border: '3px solid transparent', borderTopColor: 'var(--color-ink)', borderRightColor: 'var(--color-line-strong)',
          animation: 'lq-ring 1.3s linear infinite', animationDelay: delay.ring,
        }} />
        <div className="lq-a" style={{
          position: 'absolute', inset: 10, borderRadius: '50%',
          border: '3px solid transparent', borderBottomColor: 'var(--color-machine-deep)', borderLeftColor: 'var(--color-machine)',
          animation: 'lq-ring-rev 2.1s linear infinite', animationDelay: delay.rev,
        }} />
        <div className="lq-a" style={{
          position: 'absolute', inset: 26, borderRadius: '50%',
          background: 'var(--color-machine-deep)',
          animation: 'lq-core 1.8s ease-in-out infinite', animationDelay: delay.core,
        }} />
      </div>

      <div style={{ position: 'absolute', top: `calc(50% + ${RING / 2 + 22}px)`, left: 0, right: 0, textAlign: 'center' }}>
        <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--color-ink)' }}>
          טוען
          <span className="lq-a" style={{ animation: 'lq-dots 1.2s ease-in-out infinite', animationDelay: delay.dots }}>…</span>
        </div>
        <div style={{ marginTop: 6, fontFamily: 'var(--font-mono)', fontSize: 13, letterSpacing: '.24em', textTransform: 'uppercase', color: 'var(--color-muted)' }}>
          HOLOACADEMY
        </div>
      </div>
    </div>
  )
}
