import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { sounds } from '../gameFeel/engine'
import type { Puzzle } from '../useGameEngine'
import { scaleMatchPairs } from '../../../shared/lib/difficultyScaling'
import { FailPips } from './failUi'
import { triggerErrorFlash } from './errorFlash'
import type { PuzzleTelemetry } from '../../../shared/lib/answerTelemetry'
import { alignPair, connectorPath, shuffledPairOrder } from './matchPairs'
import { MathText } from '../../../shared/ui/MathText'

interface Props {
  puzzle: Puzzle
  onResult: (r: { correct: boolean; score?: number }) => void
  tel?: PuzzleTelemetry
}

type Side = 'a' | 'b'
interface Point { x: number; y: number }
interface ActiveLine {
  side: Side
  pair: number
  mode: 'drag' | 'click'
  downX: number
  downY: number
  downTime: number
  moved: boolean
}
interface LineCoords { x1: number; y1: number; x2: number; y2: number }

const DRAG_THRESHOLD_PX = 8
const LONG_PRESS_MS = 220

const prefersReduced = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/* התאמת זוגות עם מתיחת קווים בין שתי העמודות:
   · קליק בודד על מושג (בכל צד) → קו יוצא ממנו ועוקב אחרי העכבר עד קליק שני (בעמודה השנייה לבדיקה, או בשטח ריק לשחרור).
   · לחיצה ארוכה וגרירה → אותה פעולה בדיוק בשחרור העכבר/אצבע.
   · מקלדת (Enter/Space) נשארת נגישה לבחירה בשני צעדים. */
