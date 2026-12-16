import { useEffect, useId, useRef } from 'react'
import { GEM_GRADIENT_MID, GEM_PATH, GEM_STROKE } from '../../shared/lib/gemShape'
import { alpha } from '../../styles/tokens'
import { cannons, confetti, confettiBurst, feelLevel, sounds } from './gameFeel/engine'

/* אנימציות הישג קריסטלים (וקטורי מלא, SVG + RAF):
   · count = 3 ("היתוך 3 קריסטלים"): 3 קריסטלים נשלפים מ-GemBar → ספירלה ← קריסטל-על + קונפטי + צליל שמח (~2.25ש׳).
   · count = 5 ("הישג שיא — 5 קריסטלים מלאים"): כל 5 הקריסטלים נשלפים לכוכב מחומש → ספירלה זהובה ← קריסטל-על מוזהב מוגדל
     עם כתר 5 כוכבים, 12 קרני שמש, 3 טבעות הדף, פיצוץ קונפטי כפול ותרועת שיא (~2.55ש׳).
   תואם prefers-reduced-motion וטוקני העיצוב (אפס צבעים קשיחים). */

interface Pt { x: number; y: number }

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

/* מדידת מרכזי הקריסטלים המלאים בסרגל העליון (GemBar); fallback נקי אם לא נמצאו */
function measureHudGems(w: number, count: 3 | 5): Pt[] {
  const nodes = Array.from(document.querySelectorAll<Element>('[data-gem-bar] [data-gem-fill]')).slice(0, count)
  if (nodes.length === count) {
    const pts = nodes.map((el) => {
      const r = el.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    })
    if (pts.every((p) => p.x > 0 && p.y > 0)) return pts
  }
  return Array.from({ length: count }, (_, i) => ({
    x: Math.max(36, w * 0.08 + i * 30),
    y: 26,
  }))
}

/* רסיסי יהלום וקטוריים נקיים שיוצאים מהפיצוץ (8 ל-3 קריסטלים, 12 ל-5 קריסטלים) */
const SHARDS_3 = [
  { ang: -0.65, dist: 145, size: 11, fill: 'var(--color-crystal-cyan-mid)' },
  { ang: -2.45, dist: 138, size: 10, fill: 'var(--color-human)' },
  { ang: 0.55, dist: 150, size: 12, fill: 'var(--color-human-soft)' },
  { ang: 2.55, dist: 132, size: 9, fill: 'var(--color-surface)' },
  { ang: -1.55, dist: 125, size: 8, fill: 'var(--color-crystal-pulse)' },
  { ang: 1.55, dist: 128, size: 9, fill: 'var(--color-holo)' },
  { ang: -0.1, dist: 158, size: 9, fill: 'var(--color-surface)' },
  { ang: 3.05, dist: 152, size: 10, fill: 'var(--color-human-soft)' },
] as const

const SHARDS_5 = [
  ...SHARDS_3,
  { ang: -1.1, dist: 174, size: 12, fill: 'var(--color-crystal-full-top)' },
  { ang: 1.05, dist: 168, size: 11, fill: 'var(--color-human)' },
  { ang: -2.05, dist: 172, size: 11, fill: 'var(--color-surface)' },
  { ang: 2.05, dist: 166, size: 12, fill: 'var(--color-crystal-full-mid)' },
] as const

/* קשת 5 כוכבים וקטוריים מעל קריסטל-העל בהישג 5/5 */
const CROWN_STARS = [
  { dx: -102, dy: -82, scale: 0.85, rot: -18 },
  { dx: -54, dy: -116, scale: 1.0, rot: -9 },
  { dx: 0, dy: -130, scale: 1.28, rot: 0 },
  { dx: 54, dy: -116, scale: 1.0, rot: 9 },
  { dx: 102, dy: -82, scale: 0.85, rot: 18 },
] as const

const STAR_POINTS = '0,-14 3.8,-4.6 13.8,-4.2 5.9,2.1 8.6,11.8 0,6.1 -8.6,11.8 -5.9,2.1 -13.8,-4.2 -3.8,-4.6'

