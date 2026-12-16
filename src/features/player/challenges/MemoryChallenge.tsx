import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { sounds } from '../gameFeel/engine'
import type { Puzzle } from '../useGameEngine'
import { fitRectangularMemoryPairs, scaleMemory } from '../../../shared/lib/difficultyScaling'
import { memoryGrid } from './memoryGrid'
import { FailPips } from './failUi'
import { triggerErrorFlash } from './errorFlash'
import type { PuzzleTelemetry } from '../../../shared/lib/answerTelemetry'
import { MathText } from '../../../shared/ui/MathText'

interface Props {
  puzzle: Puzzle
  onResult: (r: { correct: boolean; score?: number }) => void
  /* טלמטריית תשובות (1B) — hook נפרד לצד onResult; אופציונלי ולעולם לא משפיע על הלוגיקה */
  tel?: PuzzleTelemetry
}

interface Card {
  id: number
  pairId: number
  text: string
}

function buildDeck(pairs: { a: string; b: string }[]): Card[] {
  const cards: Card[] = []
  pairs.forEach((p, i) => {
    cards.push({ id: i * 2, pairId: i, text: p.a })
    cards.push({ id: i * 2 + 1, pairId: i, text: p.b })
  })
  /* ערבוב */
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[cards[i], cards[j]] = [cards[j], cards[i]]
  }
  return cards
}

/* ── מידות קבועות מראש ─────────────────────────────────────────────────
   הקלף לעולם לא נמדד לפי תוכנו: הרשת קובעת מידות פעם אחת (לפי מספר
   הקלפים והשטח הפנוי), והטקסט מתאים את עצמו לקלף — פונט אחיד לכל הלוח,
   שנבחר לפי הטקסט הארוך ביותר. כך ההיפוך לא משנה שום מידה והלוח לא קופץ. */
const GAP = 6
const BOARD_MAX_W = 576 /* ‎36rem — מחוץ לבמה לא נותנים ללוח להשתולל על מסך רחב. על הבמה: --memory-board-w (כמעט כל חלון התמונה) */
const CARD_MAX_H = 420 /* הקלפים ממלאים את הגובה הפנוי */
const MAX_FONT = 34 /* בקלף גדול הטקסט גדל איתו */
const RESERVE_BELOW = 124 /* כפתור הוויתור + ריפוד הפאנל והבמה מתחת ללוח */
const BASE_FONT = 15
const MIN_FONT = 10 /* מתחת לזה לא יורדים — עדיף חיתוך עם … מקלף שגדל */

/* פלטת צבעים מובחנים לזוגות שנחשפים בסוף משחק זיכרון שלא הושלם (ללא ירוק — ששמור לזוגות שהותאמו) */
const REVEAL_PAIR_COLORS = [
  'var(--subject-other)',
  'var(--subject-music)',
  'var(--subject-art)',
  'var(--subject-hebrew)',
  'var(--subject-history)',
  'var(--subject-computers)',
  'var(--subject-english)',
  'var(--subject-geography)',
  'var(--subject-bible)',
  'var(--subject-literature)',
  'var(--subject-pe)',
  'var(--subject-math)',
] as const

/* הפונט הגדול ביותר שבו **כל** הטקסטים נכנסים לקלף (מדידת canvas, גלישת
   מילים חמדנית). לא נמצא גם במינימום → מחזירים את המינימום, וה-line-clamp
   שעל הקלף חותך עם אליפסיס במקום להרחיב. */
function fitFontSize(texts: string[], innerW: number, innerH: number, family: string, maxFont = BASE_FONT): number {
  const ctx = document.createElement('canvas').getContext('2d')
  if (!ctx || innerW <= 0 || innerH <= 0) return MIN_FONT
  for (let f = maxFont; f >= MIN_FONT; f -= 0.5) {
    ctx.font = `600 ${f}px ${family}`
    const lineH = f * 1.25
    const space = ctx.measureText(' ').width
    const fits = texts.every((t) => {
      let lines = 1
      let cur = 0
      for (const w of t.split(/\s+/).filter(Boolean)) {
        const ww = ctx.measureText(w).width
        /* מילה בודדת לא אמורה להיחתך לרוחב הקלף — מקטינים פונט עד שכל מילה נכנסת שלמה */
        if (ww > innerW) return false
        if (cur > 0 && cur + space + ww > innerW) { lines++; cur = ww }
        else cur += (cur ? space : 0) + ww
      }
      return lines * lineH <= innerH
    })
    if (fits) return f
  }
  return MIN_FONT
}