export default function MatchPairsChallenge({ puzzle, onResult, tel }: Props) {
  const pairs = useMemo(() => puzzle.pairs ?? [], [puzzle.pairs])
  const mistakeBudget = scaleMatchPairs(puzzle.difficulty ?? 5).maxMistakes
  const [rowsB, setRowsB] = useState(() => shuffledPairOrder(pairs.length))
  const [matched, setMatched] = useState<ReadonlySet<number>>(new Set())
  const [picked, setPicked] = useState<{ side: Side; pair: number } | null>(null)
  const [hoveredTarget, setHoveredTarget] = useState<{ side: Side; pair: number } | null>(null)
  const [liveLine, setLiveLine] = useState<LineCoords | null>(null)
  const [wrong, setWrong] = useState<readonly number[]>([])
  const [wrongLine, setWrongLine] = useState<LineCoords | null>(null)
  const [matchedLines, setMatchedLines] = useState<Array<{ pair: number } & LineCoords>>([])
  const [mistakes, setMistakes] = useState(0)
  const [over, setOver] = useState<'win' | 'lose' | null>(null)
  const [gaveUp, setGaveUp] = useState(false)

  const stage = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const lastTop = useRef(new Map<string, number>())
  const activeRef = useRef<ActiveLine | null>(null)

  /* מציאת קואורדינטת העוגן (הקצה הפנימי הפונה לרווח שבין שתי העמודות) ביחס ל-stage */
  const getAnchor = useCallback((side: Side, pair: number): Point | null => {
    const root = stage.current
    const el = grid.current?.querySelector<HTMLElement>(side === 'a' ? `[data-pair-a="${pair}"]` : `[data-pair-b="${pair}"]`)
    if (!root || !el) return null
    const rr = root.getBoundingClientRect()
    const er = el.getBoundingClientRect()
    /* ב-RTL: עמודה a בימין (הקצה הפנימי הוא left), עמודה b בשמאל (הקצה הפנימי הוא right) */
    const x = side === 'a' ? er.left - rr.left : er.right - rr.left
    const y = er.top + er.height / 2 - rr.top
    return { x, y }
  }, [])

  /* מדידת קווי הזוגות שנפתרו (מתעדכן אחרי יישור השורות ובשינוי גודל) */
  const measureMatchedLines = useCallback(() => {
    const next: Array<{ pair: number } & LineCoords> = []
    for (const pair of matched) {
      const pA = getAnchor('a', pair)
      const pB = getAnchor('b', pair)
      if (pA && pB) next.push({ pair, x1: pA.x, y1: pA.y, x2: pB.x, y2: pB.y })
    }
    setMatchedLines(next)
  }, [getAnchor, matched])

  /* ההסבר נוסע לשורה של המושג, ולא קופץ */
  useLayoutEffect(() => {
    const items = [...(grid.current?.querySelectorAll<HTMLElement>('[data-pair-b]') ?? [])]
    for (const el of items) {
      const id = el.dataset.pairB!
      const top = el.getBoundingClientRect().top
      const was = lastTop.current.get(id)
      if (was !== undefined && Math.abs(was - top) > 12 && !prefersReduced()) {
        el.animate([{ transform: `translateY(${was - top}px)` }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.3,.8,.4,1)' })
      }
      lastTop.current.set(id, top)
    }
    measureMatchedLines()
  }, [rowsB, measureMatchedLines])

  useEffect(() => {
    const el = stage.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => measureMatchedLines())
    ro.observe(el)
    return () => ro.disconnect()
  }, [measureMatchedLines])

  const clearActive = useCallback(() => {
    activeRef.current = null
    setPicked(null)
    setHoveredTarget(null)
    setLiveLine(null)
  }, [])

  const revealAll = useCallback(() => {
    clearActive()
    setOver('lose')
    setRowsB(pairs.map((_, i) => i))
    setMatched(new Set(pairs.map((_, i) => i)))
  }, [clearActive, pairs])

  /* בדיקת התאמה בין מושג בעמודה a למושג בעמודה b */
  const evaluatePair = useCallback((a: number, b: number) => {
    clearActive()
    const match = a === b
    tel?.act('pair', { a, b, match })
    if (match) {
      const m = new Set(matched).add(a)
      setMatched(m)
      setRowsB((rows) => alignPair(rows, a))
      setWrong([])
      setWrongLine(null)
      if (m.size === pairs.length) {
        setOver('win')
        setTimeout(() => onResult({ correct: true, score: 1 }), 600)
      } else {
        sounds.step()
      }
      return
    }
    const next = mistakes + 1
    setMistakes(next)
    setWrong([a, b])
    const pA = getAnchor('a', a)
    const pB = getAnchor('b', b)
    if (pA && pB) setWrongLine({ x1: pA.x, y1: pA.y, x2: pB.x, y2: pB.y })
    triggerErrorFlash()
    setTimeout(() => {
      setWrong([])
      setWrongLine(null)
    }, 420)
    if (next >= mistakeBudget) {
      revealAll()
      setTimeout(() => onResult({ correct: false }), 900)
    }
  }, [clearActive, getAnchor, matched, mistakeBudget, mistakes, onResult, pairs.length, revealAll, tel])

  /* איתור תא מושג מתחת לנקודה במסך */
  const hitCellAt = useCallback((clientX: number, clientY: number): { side: Side; pair: number } | null => {
    const el = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-pair-side]')
    if (!el || !grid.current?.contains(el)) return null
    const side = el.dataset.pairSide as Side | undefined
    const pair = Number(side === 'a' ? el.dataset.pairA : el.dataset.pairB)
    if (!side || Number.isNaN(pair)) return null
    return { side, pair }
  }, [])

  /* עדכון הקו החי למיקום העכבר (כולל הצמדה מגנטית לתא יעד בעמודה השנייה) */
  const updateLiveLine = useCallback((origin: { side: Side; pair: number }, clientX: number, clientY: number) => {
    const root = stage.current
    const start = getAnchor(origin.side, origin.pair)
    if (!root || !start) return
    const hit = hitCellAt(clientX, clientY)
    const validTarget = hit && hit.side !== origin.side && !matched.has(hit.pair) ? hit : null
    setHoveredTarget(validTarget)
    if (validTarget) {
      const end = getAnchor(validTarget.side, validTarget.pair)
      if (end) {
        setLiveLine({ x1: start.x, y1: start.y, x2: end.x, y2: end.y })
        return
      }
    }
    const rr = root.getBoundingClientRect()
    setLiveLine({ x1: start.x, y1: start.y, x2: clientX - rr.left, y2: clientY - rr.top })
  }, [getAnchor, hitCellAt, matched])

  /* סיום מתיחת קו בנקודה נתונה (בשחרור גרירה או בקליק שני) */
  const releaseAt = useCallback((origin: { side: Side; pair: number }, clientX: number, clientY: number) => {
    const hit = hitCellAt(clientX, clientY)
    if (hit && hit.side !== origin.side && !matched.has(hit.pair)) {
      const a = hit.side === 'a' ? hit.pair : origin.pair
      const b = hit.side === 'b' ? hit.pair : origin.pair
      evaluatePair(a, b)
      return
    }
    /* שוחרר בשטח ריק או על אותה עמודה — הקו נעלם */
    clearActive()
  }, [clearActive, evaluatePair, hitCellAt, matched])

  /* מאזיני חלון בזמן שיש קו פעיל: תזוזת עכבר/אצבע, שחרור גרירה, קליק שני לשחרור, ו-Escape לביטול */
  useEffect(() => {
    if (!picked || over) return

    function onMove(e: PointerEvent) {
      const act = activeRef.current
      if (!act) return
      if (!act.moved && Math.hypot(e.clientX - act.downX, e.clientY - act.downY) >= DRAG_THRESHOLD_PX) {
        act.moved = true
      }
      updateLiveLine(act, e.clientX, e.clientY)
    }

    function onUp(e: PointerEvent) {
      const act = activeRef.current
      if (!act || act.mode !== 'drag') return
      const heldLong = performance.now() - act.downTime >= LONG_PRESS_MS
      const hit = hitCellAt(e.clientX, e.clientY)
      const stillOnOrigin = !!hit && hit.side === act.side && hit.pair === act.pair
      if (act.moved || heldLong || !stillOnOrigin) {
        /* גרירה / לחיצה ארוכה — שחרור הקו בנקודה הזו */
        releaseAt(act, e.clientX, e.clientY)
      } else {
        /* קליק בודד קצר — מעבר למצב מעקב אחרי העכבר עד הקליק הבא */
        act.mode = 'click'
        updateLiveLine(act, e.clientX, e.clientY)
      }
    }

    function onSecondDown(e: PointerEvent) {
      const act = activeRef.current
      if (!act || act.mode !== 'click') return
      const target = e.target as HTMLElement | null
      const onCell = !!target?.closest('[data-pair-side]')
      if (onCell) {
        /* מונע מה-onPointerDown של התא להתחיל מיד קו חדש באותה לחיצה */
        e.stopPropagation()
        e.preventDefault()
      }
      releaseAt(act, e.clientX, e.clientY)
    }

    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') clearActive()
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', clearActive)
    window.addEventListener('pointerdown', onSecondDown, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', clearActive)
      window.removeEventListener('pointerdown', onSecondDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [picked, over, clearActive, hitCellAt, releaseAt, updateLiveLine])

  /* התחלת קו בלחיצה על תא (עכבר או מגע) */
  function handleCellPointerDown(e: React.PointerEvent, side: Side, pair: number) {
    if (e.button !== 0 || over || matched.has(pair)) return
    if (activeRef.current?.mode === 'click') return /* מטופל ע"י onSecondDown ב-capture */
    e.preventDefault()
    const act: ActiveLine = {
      side,
      pair,
      mode: 'drag',
      downX: e.clientX,
      downY: e.clientY,
      downTime: performance.now(),
      moved: false,
    }
    activeRef.current = act
    setPicked({ side, pair })
    const start = getAnchor(side, pair)
    if (start) setLiveLine({ x1: start.x, y1: start.y, x2: start.x, y2: start.y })
  }

  /* תמיכת מקלדת נגישה (Enter / Space) */
  function handleCellKeyDown(e: React.KeyboardEvent, side: Side, pair: number) {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    if (over || matched.has(pair)) return
    if (!picked || picked.side === side) {
      if (picked?.side === side && picked.pair === pair) {
        clearActive()
      } else {
        activeRef.current = { side, pair, mode: 'click', downX: 0, downY: 0, downTime: 0, moved: false }
        setPicked({ side, pair })
        setLiveLine(null)
      }
      return
    }
    const a = side === 'a' ? pair : picked.pair
    const b = side === 'b' ? pair : picked.pair
    evaluatePair(a, b)
  }

  const cell = (side: Side, pair: number, text: string) => {
    const isMatched = matched.has(pair)
    const isPicked = picked?.side === side && picked.pair === pair
    const isHovered = hoveredTarget?.side === side && hoveredTarget.pair === pair
    const isWrong = wrong.length > 0 && wrong[side === 'a' ? 0 : 1] === pair
    return (
      <button
        key={`${side}${pair}`}
        type="button"
        data-pair-side={side}
        data-pair-a={side === 'a' ? pair : undefined}
        data-pair-b={side === 'b' ? pair : undefined}
        data-pair-state={isMatched ? 'matched' : isPicked ? 'picked' : 'open'}
        data-pair-hover={isHovered ? 'true' : undefined}
        aria-pressed={isPicked}
        disabled={isMatched || !!over}
        onPointerDown={(e) => handleCellPointerDown(e, side, pair)}
        onKeyDown={(e) => handleCellKeyDown(e, side, pair)}
        className={`mp-cell mp-cell--${side} ${isWrong ? 'mp-wrong' : ''}`}
        style={{
          cursor: isMatched || over ? 'default' : 'pointer',
          fontWeight: side === 'a' ? 700 : 500,
        }}
      >
        <span className="mp-node" aria-hidden />
        {/* זוג שנמצא: הסימן ✓ בשני הצדדים, לא צבע לבד */}
        {isMatched && <span aria-hidden style={{ marginInlineEnd: 6 }}>✓</span>}
        <MathText text={text} />
      </button>
    )
  }

  return (
    <div style={{ width: 'min(490px, 54vw)', maxWidth: '100%', marginInline: 'auto' }}>
      <style>{`
        .mp-stage { position: relative; user-select: none; }
        .mp-grid { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 3fr); grid-auto-rows: minmax(40px, auto); gap: 6px 28px; position: relative; z-index: 1; }
        /* תא לחיץ: המתכון של כפתור (action, קו דיו, צל קשיח), עם נקודת עוגן בצד הפנימי למתיחת הקו */
        .mp-cell { position: relative; min-height: 40px; padding: 3px 11px; border-radius: .6rem; font-size: 15px; line-height: 1.25; text-align: start;
          touch-action: none;
          background: var(--color-action); color: var(--color-ink); border: 2px solid var(--color-ink); box-shadow: 2px 2px 0 var(--color-ink);
          transition: transform .08s ease, box-shadow .08s ease, background-color .08s ease, border-color .08s ease; }
        .mp-cell:active:not(:disabled) { background: var(--color-action-pressed); box-shadow: none; transform: translate(2px, 2px); }
        .mp-cell[aria-pressed="true"] { background: var(--color-ink); color: var(--color-surface); }
        .mp-cell[data-pair-hover="true"] { background: var(--color-human-soft); border-color: var(--color-ink); }
        .mp-cell[data-pair-state="matched"] { background: var(--color-correct); color: var(--color-surface); box-shadow: none; }
        .mp-cell:focus-visible { outline: 3px solid var(--color-machine-deep); outline-offset: 2px; }
        /* נקודת העוגן בצד הפונה לרווח שבין שתי העמודות (ב-RTL: שמאל ב-a, ימין ב-b) */
        .mp-node { position: absolute; top: 50%; width: 10px; height: 10px; border-radius: 50%; transform: translateY(-50%);
          background: var(--color-surface); border: 2px solid var(--color-ink); pointer-events: none; transition: background-color .12s ease, transform .12s ease; }
        .mp-cell--a .mp-node { left: -6px; }
        .mp-cell--b .mp-node { right: -6px; }
        .mp-cell[aria-pressed="true"] .mp-node,
        .mp-cell[data-pair-hover="true"] .mp-node { background: var(--color-human); transform: translateY(-50%) scale(1.22); }
        .mp-cell[data-pair-state="matched"] .mp-node { background: var(--color-correct); }
        .mp-svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; z-index: 3; }
        @keyframes mp-nudge { 0%,100% { transform: translateX(0) } 30% { transform: translateX(-4px) } 70% { transform: translateX(4px) } }
        @keyframes mp-line-in { from { opacity: 0; } to { opacity: 1; } }
        .mp-matched-line { animation: mp-line-in .24s ease .12s both; }
        .mp-wrong { animation: mp-nudge .34s ease; }
        @media (prefers-reduced-motion: reduce) { .mp-wrong, .mp-matched-line { animation: none; } }
      `}</style>
      <p data-challenge-q className="text-sm mb-2" style={{ opacity: 0.75 }}><MathText text={puzzle.question} /></p>
      <FailPips remaining={mistakeBudget - mistakes} total={mistakeBudget} label="טעויות" />
      {over === 'lose' && (
        <p className="text-sm text-center" style={{ color: 'var(--color-wrong)', margin: '0 0 6px' }}>
          {gaveUp ? 'אלו הזוגות הנכונים' : 'נגמרו הטעויות — אלו הזוגות הנכונים'}
        </p>
      )}
      {/* במה עם רשת התאים ושכבת SVG למתיחת הקווים מעל הרווח שבין שתי העמודות */}
      <div className="mp-stage" ref={stage}>
        <div className="mp-grid" ref={grid}>
          {pairs.map((p, row) => [cell('a', row, p.a), cell('b', rowsB[row], pairs[rowsB[row]].b)])}
        </div>
        <svg className="mp-svg" aria-hidden="true">
          {/* קווים קבועים לזוגות שכבר הותאמו */}
          {matchedLines.map((l) => {
            const d = connectorPath(l.x1, l.y1, l.x2, l.y2)
            return (
              <g key={`m-${l.pair}`} className="mp-matched-line">
                <path d={d} fill="none" stroke="var(--color-ink)" strokeWidth={5.5} strokeLinecap="round" />
                <path d={d} fill="none" stroke="var(--color-correct)" strokeWidth={3} strokeLinecap="round" />
              </g>
            )
          })}
          {/* קו אדום קצר בזמן טעות */}
          {wrongLine && (() => {
            const d = connectorPath(wrongLine.x1, wrongLine.y1, wrongLine.x2, wrongLine.y2)
            return (
              <g>
                <path d={d} fill="none" stroke="var(--color-ink)" strokeWidth={6} strokeLinecap="round" />
                <path d={d} fill="none" stroke="var(--color-wrong)" strokeWidth={3.5} strokeLinecap="round" strokeDasharray="6 4" />
              </g>
            )
          })()}
          {/* קו פעיל הנמתח מהמושג אל העכבר (או מוצמד ליעד) */}
          {liveLine && (() => {
            const d = connectorPath(liveLine.x1, liveLine.y1, liveLine.x2, liveLine.y2)
            return (
              <g>
                <path d={d} fill="none" stroke="var(--color-ink)" strokeWidth={6} strokeLinecap="round" />
                <path d={d} fill="none" stroke="var(--color-human)" strokeWidth={3.2} strokeLinecap="round" />
                <circle cx={liveLine.x2} cy={liveLine.y2} r={5} fill="var(--color-human)" stroke="var(--color-ink)" strokeWidth={2} />
              </g>
            )
          })()}
        </svg>
      </div>
      {!over && (
        <div className="flex justify-center mt-2">
          <button
            className="holo-button holo-button--sm text-sm"
            style={{ padding: 'calc(0.25rem - 1px) 0.75rem' }} /* אותו גובה כמו לפני ההמרה (הקו עבה ב-1px) */
            onClick={() => {
              tel?.act('gave_up')
              setGaveUp(true)
              revealAll()
              onResult({ correct: false })
            }}
          >
            ויתור על האתגר 🏳️
          </button>
        </div>
      )}
    </div>
  )
}
