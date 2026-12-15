import { useEffect, useId, useRef } from 'react'
import { playSound } from '../../shared/lib/sound'
import { GEM_GRADIENT_MID, GEM_PATH, GEM_STROKE } from '../../shared/lib/gemShape'
import { alpha } from '../../styles/tokens'

/* "היתוך קריסטלים" (שילוב א׳ + ג׳ — וקטורי מלא, SVG + RAF):
   1. שליפה מה-HUD (0–0.65ש׳): 3 הקריסטלים המלאים נשלפים פיזית מ-GemBar בקשתות אור אל המרכז.
   2. נעילה והתחממות (0.65–1.20ש׳): התכנסות בספירלה חדה עם מעבר תכלת ← זהב-אפרסק וטבעת אנרגיה.
   3. קריסטל-על ופריזמה (1.20–1.85ש׳): איחוד לקריסטל-על מלוטש עם הברקה אלכסונית, קרניים וקטוריות ורסיסי יהלום חדים.
   4. חזרה לסרגל (1.85–2.35ש׳): קרן זהב חוזרת ל-GemBar עם שני גלי הדף נקיים על הסרגל.
   מתנגן פעם אחת בלבד (~2.35ש׳), תואם prefers-reduced-motion וטוקני העיצוב (אפס צבעים קשיחים). */

interface Pt { x: number; y: number }

const T_PULL = 650
const T_FUSE = 1200
const T_HOLD = 1850
const T_END = 2350

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const easeOut3 = (t: number) => 1 - Math.pow(1 - t, 3)
const easeIn3 = (t: number) => t * t * t
const easeOutBack = (t: number) => {
  const c1 = 1.70158
  const c3 = c1 + 1
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2)
}

function quadAt(p0: Pt, p1: Pt, p2: Pt, t: number): Pt {
  const u = 1 - t
  return {
    x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
    y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
  }
}

/* מדידת מרכזי שלושת הקריסטלים המלאים בסרגל העליון (GemBar); fallback נקי אם לא נמצאו */
function measureHudGems(w: number): [Pt, Pt, Pt] {
  const nodes = Array.from(document.querySelectorAll<Element>('[data-gem-bar] [data-gem-fill]')).slice(0, 3)
  if (nodes.length === 3) {
    const pts = nodes.map((el) => {
      const r = el.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    })
    if (pts.every((p) => p.x > 0 && p.y > 0)) return pts as [Pt, Pt, Pt]
  }
  return [
    { x: Math.max(36, w * 0.08), y: 26 },
    { x: Math.max(66, w * 0.08 + 30), y: 26 },
    { x: Math.max(96, w * 0.08 + 60), y: 26 },
  ]
}

/* 8 רסיסי יהלום וקטוריים נקיים שיוצאים מהפיצוץ (ללא נקודות מטושטשות) */
const SHARDS = [
  { ang: -0.65, dist: 145, size: 11, fill: 'var(--color-crystal-cyan-mid)' },
  { ang: -2.45, dist: 138, size: 10, fill: 'var(--color-human)' },
  { ang: 0.55, dist: 150, size: 12, fill: 'var(--color-human-soft)' },
  { ang: 2.55, dist: 132, size: 9, fill: 'var(--color-surface)' },
  { ang: -1.55, dist: 125, size: 8, fill: 'var(--color-crystal-pulse)' },
  { ang: 1.55, dist: 128, size: 9, fill: 'var(--color-holo)' },
  { ang: -0.1, dist: 158, size: 9, fill: 'var(--color-surface)' },
  { ang: 3.05, dist: 152, size: 10, fill: 'var(--color-human-soft)' },
] as const

const RAYS = Array.from({ length: 8 }, (_, i) => i * 45)
const ORBIT_ANGLES = [-Math.PI / 2, Math.PI / 2 - 0.58, Math.PI / 2 + 0.58] as const