const ORBIT_ANGLES_3 = [-Math.PI / 2, Math.PI / 2 - 0.58, Math.PI / 2 + 0.58] as const
const ORBIT_ANGLES_5 = Array.from({ length: 5 }, (_, i) => -Math.PI / 2 + (i * Math.PI * 2) / 5)

export default function CrystalFusion({ count = 3, onDone }: { count?: 3 | 5; onDone: () => void }) {
  const isFive = count === 5
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '')
  const doneRef = useRef(false)
  const onDoneRef = useRef(onDone)
  onDoneRef.current = onDone

  const shards = isFive ? SHARDS_5 : SHARDS_3
  const rays = isFive ? Array.from({ length: 12 }, (_, i) => i * 30) : Array.from({ length: 8 }, (_, i) => i * 45)
  const orbitAngles = isFive ? ORBIT_ANGLES_5 : ORBIT_ANGLES_3

  const rootRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const arcRefs = useRef<(SVGPathElement | null)[]>([])
  const gemRefs = useRef<(SVGGElement | null)[]>([])
  const gemWarmRefs = useRef<(SVGPathElement | null)[]>([])
  const lockGroupRef = useRef<SVGGElement>(null)
  const superGroupRef = useRef<SVGGElement>(null)
  const superSheenRef = useRef<SVGPolygonElement>(null)
  const burstGroupRef = useRef<SVGGElement>(null)
  const ringMainRef = useRef<SVGCircleElement>(null)
  const ringDashRef = useRef<SVGCircleElement>(null)
  const ringOuterRef = useRef<SVGCircleElement>(null)
  const shardRefs = useRef<(SVGGElement | null)[]>([])
  const crownStarRefs = useRef<(SVGGElement | null)[]>([])

  useEffect(() => {
    const T_PULL = 650
    const T_FUSE = isFive ? 1260 : 1200
    const T_HOLD = isFive ? 2100 : 1850
    const T_END = isFive ? 2550 : 2250

    const finish = () => {
      if (!doneRef.current) {
        doneRef.current = true
        onDoneRef.current()
      }
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      if (isFive) sounds.masteryBurst()
      else sounds.fusionBurst()
      const t = window.setTimeout(finish, 450)
      return () => window.clearTimeout(t)
    }

    sounds.fusionCharge()

    const W = window.innerWidth
    const H = window.innerHeight
    const cx = W / 2
    const cy = H * 0.51
    const unit = Math.min(W, H) / 760
    const orbitR = Math.round((isFive ? 94 : 78) * unit)
    const hudPts = measureHudGems(W, count)

    if (svgRef.current) svgRef.current.setAttribute('viewBox', `0 0 ${W} ${H}`)

    /* קשתות השליפה מה-HUD אל נקודות העוגן במרכז */
    const targets: Pt[] = orbitAngles.map((a) => ({
      x: cx + Math.cos(a) * orbitR,
      y: cy + Math.sin(a) * orbitR,
    }))
    const mid = (count - 1) / 2
    const controls: Pt[] = hudPts.map((p, i) => ({
      x: lerp(p.x, targets[i].x, 0.45) + (i - mid) * 38 * unit,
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

    const start = performance.now()
    let raf = 0
    let fused = false

    function frame(now: number) {
      const t = now - start
      if (rootRef.current) {
        const bgA = t < 240 ? t / 240 : t > T_HOLD ? 1 - clamp((t - T_HOLD) / (T_END - T_HOLD)) : 1
        rootRef.current.style.opacity = String(clamp(bgA))
      }

      /* ── שלבים 1+2: הקריסטלים נשלפים מה-HUD ומתהדקים בספירלה ── */
      if (t < T_FUSE) {
        if (superGroupRef.current) superGroupRef.current.style.opacity = '0'
        if (burstGroupRef.current) burstGroupRef.current.style.opacity = '0'

        if (t < T_PULL) {
          const p = clamp(t / T_PULL)
          if (lockGroupRef.current) {
            lockGroupRef.current.style.opacity = String(clamp((p - 0.5) / 0.5) * 0.78)
            lockGroupRef.current.setAttribute('transform', `translate(${cx} ${cy}) scale(${lerp(1.24, 1, easeOut3(p)) * unit})`)
          }
          for (let i = 0; i < count; i++) {
            const delay = i * (isFive ? 0.055 : 0.08)
            const lp = clamp((p - delay) / (1 - delay))
            const ep = easeOut3(lp)
            const pt = quadAt(hudPts[i], controls[i], targets[i], ep)
            const scl = lerp(0.58, isFive ? 1.24 : 1.28, ep) * unit
            const rot = lerp((i - mid) * 24, (i - mid) * 12, ep)
            const g = gemRefs.current[i]
            if (g) {
              g.style.opacity = String(clamp(lp * 4))
              g.setAttribute('transform', `translate(${pt.x} ${pt.y}) rotate(${rot}) scale(${scl})`)
            }
            const warm = gemWarmRefs.current[i]
            if (warm) warm.setAttribute('opacity', isFive ? '0.55' : '0')
            const arc = arcRefs.current[i]
            if (arc) {
              arc.style.opacity = String((1 - lp * 0.65) * 0.9)
              arc.style.strokeDashoffset = String(arcLengths[i] * (1 - ep))
            }
          }
        } else {
          /* שלב 2: ספירלה מהירה פנימה + התחממות לזהב + squash & stretch */
          const p = clamp((t - T_PULL) / (T_FUSE - T_PULL))
          const pullIn = easeIn3(p)
          const spin = p * p * (isFive ? 3.1 : 2.55)
          const r = lerp(orbitR, 6 * unit, pullIn)
          for (let i = 0; i < count; i++) {
            const arc = arcRefs.current[i]
            if (arc) arc.style.opacity = String(Math.max(0, 0.35 * (1 - p * 2.8)))
            const ang = orbitAngles[i] + spin
            const px = cx + Math.cos(ang) * r
            const py = cy + Math.sin(ang) * r
            const baseS = lerp(isFive ? 1.24 : 1.28, 1.54, p) * unit
            const sx = baseS * (1 + 0.14 * pullIn)
            const sy = baseS * (1 - 0.1 * pullIn)
            const rot = (ang * 180) / Math.PI + 90
            const g = gemRefs.current[i]
            if (g) {
              g.style.opacity = String(1 - clamp((p - 0.88) / 0.12))
              g.setAttribute('transform', `translate(${px} ${py}) rotate(${rot}) scale(${sx} ${sy})`)
            }
            const warm = gemWarmRefs.current[i]
            if (warm) warm.setAttribute('opacity', String(clamp((isFive ? 0.55 : 0) + (p - 0.1) / 0.7)))
          }
          if (lockGroupRef.current) {
            const lr = lerp(1, 0.36, pullIn)
            lockGroupRef.current.style.opacity = String(lerp(0.75, 1, p))
            lockGroupRef.current.setAttribute('transform', `translate(${cx} ${cy}) rotate(${p * (isFive ? 96 : 70)}) scale(${lr * unit})`)
          }
        }
      } else {
        /* ── שלב 3: רגע ההתחברות — קריסטל-על + פיצוץ קונפטי צבעוני + צליל חגיגי ── */
        if (!fused) {
          fused = true
          const gentle = feelLevel() === 'gentle'
          if (isFive) {
            sounds.masteryBurst()
            confettiBurst(cx, cy, gentle ? 70 : 170)
            cannons(gentle ? 40 : 100)
            confetti(gentle ? 25 : 75)
          } else {
            sounds.fusionBurst()
            confettiBurst(cx, cy, gentle ? 50 : 120)
            cannons(gentle ? 26 : 70)
          }
        }
        for (let i = 0; i < count; i++) {
          const g = gemRefs.current[i]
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
          const shrink = 1 - easeIn3(pOut) * 0.5
          const s = (isFive ? 3.35 : 2.95) * unit * pop * shrink
          superGroupRef.current.style.opacity = String(1 - pOut)
          superGroupRef.current.setAttribute('transform', `translate(${cx} ${cy}) scale(${s})`)
        }
        if (superSheenRef.current) {
          const sp = clamp((tb - 110) / 480)
          const sx = lerp(-24, 62, easeOut3(sp))
          superSheenRef.current.setAttribute('transform', `translate(${sx} 0)`)
          superSheenRef.current.setAttribute('opacity', sp > 0 && sp < 1 ? '0.86' : '0')
        }

        /* קרני שמש וקטוריות + טבעות חדות + רסיסי יהלום */
        if (burstGroupRef.current) {
          const burstA = t <= T_HOLD ? 1 : 1 - pOut
          burstGroupRef.current.style.opacity = String(burstA)
          burstGroupRef.current.setAttribute('transform', `translate(${cx} ${cy}) rotate(${pHold * (isFive ? 24 : 18)})`)
        }
        if (ringMainRef.current) {
          const rp = easeOut3(clamp(tb / 640))
          ringMainRef.current.setAttribute('r', String(lerp(42, isFive ? 156 : 134, rp) * unit))
          ringMainRef.current.style.opacity = String((1 - rp * 0.72) * (1 - pOut))
        }
        if (ringDashRef.current) {
          const rp = easeOut3(clamp((tb - 70) / 740))
          ringDashRef.current.setAttribute('r', String(lerp(56, isFive ? 178 : 152, rp) * unit))
          ringDashRef.current.style.opacity = String((1 - rp * 0.68) * (1 - pOut))
        }
        if (ringOuterRef.current) {
          const rp = easeOut3(clamp((tb - 130) / 820))
          ringOuterRef.current.setAttribute('r', String(lerp(72, 212, rp) * unit))
          ringOuterRef.current.style.opacity = String(rp > 0 ? (1 - rp * 0.78) * (1 - pOut) : 0)
        }
        shards.forEach((sh, i) => {
          const el = shardRefs.current[i]
          if (!el) return
          const sp = easeOut3(clamp((tb - i * 16) / 680))
          const d = sh.dist * unit * sp
          const sx = Math.cos(sh.ang) * d
          const sy = Math.sin(sh.ang) * d
          const sc = (1 - sp * 0.35) * (1 - pOut)
          el.style.opacity = String(sp > 0 ? clamp(1 - sp * 0.55) * (1 - pOut) : 0)
          el.setAttribute('transform', `translate(${sx} ${sy}) rotate(${sp * 110}) scale(${sc})`)
        })

        /* כתר 5 כוכבים מעל קריסטל-העל בהישג 5/5 */
        if (isFive) {
          CROWN_STARS.forEach((st, i) => {
            const el = crownStarRefs.current[i]
            if (!el) return
            const sp = clamp((tb - (70 + i * 45)) / 320)
            const pop = sp > 0 ? easeOutBack(sp) : 0
            const sc = st.scale * unit * pop * (1 - pOut * 0.5)
            const x = cx + st.dx * unit
            const y = cy + lerp(st.dy + 26, st.dy, easeOut3(sp)) * unit
            el.style.opacity = String(sp > 0 ? (1 - pOut) : 0)
            el.setAttribute('transform', `translate(${x} ${y}) rotate(${st.rot}) scale(${sc})`)
          })
        }
      }

      if (t >= T_END) { finish(); return }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count])

  const cyanGrad = `cfCyan${uid}`
  const warmGrad = `cfWarm${uid}`
  const clipId = `cfClip${uid}`

  return (
    <div
      ref={rootRef}
      data-crystal-fusion={count}
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 80,
        pointerEvents: 'none',
        background: alpha('color-ink', isFive ? 22 : 18),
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
        {Array.from({ length: count }, (_, i) => (
          <path
            key={`arc-${i}`}
            ref={(el) => { arcRefs.current[i] = el }}
            fill="none"
            strokeWidth={i % 2 === 1 ? 3 : 4}
            strokeLinecap="round"
            style={{
              stroke: isFive
                ? i % 2 === 0 ? 'var(--color-human)' : 'var(--color-surface)'
                : i === 1 ? 'var(--color-surface)' : 'var(--color-crystal-cyan-mid)',
              opacity: 0,
            }}
          />
        ))}

        {/* שלב 2: טבעת נעילה וקרניים קצרות במרכז */}
        <g ref={lockGroupRef} style={{ opacity: 0 }}>
          <circle r={isFive ? 68 : 56} fill="none" strokeWidth="3.5" style={{ stroke: isFive ? 'var(--color-human-soft)' : 'var(--color-surface)' }} />
          <circle r={isFive ? 76 : 63} fill="none" strokeWidth="2.5" style={{ stroke: 'var(--color-ink)' }} opacity="0.55" />
          <circle r={isFive ? 36 : 30} style={{ fill: isFive ? 'var(--color-human-soft)' : 'var(--color-crystal-pulse)' }} opacity="0.82" />
          {rays.map((deg) => (
            <line
              key={`tick-${deg}`}
              x1="0" y1={isFive ? -86 : -74} x2="0" y2={isFive ? -106 : -92}
              strokeWidth="3"
              strokeLinecap="round"
              transform={`rotate(${deg})`}
              style={{ stroke: 'var(--color-surface)' }}
            />
          ))}
        </g>

        {/* הקריסטלים המתכנסים (3 או 5) */}
        {Array.from({ length: count }, (_, i) => (
          <g key={`gem-${i}`} ref={(el) => { gemRefs.current[i] = el }} style={{ opacity: 0 }}>
            <g transform="translate(-24 -22)">
              <path d={GEM_PATH} fill={`url(#${cyanGrad})`} />
              <path ref={(el) => { gemWarmRefs.current[i] = el }} d={GEM_PATH} fill={`url(#${warmGrad})`} opacity="0" />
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

        {/* שלב 3: פריזמה וקטורית (קרני שמש + טבעות חדות + רסיסי יהלום) */}
        <g ref={burstGroupRef} style={{ opacity: 0 }}>
          {rays.map((deg, idx) => (
            <polygon
              key={`ray-${deg}`}
              points={isFive ? '0,-162 12,-104 -12,-104' : '0,-138 11,-96 -11,-96'}
              transform={`rotate(${deg})`}
              style={{ fill: idx % 2 === 0 ? 'var(--color-surface)' : 'var(--color-human-soft)' }}
              opacity="0.92"
            />
          ))}
          <circle ref={ringMainRef} r="60" fill="none" strokeWidth="4.5" style={{ stroke: 'var(--color-surface)' }} />
          <circle ref={ringDashRef} r="72" fill="none" strokeWidth="2.5" strokeDasharray="18 10" style={{ stroke: 'var(--color-human)' }} />
          {isFive && (
            <circle ref={ringOuterRef} r="84" fill="none" strokeWidth="3" strokeDasharray="8 12" style={{ stroke: 'var(--color-crystal-full-top)', opacity: 0 }} />
          )}
          {shards.map((sh, i) => (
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
            <path d={GEM_PATH} fill="none" strokeWidth={isFive ? '9' : '7'} strokeLinejoin="round" style={{ stroke: 'var(--color-crystal-full-bottom)' }} opacity={isFive ? '0.52' : '0.4'} />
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

        {/* כתר 5 כוכבים מעל קריסטל-העל בהישג 5/5 */}
        {isFive && CROWN_STARS.map((_, i) => (
          <g key={`star-${i}`} ref={(el) => { crownStarRefs.current[i] = el }} style={{ opacity: 0 }}>
            <polygon
              points={STAR_POINTS}
              strokeWidth="2"
              strokeLinejoin="round"
              style={{
                fill: i === 2 ? 'var(--color-surface)' : 'var(--color-crystal-full-top)',
                stroke: 'var(--color-holo-deep)',
              }}
            />
          </g>
        ))}
      </svg>
    </div>
  )
}
