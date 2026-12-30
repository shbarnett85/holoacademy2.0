import { useEffect, useRef } from 'react'
import { playSound } from '../../shared/lib/sound'
import { tokenRgb } from '../../styles/tokens'

/* אפקט חור תולעת — חלקיקים נשאבים לערבולת מרכזית ומתפרצים החוצה.
   Canvas 2D בלבד, ~1100ms, ידידותי למחשבים חלשים.
   onComplete נקרא פעם אחת בסיום (או בדילוג) — כדי שהרצף המדורג (DigitalEntrance) יתחיל אחריו. */
export default function WormholeTransition({ trigger, onComplete }: { trigger: number; onComplete?: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const onCompleteRef = useRef(onComplete)
  onCompleteRef.current = onComplete

  useEffect(() => {
    if (trigger === 0) return
    playSound('wormhole')
    let finished = false
    const finish = () => { if (finished) return; finished = true; onCompleteRef.current?.() }
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const mobileLite = document.documentElement.dataset.mobileMode === 'mobile-landscape'
    const backing = mobileLite ? 0.72 : 1
    /* לפי הגודל שהקנבס תופס בפועל (ולא innerWidth, שכולל פס גלילה): המרכז הוא מרכז המסך, אותה נקודה של טבעת הטעינה */
    const w = (canvas.width = Math.round(canvas.clientWidth * backing))
    const h = (canvas.height = Math.round(canvas.clientHeight * backing))
    const cx = w / 2
    const cy = h / 2

    /* prefers-reduced-motion או מובייל אופקי → פורטל קליל וחלק ב-60fps */
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    const COUNT = reduce ? 130 : mobileLite ? 160 : 500
    const DURATION = reduce ? 600 : mobileLite ? 750 : 1100

    /* skip — לחיצה/מקש משלים את המעבר מיד (לא חוסם) */
    let skipped = false
    const skip = () => { skipped = true }
    window.addEventListener('pointerdown', skip)
    window.addEventListener('keydown', skip)

    interface Particle {
      angle: number      /* זווית סביב המרכז */
      radius: number     /* מרחק מהמרכז בתחילה */
      spin: number       /* מהירות סיבוב */
      size: number
      color: string
      burstAngle: number /* כיוון ההתפרצות החוצה */
      burstSpeed: number
    }

    const maxR = Math.hypot(cx, cy)
    /* הצבעים נקראים מהטוקנים בזמן ריצה: חלקיקי דיו וסגול עמוק על רקע הלילך */
    const deep = tokenRgb('--color-machine-deep').join(',')
    const ink = tokenRgb('--color-ink').join(',')
    const particles: Particle[] = []
    for (let i = 0; i < COUNT; i++) {
      particles.push({
        angle: Math.random() * Math.PI * 2,
        radius: maxR * (0.25 + Math.random() * 0.85),
        spin: 2.5 + Math.random() * 3.5,
        size: 1 + Math.random() * 2.5,
        color: Math.random() > 0.45 ? deep : ink,
        burstAngle: Math.random() * Math.PI * 2,
        burstSpeed: (0.5 + Math.random()) * maxR,
      })
    }

    let raf = 0
    const start = performance.now()

    function frame(now: number) {
      const t = (now - start) / DURATION /* 0..1 */
      if (t >= 1 || skipped) {
        ctx!.clearRect(0, 0, w, h)
        finish()
        return
      }

      ctx!.clearRect(0, 0, w, h)

      /* שלב 1 (0–0.55): ספירלה פנימה אל הערבולת | שלב 2: התפרצות החוצה */
      const inhale = Math.min(1, t / 0.55)
      const burst = Math.max(0, (t - 0.55) / 0.45)
      const globalAlpha = burst > 0.7 ? 0.95 * (1 - (burst - 0.7) / 0.3) : 0.95

      for (const p of particles) {
        let x: number, y: number
        if (burst === 0) {
          /* שאיבה פנימה — הרדיוס מתכווץ, הזווית מסתחררת מהר יותר ככל שמתקרבים */
          const r = p.radius * (1 - inhale * inhale)
          const a = p.angle + inhale * p.spin
          x = cx + Math.cos(a) * r
          y = cy + Math.sin(a) * r
        } else {
          /* התפרצות החוצה — קרניים ישרות מהמרכז, מאיצות */
          const d = burst * burst * p.burstSpeed
          x = cx + Math.cos(p.burstAngle) * d
          y = cy + Math.sin(p.burstAngle) * d
        }

        ctx!.beginPath()
        ctx!.arc(x, y, p.size * (burst > 0 ? 1 + burst : 1), 0, Math.PI * 2)
        ctx!.fillStyle = `rgba(${p.color},${globalAlpha})`
        ctx!.fill()
      }

      /* ליבת הערבולת — עיגול שטוח שגדל בשאיבה ומתכווץ בהתפרצות */
      const coreR = burst === 0 ? 6 + inhale * 22 : 28 * (1 - burst)
      if (coreR > 0) {
        ctx!.beginPath()
        ctx!.arc(cx, cy, coreR, 0, Math.PI * 2)
        ctx!.fillStyle = `rgba(${deep},${0.9 * globalAlpha})`
        ctx!.fill()
      }

      raf = requestAnimationFrame(frame)
    }

    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('pointerdown', skip)
      window.removeEventListener('keydown', skip)
      ctx.clearRect(0, 0, w, h)
    }
  }, [trigger])

  return (
    <>
      <canvas
        ref={canvasRef}
        /* 100%: בלי זה, במובייל הקנבס מוצג בגודל המוקטן שלו (backing) ולא על כל המסך */
        style={{ position: 'fixed', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 80 }}
      />
      {/* כיסוי מלא בצבע רקע הממשק ברגע ה"קפיצה" — מסונכרן לשיא (~0.8s מתוך 1.1s), מעל החלקיקים.
          key={trigger} מאתחל את האנימציה בכל מעבר. */}
      <div
        key={trigger}
        style={{
          position: 'fixed', inset: 0, pointerEvents: 'none', zIndex: 81,
          /* רקע אטום ושטוח — בפלטו (opacity:1) המסך כולו מכוסה, בלי שוליים שקופים */
          background: 'var(--color-machine-bg)',
          opacity: 0,
          animation: trigger > 0 ? 'wormhole-flash 0.55s ease-out 0.72s 1 both' : 'none',
        }}
      />
      <style>{`
        @keyframes wormhole-flash {
          0% { opacity: 0; }
          /* פלטו מלא: 14%-28% מתוך 550ms = ~77ms של מסך מכוסה.
             זה חלון ההחלפה — הסצנה מוחלפת מאחורי הכיסוי. */
          14% { opacity: 1; }
          28% { opacity: 1; }
          100% { opacity: 0; }
        }
        @media (prefers-reduced-motion: reduce) { @keyframes wormhole-flash { 0%,100% { opacity: 0; } } }
      `}</style>
    </>
  )
}