export default function CrystalFusion({ onDone }: { onDone: () => void }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '')
  const doneRef = useRef(false)
  const onDoneRef = useRef(onDone)
  onDoneRef.current = onDone

  const rootRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const arcRefs = useRef<(SVGPathElement | null)[]>([])
  const trioRefs = useRef<(SVGGElement | null)[]>([])
  const trioWarmRefs = useRef<(SVGPathElement | null)[]>([])
  const lockGroupRef = useRef<SVGGElement>(null)
  const superGroupRef = useRef<SVGGElement>(null)
  const superSheenRef = useRef<SVGPolygonElement>(null)
  const burstGroupRef = useRef<SVGGElement>(null)
  const ringMainRef = useRef<SVGCircleElement>(null)
  const ringDashRef = useRef<SVGCircleElement>(null)
  const shardRefs = useRef<(SVGGElement | null)[]>([])
  const returnBeamRef = useRef<SVGPathElement>(null)
  const hudRipple1Ref = useRef<SVGCircleElement>(null)
  const hudRipple2Ref = useRef<SVGCircleElement>(null)

  useEffect(() => {
    playSound('fusion')
    const finish = () => {
      if (!doneRef.current) {
        doneRef.current = true
        onDoneRef.current()
      }
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const t = window.setTimeout(finish, 450)
      return () => window.clearTimeout(t)
    }

    const W = window.innerWidth
    const H = window.innerHeight
    const cx = W / 2
    const cy = H * 0.51
    const unit = Math.min(W, H) / 760
    const orbitR = Math.round(78 * unit)
    const hudPts = measureHudGems(W)
    const hudCenter: Pt = {
      x: (hudPts[0].x + hudPts[1].x + hudPts[2].x) / 3,
      y: (hudPts[0].y + hudPts[1].y + hudPts[2].y) / 3,
    }

    if (svgRef.current) svgRef.current.setAttribute('viewBox', `0 0 ${W} ${H}`)

    /* קשתות השליפה מה-HUD אל 3 נקודות העוגן במרכז */
    const targets: Pt[] = ORBIT_ANGLES.map((a) => ({
      x: cx + Math.cos(a) * orbitR,
      y: cy + Math.sin(a) * orbitR,
    }))
    const controls: Pt[] = hudPts.map((p, i) => ({
      x: lerp(p.x, targets[i].x, 0.45) + (i - 1) * 42 * unit,
      y: Math.min(p.y, targets[i].y) + 28 * unit,
    }))
    const arcLengths = hudPts.map((p, i) => {
      const el = arcRefs.current[i]
      if (!el) return 300
      el.setAttribute('d', `M ${p.x} ${p.y} Q ${controls[i].x} ${controls[i].y} ${targets[i].x} ${targets[i].y}`)
      const len = el.getTotalLength()
      el.style.strokeDasharray = `${len}`
      el.style.strokeDashoffset = `${len}`
      return len
    })

    /* קרן החזרה ממרכז המסך חזרה לסרגל הקריסטלים */
    const retCtrl: Pt = { x: lerp(cx, hudCenter.x, 0.55) - 36 * unit, y: lerp(cy, hudCenter.y, 0.4) }
    let retLen = 300
    if (returnBeamRef.current) {
      returnBeamRef.current.setAttribute('d', `M ${cx} ${cy} Q ${retCtrl.x} ${retCtrl.y} ${hudCenter.x} ${hudCenter.y}`)
      retLen = returnBeamRef.current.getTotalLength()
      returnBeamRef.current.style.strokeDasharray = `${retLen}`
      returnBeamRef.current.style.strokeDashoffset = `${retLen}`
    }
    for (const r of [hudRipple1Ref.current, hudRipple2Ref.current]) {
      if (r) { r.setAttribute('cx', String(hudCenter.x)); r.setAttribute('cy', String(hudCenter.y)) }
    }

    const start = performance.now()
    let raf = 0

    function frame(now: number) {
      const t = now - start
      /* עמעום עדין ברקע — עולה בהתחלה ודועך בסוף */
      if (rootRef.current) {
        const bgA = t < 240 ? t / 240 : t > T_HOLD ? 1 - clamp((t - T_HOLD) / (T_END - T_HOLD)) : 1
        rootRef.current.style.opacity = String(clamp(bgA))
      }

      /* ── שלבים 1+2: שלושת הקריסטלים נשלפים מה-HUD ומתהדקים בספירלה ── */
      if (t < T_FUSE) {
        if (superGroupRef.current) superGroupRef.current.style.opacity = '0'
        if (burstGroupRef.current) burstGroupRef.current.style.opacity = '0'

        if (t < T_PULL) {
          const p = clamp(t / T_PULL)
          if (lockGroupRef.current) {
            lockGroupRef.current.style.opacity = String(clamp((p - 0.5) / 0.5) * 0.7)
            lockGroupRef.current.setAttribute('transform', `translate(${cx} ${cy}) scale(${lerp(1.22, 1, easeOut3(p))})`)
          }
          for (let i = 0; i < 3; i++) {
            const delay = i * 0.08
            const lp = clamp((p - delay) / (1 - delay))
            const ep = easeOut3(lp)
            const pt = quadAt(hudPts[i], controls[i], targets[i], ep)
            const scl = lerp(0.58, 1.28, ep) * unit
            const rot = lerp((i - 1) * 28, (i - 1) * 14, ep)
            const g = trioRefs.current[i]
            if (g) {
              g.style.opacity = String(clamp(lp * 4))
              g.setAttribute('transform', `translate(${pt.x} ${pt.y}) rotate(${rot}) scale(${scl})`)
            }
            const warm = trioWarmRefs.current[i]
            if (warm) warm.setAttribute('opacity', '0')
            const arc = arcRefs.current[i]
            if (arc) {
              arc.style.opacity = String((1 - lp * 0.65) * 0.9)
              arc.style.strokeDashoffset = String(arcLengths[i] * (1 - ep))
            }
          }
        } else {
          /* שלב 2: ספירלה מהירה פנימה + מעבר מתכלת לזהב-אפרסק + squash & stretch */
          const p = clamp((t - T_PULL) / (T_FUSE - T_PULL))
          const pullIn = easeIn3(p)
          const spin = p * p * 2.55
          const r = lerp(orbitR, 6 * unit, pullIn)
          for (let i = 0; i < 3; i++) {
            const arc = arcRefs.current[i]
            if (arc) arc.style.opacity = String(Math.max(0, 0.35 * (1 - p * 2.8)))
            const ang = ORBIT_ANGLES[i] + spin
            const px = cx + Math.cos(ang) * r
            const py = cy + Math.sin(ang) * r
            const baseS = lerp(1.28, 1.52, p) * unit
            const sx = baseS * (1 + 0.14 * pullIn)
            const sy = baseS * (1 - 0.1 * pullIn)
            const rot = (ang * 180) / Math.PI + 90
            const g = trioRefs.current[i]
            if (g) {
              g.style.opacity = String(1 - clamp((p - 0.88) / 0.12))
              g.setAttribute('transform', `translate(${px} ${py}) rotate(${rot}) scale(${sx} ${sy})`)
            }
            const warm = trioWarmRefs.current[i]
            if (warm) warm.setAttribute('opacity', String(clamp((p - 0.12) / 0.72)))
          }
          if (lockGroupRef.current) {
            const lr = lerp(1, 0.38, pullIn)
            lockGroupRef.current.style.opacity = String(lerp(0.7, 1, p))
            lockGroupRef.current.setAttribute('transform', `translate(${cx} ${cy}) rotate(${p * 70}) scale(${lr * unit})`)
          }
        }
      } else {
        /* ── שלבים 3+4: קריסטל-על מלוטש + פריזמה וקטורית + קרן חזרה לסרגל ── */
        for (let i = 0; i < 3; i++) {
          const g = trioRefs.current[i]
          if (g) g.style.opacity = '0'
          const arc = arcRefs.current[i]
          if (arc) arc.style.opacity = '0'
        }
        if (lockGroupRef.current) lockGroupRef.current.style.opacity = '0'

        const tb = t - T_FUSE
        const pHold = clamp(tb / (T_HOLD - T_FUSE))
        const pOut = t > T_HOLD ? clamp((t - T_HOLD) / (T_END - T_HOLD)) : 0

        /* קריסטל-על במרכז עם קפיצת easeOutBack והברקה אלכסונית */
        if (superGroupRef.current) {
          const pop = easeOutBack(clamp(tb / 340))
          const shrink = 1 - easeIn3(pOut) * 0.65
          const s = 2.95 * unit * pop * shrink
          superGroupRef.current.style.opacity = String(1 - pOut)
          superGroupRef.current.setAttribute('transform', `translate(${cx} ${cy}) scale(${s})`)
        }
        if (superSheenRef.current) {
          const sp = clamp((tb - 110) / 480)
          const sx = lerp(-24, 62, easeOut3(sp))
          superSheenRef.current.setAttribute('transform', `translate(${sx} 0)`)
          superSheenRef.current.setAttribute('opacity', sp > 0 && sp < 1 ? '0.82' : '0')
        }

        /* קרני שמש וקטוריות + טבעות חדות + 8 רסיסי יהלום */
        if (burstGroupRef.current) {
          const burstA = t <= T_HOLD ? 1 : 1 - pOut
          burstGroupRef.current.style.opacity = String(burstA)
          burstGroupRef.current.setAttribute('transform', `translate(${cx} ${cy}) rotate(${pHold * 18})`)
        }
        if (ringMainRef.current) {
          const rp = easeOut3(clamp(tb / 620))
          ringMainRef.current.setAttribute('r', String(lerp(42, 134, rp) * unit))
          ringMainRef.current.style.opacity = String((1 - rp * 0.72) * (1 - pOut))
        }
        if (ringDashRef.current) {
          const rp = easeOut3(clamp((tb - 70) / 720))
          ringDashRef.current.setAttribute('r', String(lerp(56, 152, rp) * unit))
          ringDashRef.current.style.opacity = String((1 - rp * 0.68) * (1 - pOut))
        }
        SHARDS.forEach((sh, i) => {
          const el = shardRefs.current[i]
          if (!el) return
          const sp = easeOut3(clamp((tb - i * 18) / 680))
          const d = sh.dist * unit * sp
          const sx = Math.cos(sh.ang) * d
          const sy = Math.sin(sh.ang) * d
          const sc = (1 - sp * 0.35) * (1 - pOut)
          el.style.opacity = String(sp > 0 ? clamp(1 - sp * 0.55) * (1 - pOut) : 0)
          el.setAttribute('transform', `translate(${sx} ${sy}) rotate(${sp * 110}) scale(${sc})`)
        })

        /* שלב 4: קרן אור זהובה חוזרת ל-GemBar + שני גלי הדף על הסרגל */
        if (returnBeamRef.current) {
          if (pOut > 0) {
            const draw = easeOut3(clamp(pOut * 1.45))
            const fade = 1 - clamp((pOut - 0.5) / 0.5)
            returnBeamRef.current.style.opacity = String(fade * 0.95)
            returnBeamRef.current.style.strokeDashoffset = String(retLen * (1 - draw))
          } else {
            returnBeamRef.current.style.opacity = '0'
          }
        }
        if (hudRipple1Ref.current) {
          const r1 = easeOut3(clamp((pOut - 0.28) / 0.72))
          hudRipple1Ref.current.setAttribute('r', String(lerp(10, 44, r1) * unit))
          hudRipple1Ref.current.style.opacity = String(r1 > 0 ? (1 - r1) * 0.9 : 0)
        }
        if (hudRipple2Ref.current) {
          const r2 = easeOut3(clamp((pOut - 0.42) / 0.58))
          hudRipple2Ref.current.setAttribute('r', String(lerp(12, 62, r2) * unit))
          hudRipple2Ref.current.style.opacity = String(r2 > 0 ? (1 - r2) * 0.65 : 0)
        }
      }

      if (t >= T_END) { finish(); return }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const cyanGrad = `cfCyan${uid}`
  const warmGrad = `cfWarm${uid}`
  const clipId = `cfClip${uid}`

  return (
    <div
      ref={rootRef}
      data-crystal-fusion
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 90,
        pointerEvents: 'none',
        background: alpha('color-ink', 18),
      }}
    >
      <svg ref={svgRef} style={{ width: '100%', height: '100%', display: 'block', overflow: 'visible' }}>
        <defs>
          <linearGradient id={cyanGrad} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" style={{ stopColor: 'var(--color-crystal-cyan-top)' }} />
            <stop offset={GEM_GRADIENT_MID} style={{ stopColor: 'var(--color-crystal-cyan-mid)' }} />
            <stop offset="100%" style={{ stopColor: 'var(--color-crystal-cyan-bottom)' }} />
          </linearGradient>
          <linearGradient id={warmGrad} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" style={{ stopColor: 'var(--color-crystal-full-top)' }} />
            <stop offset={GEM_GRADIENT_MID} style={{ stopColor: 'var(--color-crystal-full-mid)' }} />
            <stop offset="100%" style={{ stopColor: 'var(--color-human)' }} />
          </linearGradient>
          <clipPath id={clipId}>
            <path d={GEM_PATH} />
          </clipPath>
        </defs>

        {/* שלב 1: קשתות אור מה-HUD אל המרכז */}
        {[0, 1, 2].map((i) => (
          <path
            key={`arc-${i}`}
            ref={(el) => { arcRefs.current[i] = el }}
            fill="none"
            strokeWidth={i === 1 ? 3 : 4}
            strokeLinecap="round"
            style={{
              stroke: i === 1 ? 'var(--color-surface)' : 'var(--color-crystal-cyan-mid)',
              opacity: 0,
            }}
          />
        ))}

        {/* שלב 2: טבעת נעילה וקרניים קצרות במרכז */}
        <g ref={lockGroupRef} style={{ opacity: 0 }}>
          <circle r="56" fill="none" strokeWidth="3.5" style={{ stroke: 'var(--color-surface)' }} />
          <circle r="63" fill="none" strokeWidth="2.5" style={{ stroke: 'var(--color-ink)' }} opacity="0.55" />
          <circle r="30" style={{ fill: 'var(--color-crystal-pulse)' }} opacity="0.82" />
          {RAYS.map((deg) => (
            <line
              key={`tick-${deg}`}
              x1="0" y1="-74" x2="0" y2="-92"
              strokeWidth="3"
              strokeLinecap="round"
              transform={`rotate(${deg})`}
              style={{ stroke: 'var(--color-surface)' }}
            />
          ))}
        </g>

        {/* שלושת הקריסטלים המתכנסים */}
        {[0, 1, 2].map((i) => (
          <g key={`gem-${i}`} ref={(el) => { trioRefs.current[i] = el }} style={{ opacity: 0 }}>
            <g transform="translate(-24 -22)">
              <path d={GEM_PATH} fill={`url(#${cyanGrad})`} />
              <path ref={(el) => { trioWarmRefs.current[i] = el }} d={GEM_PATH} fill={`url(#${warmGrad})`} opacity="0" />
              <g clipPath={`url(#${clipId})`}>
                <polygon points="13.4,1.5 34.6,1.5 29,17.6 19,17.6" style={{ fill: 'var(--color-surface)' }} opacity="0.52" />
                <polygon points="1.5,17.6 19,17.6 24,41" style={{ fill: 'var(--color-holo-deep)' }} opacity="0.14" />
                <polygon points="29,17.6 46.5,17.6 24,41" style={{ fill: 'var(--color-holo-deep)' }} opacity="0.2" />
                <line x1="1.5" y1="17.6" x2="46.5" y2="17.6" style={{ stroke: 'var(--color-surface)' }} strokeWidth="1.4" opacity="0.8" />
              </g>
              <path d={GEM_PATH} fill="none" strokeWidth={GEM_STROKE} strokeLinejoin="round" style={{ stroke: 'var(--color-holo-deep)' }} />
            </g>
          </g>
        ))}

        {/* שלב 3: פריזמה וקטורית (קרני שמש + 2 טבעות חדות + 8 רסיסי יהלום) */}
        <g ref={burstGroupRef} style={{ opacity: 0 }}>
          {RAYS.map((deg, idx) => (
            <polygon
              key={`ray-${deg}`}
              points="0,-138 11,-96 -11,-96"
              transform={`rotate(${deg})`}
              style={{ fill: idx % 2 === 0 ? 'var(--color-surface)' : 'var(--color-human-soft)' }}
              opacity="0.92"
            />
          ))}
          <circle ref={ringMainRef} r="60" fill="none" strokeWidth="4.5" style={{ stroke: 'var(--color-surface)' }} />
          <circle ref={ringDashRef} r="72" fill="none" strokeWidth="2.5" strokeDasharray="18 10" style={{ stroke: 'var(--color-human)' }} />
          {SHARDS.map((sh, i) => (
            <g key={`sh-${i}`} ref={(el) => { shardRefs.current[i] = el }} style={{ opacity: 0 }}>
              <polygon
                points={`0,${-sh.size} ${sh.size * 0.78},0 0,${sh.size} ${-sh.size * 0.78},0`}
                strokeWidth="1.8"
                strokeLinejoin="round"
                style={{ fill: sh.fill, stroke: 'var(--color-holo-deep)' }}
              />
            </g>
          ))}
        </g>

        {/* שלב 3: קריסטל-העל המלוטש במרכז */}
        <g ref={superGroupRef} style={{ opacity: 0 }}>
          <g transform="translate(-24 -22)">
            <path d={GEM_PATH} fill="none" strokeWidth="7" strokeLinejoin="round" style={{ stroke: 'var(--color-crystal-full-bottom)' }} opacity="0.4" />
            <path d={GEM_PATH} fill={`url(#${warmGrad})`} />
            <g clipPath={`url(#${clipId})`}>
              <polygon points="13.4,1.5 34.6,1.5 29,17.6 19,17.6" style={{ fill: 'var(--color-surface)' }} opacity="0.56" />
              <polygon points="1.5,17.6 19,17.6 24,41" style={{ fill: 'var(--color-holo-deep)' }} opacity="0.14" />
              <polygon points="29,17.6 46.5,17.6 24,41" style={{ fill: 'var(--color-holo-deep)' }} opacity="0.2" />
              <line x1="1.5" y1="17.6" x2="46.5" y2="17.6" style={{ stroke: 'var(--color-surface)' }} strokeWidth="1.4" opacity="0.85" />
              <line x1="19" y1="17.6" x2="24" y2="41" style={{ stroke: 'var(--color-surface)' }} strokeWidth="1" opacity="0.55" />
              <line x1="29" y1="17.6" x2="24" y2="41" style={{ stroke: 'var(--color-surface)' }} strokeWidth="1" opacity="0.55" />
              <polygon
                ref={superSheenRef}
                points="0,-6 14,-6 -2,50 -16,50"
                style={{ fill: 'var(--color-surface)' }}
                opacity="0"
              />
            </g>
            <path d={GEM_PATH} fill="none" strokeWidth={GEM_STROKE} strokeLinejoin="round" style={{ stroke: 'var(--color-holo-deep)' }} />
          </g>
        </g>

        {/* שלב 4: קרן אור זהובה חוזרת ל-GemBar + גלי הדף על הסרגל */}
        <path
          ref={returnBeamRef}
          fill="none"
          strokeWidth="6"
          strokeLinecap="round"
          style={{ stroke: 'var(--color-human)', opacity: 0 }}
        />
        <circle ref={hudRipple1Ref} r="10" fill="none" strokeWidth="3.5" style={{ stroke: 'var(--color-human)', opacity: 0 }} />
        <circle ref={hudRipple2Ref} r="12" fill="none" strokeWidth="2.5" style={{ stroke: 'var(--color-human-soft)', opacity: 0 }} />
      </svg>
    </div>
  )
}