/* משחק זיכרון — התאמת זוגות (מושג↔הגדרה). תקציב טעויות מוגבל = אתגר אמיתי */
export default function MemoryChallenge({ puzzle, onResult, tel }: Props) {
  const deck = useMemo(() => buildDeck(fitRectangularMemoryPairs(puzzle.pairs ?? [])), [puzzle.pairs])
  /* תקציב הפסילות נקבע לפי רמת הקושי של אתגר הזיכרון (per_puzzle_level.memory) */
  const mistakeBudget = scaleMemory(puzzle.difficulty ?? 5).maxMistakes

  const [flipped, setFlipped] = useState<number[]>([]) /* אינדקסים בחפיסה */
  const [matched, setMatched] = useState<Set<number>>(new Set())
  const [mistakes, setMistakes] = useState(0)
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false)
  const [revealAll, setRevealAll] = useState(false) /* כישלון → חשיפת כל הזוגות ללמידה */

  function flip(idx: number) {
    if (over || busy) return
    if (matched.has(idx) || flipped.includes(idx)) return
    tel?.act('flip', { card: deck[idx].id, pair: deck[idx].pairId })
    const next = [...flipped, idx]
    setFlipped(next)
    if (next.length < 2) return

    const [aIdx, bIdx] = next
    tel?.act('pair', { a: deck[aIdx].id, b: deck[bIdx].id, match: deck[aIdx].pairId === deck[bIdx].pairId })
    if (deck[aIdx].pairId === deck[bIdx].pairId) {
      /* התאמה */
      const m = new Set(matched).add(aIdx).add(bIdx)
      setMatched(m)
      setFlipped([])
      if (m.size === deck.length) {
        setOver(true)
        setTimeout(() => onResult({ correct: true, score: 1 }), 600) /* win יושמע בסיום */
      } else {
        sounds.step() /* זוג שהותאם (צעד-ביניים) */
      }
    } else {
      /* טעות — הופכים בחזרה אחרי השהיה */
      const newMistakes = mistakes + 1
      setMistakes(newMistakes)
      triggerErrorFlash()
      setBusy(true)
      setTimeout(() => {
        setFlipped([])
        setBusy(false)
        /* מיצוי תקציב הפסילות = כישלון → חושפים את כל הזוגות ללמידה לפני המעבר */
        if (newMistakes >= mistakeBudget) {
          setOver(true)
          setRevealAll(true)
          setTimeout(() => onResult({ correct: false }), 1800)
        }
      }, 850)
    }
  }

  /* ── מדידת השטח הפנוי ללוח (רוחב העטיפה + הגובה שנותר עד תחתית המסך) ──
     נמדד בטעינה, אחרי אנימציית הכניסה, ובכל שינוי גודל — לעולם לא בהיפוך. */
  const wrapRef = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState<{ w: number; h: number } | null>(null)
  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const measure = () => {
      const w = el.clientWidth
      /* על הבמה גובה הלוח נקבע ב-CSS (--memory-board-h: כמעט כל חלון התמונה); אחרת: הגובה שנותר עד תחתית המסך */
      const fixed = getComputedStyle(el).getPropertyValue('--memory-board-h').trim()
      const h = fixed ? Math.max(120, el.clientHeight) : Math.max(150, window.innerHeight - el.getBoundingClientRect().top - RESERVE_BELOW)
      setBox((p) => (p && Math.abs(p.w - w) < 2 && Math.abs(p.h - h) < 2 ? p : { w, h }))
    }
    measure()
    const t = setTimeout(measure, 500) /* אחרי שאנימציית הכניסה (scale) מתייצבת */
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    window.addEventListener('resize', measure)
    return () => { clearTimeout(t); ro.disconnect(); window.removeEventListener('resize', measure) }
  }, [])

  /* ── הרשת: ריבוע, או המלבן הקרוב ביותר לריבוע (memoryGrid). המידות קבועות:
     הן לא תלויות בתוכן ולא משתנות בהיפוך. ── */
  const layout = useMemo(() => {
    const w = box?.w ?? 480 /* רוחב העטיפה, שכבר מוגבל ב-CSS */
    const h = box?.h ?? 320
    const { cols, rows } = memoryGrid(deck.length, w, h)
    const cardW = Math.floor((w - GAP * (cols - 1)) / cols)
    /* תקרת פרופורציה לקלף: לעולם לא גבוה וצר מדי (מקסימום 1.15 מהרוחב), כדי שהטקסט יהיה קריא ורחב */
    const cardH = Math.min(Math.floor((h - GAP * (rows - 1)) / rows), Math.round(cardW * 1.15), CARD_MAX_H)
    return { cols, cardW, cardH, boardW: w }
  }, [deck.length, box])

  /* פונט אחיד לכל הלוח — נקבע פעם אחת לפי הטקסט הארוך ביותר במידות הקלף */
  const font = useMemo(() => {
    const family = wrapRef.current ? getComputedStyle(wrapRef.current).fontFamily : 'Rubik, sans-serif'
    const size = fitFontSize(deck.map((c) => c.text), layout.cardW - 20, layout.cardH - 12, family, Math.max(BASE_FONT, Math.min(MAX_FONT, Math.round(layout.cardH * 0.22))))
    return { size, clampLines: Math.max(1, Math.floor((layout.cardH - 12) / (size * 1.25))) }
  }, [deck, layout])

  /* בחשיפת הזוגות שלא הותאמו: כל זוג מקבל צבע ומספר משלו, כך שהתלמיד רואה מיד מי שייך למי */
  const unmatchedPairIndex = useMemo(() => {
    const map = new Map<number, number>()
    if (!revealAll) return map
    const matchedPairs = new Set<number>()
    matched.forEach((idx) => {
      if (deck[idx]) matchedPairs.add(deck[idx].pairId)
    })
    let next = 0
    for (const card of deck) {
      if (!matchedPairs.has(card.pairId) && !map.has(card.pairId)) {
        map.set(card.pairId, next++)
      }
    }
    return map
  }, [revealAll, matched, deck])

  return (
    <div className="mt-4" data-board-root>
      <style>{`
        /* הקלפים מתהפכים בתלת-ממד, וזוג שנמצא קופץ */
        .mem-card { perspective: 700px; }
        .mem-inner { position: relative; width: 100%; height: 100%; transform-style: preserve-3d; transition: transform .38s cubic-bezier(.3,.8,.4,1); }
        .mem-inner.up { transform: rotateY(180deg); }
        /* קו דיו 2px במקום 1px, והריפוד קטן ב-1px: השטח הפנימי של הקלף (שלפיו נבחר הפונט) לא השתנה */
        .mem-side { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; text-align: center; padding: 4px 8px; border-radius: 0.6rem; overflow: hidden; backface-visibility: hidden; -webkit-backface-visibility: hidden; border: 2px solid var(--color-ink); }
        /* קלף סגור = לחיץ: המתכון של כפתור. קלף פתוח כבר לא לחיץ: משטח לבן. זוג שנמצא: correct עם ✓ */
        .mem-side.back { background: var(--color-action); box-shadow: var(--shadow-button); }
        .mem-card:active .mem-side.back { background: var(--color-action-pressed); }
        .mem-side.front { transform: rotateY(180deg); background: var(--color-surface); color: var(--color-ink); }
        .mem-side.front.is-correct { background: var(--color-correct); color: var(--color-surface); }
        .mem-card:focus-visible { outline: 3px solid var(--color-machine-deep); outline-offset: 2px; border-radius: 0.6rem; }
        @keyframes mem-match { 0%,100% { transform: translateY(0) } 45% { transform: translateY(-9px) scale(1.04) } }
        .mem-matched { animation: mem-match .45s cubic-bezier(.3,1.4,.5,1); }
        @media (prefers-reduced-motion: reduce) { .mem-inner { transition: none; } .mem-matched { animation: none; } }
      `}</style>
      <p data-challenge-q className="text-sm mb-2" style={{ opacity: 0.75 }}>{puzzle.question}</p>

      {/* מד פסילות שנותרו */}
      <FailPips remaining={mistakeBudget - mistakes} total={mistakeBudget} label="פסילות" />

      {/* חריץ קבוע להודעת הכישלון — כך הופעתה לא מזיזה את הלוח */}
      <p className="text-sm text-center" style={{ color: 'var(--color-wrong)', minHeight: 20, margin: '0 0 6px', visibility: revealAll ? 'visible' : 'hidden' }}>
        {mistakes >= mistakeBudget ? 'נגמרו הפסילות — אלו הזוגות הנכונים' : 'אלו הזוגות הנכונים'}
      </p>

      {/* רוחב מפורש: הפאנל על הבמה מתכווץ לתוכן, ולפני שהלוח מצויר התוכן הוא רק הכותרת — הלוח נמדד צר מדי ונשאר צר */}
      <div ref={wrapRef} data-board="memory" style={{ width: `var(--memory-board-w, min(${BOARD_MAX_W}px, 52vw))`, height: 'var(--memory-board-h, auto)', maxWidth: '100%', marginInline: 'auto' }}>
        {box && (
          <div
            className="mx-auto"
            style={{ display: 'grid', gridTemplateColumns: `repeat(${layout.cols}, 1fr)`, gridAutoRows: `${layout.cardH}px`, gap: GAP, width: layout.boardW }}
          >
            {deck.map((card, idx) => {
              const isUp = revealAll || matched.has(idx) || flipped.includes(idx)
              const isMatched = matched.has(idx)
              const revealIdx = !isMatched && revealAll ? unmatchedPairIndex.get(card.pairId) : undefined
              const revealColor = revealIdx !== undefined ? REVEAL_PAIR_COLORS[revealIdx % REVEAL_PAIR_COLORS.length] : undefined
              return (
                <button
                  key={card.id}
                  onClick={() => flip(idx)}
                  className={`mem-card ${isMatched ? 'mem-matched' : ''}`}
                  data-mem-state={isMatched ? 'matched' : isUp ? 'up' : 'down'}
                  data-reveal-pair={revealIdx !== undefined ? revealIdx + 1 : undefined}
                  style={{
                    /* מידות קבועות — שני צידי הקלף זהים, התוכן לעולם לא מרחיב */
                    height: '100%',
                    minWidth: 0,
                    padding: 0,
                    background: 'none',
                    border: 'none',
                    cursor: isUp || over ? 'default' : 'pointer',
                    fontSize: font.size,
                    lineHeight: 1.25,
                    color: 'var(--color-ink)',
                  }}
                >
                  <span className={`mem-inner ${isUp ? 'up' : ''}`} style={{ display: 'block' }}>
                    <span className="mem-side back">
                      <span style={{ fontSize: Math.min(22, layout.cardH - 12) }}>❔</span>
                    </span>
                    <span
                      className={`mem-side front ${isMatched ? 'is-correct' : ''}`}
                      style={revealColor ? {
                        background: `color-mix(in srgb, ${revealColor} 28%, var(--color-surface))`,
                        border: `4px solid ${revealColor}`,
                        padding: '2px 6px',
                      } : undefined}
                    >
                      {/* זוג שנמצא: הסימן ✓ בפינה, לא צבע לבד (מחוץ לזרימת הטקסט, כדי שהפונט שנבחר לא ישתנה) */}
                      {isMatched && <span aria-hidden style={{ position: 'absolute', top: 2, insetInlineEnd: 5, fontSize: 12, lineHeight: 1, fontWeight: 700 }}>✓</span>}
                      {/* זוג שנחשף אחרי כישלון/ויתור: מספר זוג תואם בצבע המסגרת (גישה ברורה גם לעיוורי צבעים) */}
                      {revealColor && revealIdx !== undefined && (
                        <span
                          aria-hidden
                          style={{
                            position: 'absolute',
                            top: 3,
                            insetInlineEnd: 4,
                            minWidth: 18,
                            height: 18,
                            padding: '0 4px',
                            borderRadius: 999,
                            background: 'var(--color-surface)',
                            border: `2px solid ${revealColor}`,
                            color: 'var(--color-ink)',
                            fontSize: 11,
                            lineHeight: '14px',
                            fontWeight: 800,
                            textAlign: 'center',
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          {revealIdx + 1}
                        </span>
                      )}
                      {/* line-clamp = רשת ביטחון: טקסט שגם בפונט המינימלי לא נכנס נחתך עם … */}
                      <span style={{ display: '-webkit-box', WebkitLineClamp: font.clampLines, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' }}>
                        {isUp ? <MathText text={card.text} /> : ''}
                      </span>
                    </span>
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </div>

      {!over && (
        <div className="flex justify-center mt-4">
          <button
            className="holo-button holo-button--sm text-sm"
            style={{ padding: 'calc(0.25rem - 1px) 0.75rem' }} /* אותו גובה כמו לפני ההמרה (הקו עבה ב-1px) */
            onClick={() => {
              tel?.act('gave_up')
              setOver(true)
              setRevealAll(true) /* חשיפת הזוגות, כמו במיצוי הפסילות */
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
