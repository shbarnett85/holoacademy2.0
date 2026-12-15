import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { TILE_SAMPLE, sameLookTiles, tileAtPoint, tileBackground, tileFits, tilesSolved } from './tileView'
import { sounds } from '../gameFeel/engine'
import type { Puzzle } from '../useGameEngine'
import { scaleTileSwap } from '../../../shared/lib/difficultyScaling'
import { FailPips } from './failUi'
import { triggerErrorFlash } from './errorFlash'
import type { PuzzleTelemetry } from '../../../shared/lib/answerTelemetry'

const prefersReduced = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

interface Props {
  puzzle: Puzzle
  imageUrl?: string
  onResult: (r: { correct: boolean; score?: number }) => void
  /* טלמטריית תשובות (1B) — hook נפרד לצד onResult */
  tel?: PuzzleTelemetry
}

/* ערבוב Fisher-Yates שמבטיח שהמצב ההתחלתי אינו פתור */
function shuffled(count: number): number[] {
  let arr: number[]
  do {
    arr = Array.from({ length: count }, (_, i) => i)
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[arr[i], arr[j]] = [arr[j], arr[i]]
    }
  } while (arr.every((v, i) => v === i))
  return arr
}

const DRAG_THRESHOLD_PX = 8

/* פאזל הזזה — התמונה מחולקת לרשת מעורבבת; גוררים או לוחצים כדי להחליף אריחים עד שהתמונה שלמה */
export default function TileSwapChallenge({ puzzle, imageUrl, onResult, tel }: Props) {
  /* גודל הרשת נקבע לפי רמת הקושי (2x2 → 5x5); נפילה ל-gridSize מהנתונים אם אין difficulty */
  const scale = puzzle.difficulty != null ? scaleTileSwap(puzzle.difficulty) : null
  const n = scale ? scale.gridSize : Math.min(5, Math.max(2, puzzle.gridSize ?? 3))
  const count = n * n
  /* תקציב "החלפות גרועות" (שני האריחים נשארו לא במקומם) לפי הרמה */
  const maxBadSwaps = scale ? scale.maxBadSwaps : Math.max(3, count)
  const [order, setOrder] = useState(() => shuffled(count))
  const [selected, setSelected] = useState<number | null>(null)
  const [badSwaps, setBadSwaps] = useState(0)
  const [done, setDone] = useState<'win' | 'lose' | null>(null)
  const [drag, setDrag] = useState<{ from: number; over: number | null; dx: number; dy: number } | null>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ from: number; startX: number; startY: number; moved: boolean } | null>(null)
  const justDraggedRef = useRef(false)
  /* רגע הניצחון: תצוגה גדולה של התמונה השלמה (lightbox) לפני פאנל ההצלחה */
  const [showcase, setShowcase] = useState(false)
  const [gaveUp, setGaveUp] = useState(false)
  /* היחס האמיתי של התמונה: הלוח ריבועי, והתמונה נחתכת אליו ולא נמעכת. עד שנטענה: היחס של תמונות הסצנה */
  const [aspect, setAspect] = useState(16 / 9)
  /* אריחים שנראים אותו דבר (שמיים שחורים) מתחלפים בלי הבדל: אי אפשר לדעת מה מקומו של כל אחד */
  const [look, setLook] = useState<Set<number>[] | null>(null)

  useEffect(() => {
    if (!imageUrl) return
    let cancelled = false
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      if (cancelled || !img.naturalWidth) return
      const ratio = img.naturalWidth / img.naturalHeight
      setAspect(ratio)
      try {
        const side = n * TILE_SAMPLE
        const c = document.createElement('canvas')
        c.width = side
        c.height = side
        const g = c.getContext('2d', { willReadFrequently: true })
        if (!g) return
        const cut = Math.min(img.naturalWidth, img.naturalHeight)
        g.imageSmoothingQuality = 'high'
        g.drawImage(img, (img.naturalWidth - cut) / 2, (img.naturalHeight - cut) / 2, cut, cut, 0, 0, side, side)
        const found = sameLookTiles(g.getImageData(0, 0, side, side).data, n)
        /* תמונה אחידה לגמרי: אין מה לפתור, ולכן נשארים עם הסדר המדויק */
        if (found.some((s) => s.size === count)) return
        setLook(found)
        /* הערבוב יצא פתור מבחינת העין: מערבבים שוב, כל עוד לא נגעו בלוח */
        setOrder((cur) => {
          if (!tilesSolved(cur, found)) return cur
          let next = cur
          for (let i = 0; i < 50 && tilesSolved(next, found); i++) next = shuffled(count)
          return next
        })
      } catch { /* תמונה שאוסרת קריאה (CORS): נשארים עם הסדר המדויק */ }
    }
    img.src = imageUrl
    return () => { cancelled = true }
  }, [imageUrl, n, count])

  const swapTiles = useCallback((from: number, to: number) => {
    if (done || from === to) return
    const next = [...order]
    ;[next[from], next[to]] = [next[to], next[from]]
    setSelected(null)
    setOrder(next)
    const solved = tilesSolved(next, look)
    /* "החלפה גרועה" — אף אחד משני האריחים שהוחלפו לא נחת במקום שמתאים לו */
    const landedHome = tileFits(next[from], from, look) || tileFits(next[to], to, look)
    tel?.act('swap', { from, to, tiles: [order[from], order[to]], bad: !landedHome && !solved })
    if (solved) {
      setDone('win')
      setOrder(Array.from({ length: count }, (_, i) => i)) /* גם אריחים דומים חוזרים למקום המדויק: כוכב קטן נשאר איפה שהיה */
      if (imageUrl && !prefersReduced()) {
        /* תצוגה גדולה של התמונה השלמה → פאנל ההצלחה */
        setTimeout(() => setShowcase(true), 520)
        setTimeout(() => { setShowcase(false); onResult({ correct: true, score: 1 }) }, 2500)
      } else {
        setTimeout(() => onResult({ correct: true, score: 1 }), 650)
      }
      return
    }
    if (!landedHome) {
      const b = badSwaps + 1
      setBadSwaps(b)
      triggerErrorFlash()
      if (b >= maxBadSwaps) {
        setDone('lose')
        setOrder(Array.from({ length: count }, (_, i) => i)) /* חשיפת התמונה הפתורה */
        setTimeout(() => onResult({ correct: false, score: 0 }), 1100)
      }
    } else {
      sounds.step() /* אריח שנחת במקומו הנכון (צעד-ביניים) */
    }
  }, [badSwaps, count, done, imageUrl, look, maxBadSwaps, onResult, order, tel])

  const swapTilesRef = useRef(swapTiles)
  swapTilesRef.current = swapTiles

  useEffect(() => {
    if (done) { dragRef.current = null; setDrag(null); return }
    function onMove(e: PointerEvent) {
      const d = dragRef.current
      if (!d) return
      const dx = e.clientX - d.startX
      const dy = e.clientY - d.startY
      if (!d.moved) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return
        d.moved = true
        setSelected(null)
      }
      const rect = gridRef.current?.getBoundingClientRect()
      const over = rect ? tileAtPoint(rect, n, e.clientX, e.clientY) : null
      setDrag({ from: d.from, over, dx, dy })
    }
    function endDrag(e?: PointerEvent) {
      const d = dragRef.current
      if (!d) return
      dragRef.current = null
      const wasMoved = d.moved
      setDrag(null)
      if (!wasMoved) return
      justDraggedRef.current = true
      requestAnimationFrame(() => { justDraggedRef.current = false })
      if (!e) return
      const rect = gridRef.current?.getBoundingClientRect()
      const over = rect ? tileAtPoint(rect, n, e.clientX, e.clientY) : null
      if (over !== null && over !== d.from) swapTilesRef.current(d.from, over)
    }
    const cancel = () => endDrag()
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', endDrag)
    window.addEventListener('pointercancel', cancel)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', endDrag)
      window.removeEventListener('pointercancel', cancel)
    }
  }, [done, n])

  function clickTile(pos: number) {
    if (justDraggedRef.current) { justDraggedRef.current = false; return }
    if (done) return
    if (selected === null) {
      setSelected(pos)
      return
    }
    if (selected === pos) {
      setSelected(null)
      return
    }
    swapTiles(selected, pos)
  }

  const remaining = maxBadSwaps - badSwaps

  return (
    <div className="mt-4" data-board-root>
      <style>{`
        /* הקווים בין האריחים הם הרקע (דיו) שנראה דרך הרווחים. אריח לחיץ בלי תמונה: המתכון של כפתור */
        .tileswap-grid { background: var(--color-ink); border: var(--border-student); }
        .tileswap-grid.solved { gap: 0 !important; }
        .tileswap-grid button { background-color: var(--color-action); color: var(--color-ink); }
        .tileswap-grid button:active { background-color: var(--color-action-pressed); }
        @keyframes ts-lightbox-in { from{opacity:0;} to{opacity:1;} }
        @keyframes ts-img-in { from{transform:scale(0.8);opacity:0;} to{transform:scale(1);opacity:1;} }
        @keyframes ts-caption-in { from{transform:translateY(14px);opacity:0;} to{transform:translateY(0);opacity:1;} }
      `}</style>

      {/* רגע הניצחון — התמונה השלמה בגדול על כל המסך (פורטל: לא כלוא בגבולות הפאנל) */}
      {showcase && imageUrl && createPortal(
        <div
          aria-hidden
          style={{
            position: 'fixed', inset: 0, zIndex: 75, display: 'flex', flexDirection: 'column',
            alignItems: 'center', justifyContent: 'center', gap: 16,
            background: 'var(--color-scrim)',
            animation: 'ts-lightbox-in 0.4s ease',
          }}
        >
          <img
            src={imageUrl}
            alt=""
            style={{
              maxWidth: '86vw', maxHeight: 'var(--tile-maxh, 66dvh)', borderRadius: 'var(--radius-student)',
              border: 'var(--border-student)',
              boxShadow: 'var(--shadow-student)',
              animation: 'ts-img-in 0.55s cubic-bezier(0.2,0.85,0.3,1)',
            }}
          />
          {/* הכיתוב על משטח לבן עם קו דיו: טקסט בדיו, קריא מעל המסך הכהה */}
          <div style={{
            fontSize: 21, fontWeight: 800, color: 'var(--color-ink)', fontFamily: 'var(--font-display)',
            background: 'var(--color-surface)', border: 'var(--border-student)', borderRadius: 'var(--radius-button)', padding: '2px 16px',
            animation: 'ts-caption-in 0.5s ease 0.25s both',
          }}>
            ✨ הַתְּמוּנָה הוּשְׁלְמָה!
          </div>
        </div>,
        document.body,
      )}
      <p data-challenge-q className="text-sm mb-1" style={{ opacity: 0.75 }}>{puzzle.question}</p>
      {!done && (
        <p data-solution-hide className="text-xs mb-3" style={{ color: 'var(--color-muted)' }}>
          גררו חלק אל חלק אחר או לחצו להחלפה
        </p>
      )}

      {/* מד החלפות גרועות שנותרו */}
      <FailPips remaining={remaining} total={maxBadSwaps} label="החלפות" />

      {done === 'lose' && (
        <p className="text-sm mb-3" style={{ color: 'var(--color-wrong)' }}>{gaveUp ? 'זו התמונה השלמה' : '💥 נגמרו ההחלפות — זו התמונה השלמה'}</p>
      )}

      {/* dir="ltr" מפורש: לוגיקת האינדקסים (col = value % n, אינדקס 0 = שמאל) מניחה LTR.
          בלי זה הקונטיינר יורש rtl מהמערכת והתמונה הפתורה מתהפכת אופקית. */}
      <div
        ref={gridRef}
        dir="ltr"
        data-board="tile"
        className={`tileswap-grid mx-auto ${done === 'win' ? 'solved' : ''}`}
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${n}, 1fr)`,
          gap: '3px',
          width: 'var(--tile-board, min(78vw, 300px, max(190px, calc(100dvh - 518px))))', /* על הבמה: כמעט כל חלון התמונה (--tile-board ב-index.css); אחרת הלוח מתכווץ כדי שלא תהיה גלילה בפאנל */
          aspectRatio: '1 / 1',
          borderRadius: '0.6rem',
          overflow: drag ? 'visible' : 'hidden',
          touchAction: done ? 'auto' : 'none',
        }}
      >
        {order.map((value, pos) => {
          const row = Math.floor(value / n)
          const col = value % n
          const isSel = selected === pos
          const isDragged = drag?.from === pos
          const isDropTarget = drag !== null && drag.over === pos && drag.from !== pos
          const bg = tileBackground(col, row, n, aspect)
          return (
            <button
              key={pos}
              data-tile-pos={pos}
              onPointerDown={(e) => {
                if (done || e.button !== 0) return
                dragRef.current = { from: pos, startX: e.clientX, startY: e.clientY, moved: false }
              }}
              onClick={() => clickTile(pos)}
              style={{
                position: 'relative',
                aspectRatio: '1 / 1',
                cursor: done ? 'default' : isDragged ? 'grabbing' : 'grab',
                padding: 0,
                userSelect: 'none',
                zIndex: isDragged ? 10 : undefined,
                pointerEvents: isDragged ? 'none' : undefined,
                /* בלי קו על האריח עצמו (הקווים הם הרווחים ברשת), כדי שחלון התמונה לא יזוז כשבוחרים.
                   אריח נבחר: טבעת דיו ובתוכה טבעת לבנה (נראית על כל תמונה), והאריח מתכווץ מעט */
                border: 'none',
                outline: isDragged ? '2px solid var(--color-ink)' : 'none',
                transform: isDragged
                  ? `translate(${drag.dx}px, ${drag.dy}px) scale(1.05)`
                  : isDropTarget
                    ? 'scale(0.92)'
                    : isSel
                      ? 'scale(0.94)'
                      : 'scale(1)',
                transition: isDragged ? 'none' : 'transform 0.15s, background-position 0.25s ease',
                /* בלי תמונה: אריח לחיץ ב-action (מה-style למעלה); אחרי הסיום כבר לא לחיץ, ולכן לבן */
                backgroundColor: done ? 'var(--color-surface)' : undefined,
                backgroundImage: imageUrl ? `url(${imageUrl})` : undefined,
                backgroundSize: bg.size,
                backgroundPosition: bg.position,
                fontSize: '1.1rem',
                fontWeight: 700,
                boxShadow: isDragged
                  ? 'var(--shadow-student)'
                  : isDropTarget
                    ? 'inset 0 0 0px 3px var(--color-ink), inset 0 0 0px 6px var(--color-action)'
                    : isSel
                      ? 'inset 0 0 0px 3px var(--color-ink), inset 0 0 0px 6px var(--color-surface)'
                      : 'none',
              }}
            >
              {/* fallback למספרים אם אין תמונת סצנה */}
              {!imageUrl && value + 1}
            </button>
          )
        })}
      </div>

      <div className="flex justify-center gap-3 mt-4">
        {!done && (
          <button
            className="holo-button holo-button--sm text-sm"
            style={{ padding: 'calc(0.25rem - 1px) 0.75rem' }} /* אותו גובה כמו לפני ההמרה (הקו עבה ב-1px) */
            onClick={() => {
              tel?.act('gave_up')
              setGaveUp(true)
              setDone('lose')
              setSelected(null)
              setOrder(Array.from({ length: count }, (_, i) => i)) /* חשיפת התמונה הפתורה, כמו במיצוי ההחלפות */
              onResult({ correct: false })
            }}
          >
            ויתור על האתגר 🏳️
          </button>
        )}
      </div>
    </div>
  )
}
