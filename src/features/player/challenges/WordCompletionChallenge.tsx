import { completionTiles, normalizedWord as norm } from '../../../shared/lib/wordTargets'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Puzzle } from '../useGameEngine'
import { sounds } from '../gameFeel/engine'
import { scaleWordCompletion } from '../../../shared/lib/difficultyScaling'
import { FailPips } from './failUi'
import { triggerErrorFlash } from './errorFlash'
import type { PuzzleTelemetry } from '../../../shared/lib/answerTelemetry'
import { MathText } from '../../../shared/ui/MathText'
import { isLtrText, splitBidiSpans } from '../../../shared/lib/bidi'
import { fieldStyle } from '../../../styles/ui'

interface Props {
  puzzle: Puzzle
  onResult: (r: { correct: boolean; score?: number }) => void
  /* טלמטריית תשובות (1B) — hook נפרד לצד onResult; אופציונלי ולעולם לא משפיע על הלוגיקה */
  tel?: PuzzleTelemetry
}

const DRAG_THRESHOLD_PX = 8
const DROP_HIT_PAD_PX = 12

/* השלמת מילים — משפט עם חלל אחד או יותר (___).
   **מצב בנק מילים**: גרירת מילה לחלל ריק או לחיצה עליה (למילוי החלל הפעיל) = ניסיון השלמה
   מיידי — נכונה מתמלאת וננעלת; שגויה מנקבת את מד הניסיונות.
   אין כפתור בדיקה. **מצב הקלדה** (רמות גבוהות, ללא בנק): נשאר עם שדות + בדיקה.
   מספר החללים, גודל הבנק ומספר הניסיונות נקבעים לפי הרמה (scaleWordCompletion). */
export default function WordCompletionChallenge({ puzzle, onResult, tel }: Props) {
  const sentence = puzzle.sentence ?? puzzle.question
  const isLtrSentence = isLtrText(sentence)
  /* רשימת התשובות לפי סדר החללים — answers (רב-חללי) או answer בודד (תאימות לאחור) */
  const answers = puzzle.answers && puzzle.answers.length > 0
    ? puzzle.answers
    : puzzle.answer ? [puzzle.answer] : ['']
  const parts = sentence.split('___')
  /* תרגיל עם חללים ("3 + ___ = 7") נשאר קטע אחד משמאל לימין, כולל החללים שבתוכו. first = מספר החלל הראשון בקטע */
  const spans: { ltr: boolean; segs: string[]; first: number }[] = []
  for (const sp of splitBidiSpans(sentence)) {
    const prev = spans[spans.length - 1]
    spans.push({ ltr: sp.kind === 'ltr', segs: sp.text.split('___'), first: prev ? prev.first + prev.segs.length - 1 : 0 })
  }
  const isLtrBlank = isLtrSentence || spans.some((sp) => sp.ltr && sp.segs.length > 1)
  const blankCount = Math.max(1, parts.length - 1)
  const bank = completionTiles(puzzle.wordBank, answers)
  const bankMode = !!bank && bank.length > 0

  const maxAttempts = scaleWordCompletion(puzzle.difficulty ?? 5).maxAttempts
  const [values, setValues] = useState<string[]>(() => Array(blankCount).fill(''))
  const [usedBankIdx, setUsedBankIdx] = useState<Set<number>>(new Set()) /* מילים שנצרכו (מולאו נכון) */
  const [locked, setLocked] = useState(false)
  const [failed, setFailed] = useState(false) /* מיצוי ניסיונות → חשיפת התשובות ללמידה */
  const [wrong, setWrong] = useState(0)
  const [shake, setShake] = useState(0)
  const [drag, setDrag] = useState<{ word: string; bankIdx: number; dx: number; dy: number; overBlank: number | null } | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ word: string; bankIdx: number; startX: number; startY: number; moved: boolean } | null>(null)
  const justDraggedRef = useRef(false)
  const valuesRef = useRef(values)
  valuesRef.current = values

  const remaining = maxAttempts - wrong
  const activeIdx = values.findIndex((v) => !v.trim())

  function setBlank(idx: number, value: string) {
    setValues((prev) => prev.map((v, i) => (i === idx ? value : v)))
  }

  function fail() {
    setLocked(true)
    setFailed(true)
    /* חשיפת התשובות הנכונות בחללים — התלמיד לומד גם בכישלון */
    setValues(answers.map((a) => a))
    setTimeout(() => onResult({ correct: false, score: 0 }), 1600)
  }

  /* מצב בנק: לחיצה (בחלל הפעיל) או גרירה ישירה אל חלל ריק = ניסיון השלמה מיידי */
  const attemptFromBank = useCallback((word: string, bankIdx: number, targetIdx?: number) => {
    if (locked || usedBankIdx.has(bankIdx)) return
    const idx = targetIdx ?? activeIdx
    if (idx < 0 || idx >= blankCount || values[idx]?.trim()) return
    tel?.act('attempt', { value: word, blank: idx, correct: norm(word) === norm(answers[idx] ?? '') })
    if (norm(word) === norm(answers[idx] ?? '')) {
      /* נכון — החלל מתמלא וננעל, עוברים לחלל הבא */
      setBlank(idx, word)
      setUsedBankIdx((prev) => new Set(prev).add(bankIdx))
      const done = values.filter((v) => v.trim()).length + 1 === blankCount
      if (done) {
        setLocked(true)
        setTimeout(() => onResult({ correct: true, score: 1 }), 450)
      } else {
        sounds.step() /* צעד-ביניים — חלל הושלם, ממשיכים לבא */
      }
    } else {
      /* שגוי — ניקוב מד הניסיונות; כישלון רק במיצוי */
      const w = wrong + 1
      setWrong(w)
      setShake((k) => k + 1)
      triggerErrorFlash()
      if (w >= maxAttempts) fail()
    }
  }, [activeIdx, answers, blankCount, locked, maxAttempts, onResult, tel, usedBankIdx, values, wrong]) // eslint-disable-line react-hooks/exhaustive-deps

  const attemptRef = useRef(attemptFromBank)
  attemptRef.current = attemptFromBank

  const blankAtPoint = useCallback((clientX: number, clientY: number): number | null => {
    const els = rootRef.current?.querySelectorAll<HTMLElement>('[data-wc-blank]') ?? []
    let best: { idx: number; dist: number } | null = null
    for (const el of els) {
      const idx = Number(el.dataset.wcBlank)
      if (Number.isNaN(idx) || valuesRef.current[idx]?.trim()) continue
      const r = el.getBoundingClientRect()
      if (
        clientX >= r.left - DROP_HIT_PAD_PX && clientX <= r.right + DROP_HIT_PAD_PX &&
        clientY >= r.top - DROP_HIT_PAD_PX && clientY <= r.bottom + DROP_HIT_PAD_PX
      ) {
        const dist = Math.hypot(clientX - (r.left + r.width / 2), clientY - (r.top + r.height / 2))
        if (!best || dist < best.dist) best = { idx, dist }
      }
    }
    return best?.idx ?? null
  }, [])

  useEffect(() => {
    if (!bankMode || locked) { dragRef.current = null; setDrag(null); return }
    function onMove(e: PointerEvent) {
      const d = dragRef.current
      if (!d) return
      const dx = e.clientX - d.startX
      const dy = e.clientY - d.startY
      if (!d.moved) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return
        d.moved = true
      }
      setDrag({ word: d.word, bankIdx: d.bankIdx, dx, dy, overBlank: blankAtPoint(e.clientX, e.clientY) })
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
      const targetBlank = blankAtPoint(e.clientX, e.clientY)
      if (targetBlank !== null) attemptRef.current(d.word, d.bankIdx, targetBlank)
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
  }, [bankMode, blankAtPoint, locked])

  /* מצב הקלדה (ללא בנק): בדיקה של כל החללים יחד */
  const allFilled = values.every((v) => v.trim())
  function submitTyped() {
    if (locked || !allFilled) return
    const correct = values.every((v, i) => norm(v) === norm(answers[i] ?? ''))
    tel?.act('attempt', { values: [...values], correct })
    if (correct) {
      setLocked(true)
      setTimeout(() => onResult({ correct: true, score: 1 }), 350)
      return
    }
    const w = wrong + 1
    setWrong(w)
    setShake((k) => k + 1)
    triggerErrorFlash()
    if (w >= maxAttempts) { fail(); return }
    setValues(Array(blankCount).fill(''))
  }

  return (
    <div ref={rootRef} className="mt-4">
      <style>{`
        @keyframes wc-shake { 0%,100%{transform:translateX(0);} 25%{transform:translateX(-7px);} 75%{transform:translateX(7px);} }
        .wc-shake { animation: wc-shake 0.4s ease; }
      `}</style>
      <p data-challenge-q className="text-sm mb-1" style={{ opacity: 0.6 }}>{puzzle.question}</p>
      {bankMode && !locked && (
        <p data-solution-hide className="text-xs mb-3" style={{ color: 'var(--color-muted)' }}>
          גררו מילה אל החלל המתאים או לחצו עליה
        </p>
      )}

      {/* מד ניסיונות שנותרו */}
      <FailPips remaining={remaining} total={maxAttempts} label="ניסיונות" />

      {failed && (
        <p className="text-sm text-center mb-2" style={{ color: 'var(--color-wrong)' }}>💥 נגמרו הניסיונות — אלו התשובות הנכונות</p>
      )}
      {wrong > 0 && !locked && (
        <p className="text-sm text-center mb-2" style={{ color: 'var(--color-wrong)' }}>✗ לא נכון — נסו מילה אחרת</p>
      )}

      {/* המשפט עם החללים — החלל הפעיל מודגש; חללים מלאים נעולים (נכונים תמיד) */}
      {/* משטח בתוך משטח: בלי צל, קו דק. הרקע לבן, כדי שמילה ב-correct תהיה קריאה (AA) */}
      <div key={shake} dir={isLtrSentence ? 'ltr' : undefined} className={`holo-panel text-lg leading-loose ${wrong > 0 && !locked ? 'wc-shake' : ''}`} style={{ padding: '1rem', boxShadow: 'none', border: '1px solid var(--color-line-strong)' }}>
        {spans.map((sp, si) => {
          const body = sp.segs.map((seg, k) => {
            const i = sp.first + k
            /* מילה שאושרה כנכונה (מהבנק, אחרי בדיקה מוצלחת, או תשובה שנחשפה): correct עם ✓. מילה שעדיין מוקלדת: בדיו */
            const confirmed = failed || (!!values[i] && (bankMode || locked))
            const isDropTarget = drag?.overBlank === i
            return (
              <span key={i}>
                {seg}
                {k < sp.segs.length - 1 && (
                  <span
                    data-wc-blank={i}
                    style={{
                      display: 'inline-block',
                      minWidth: '5rem',
                      margin: '0 0.3rem',
                      padding: '0 0.5rem',
                      borderRadius: isDropTarget ? '0.4rem' : undefined,
                      outline: isDropTarget ? '2px solid var(--color-ink)' : undefined,
                      borderBottom: `2px solid ${confirmed ? 'var(--color-correct)' : (i === activeIdx || isDropTarget) ? 'var(--color-ink)' : 'var(--color-line-strong)'}`,
                      color: confirmed ? 'var(--color-correct)' : 'var(--color-ink)',
                      fontWeight: 700,
                      textAlign: 'center',
                      background: isDropTarget
                        ? 'var(--color-action)'
                        : i === activeIdx && !locked
                          ? 'var(--color-ink-wash)'
                          : 'transparent',
                    }}
                  >
                    {confirmed ? '✓ ' : ''}{values[i] ? <MathText text={values[i]} /> : ' '}
                  </span>
                )}
              </span>
            )
          })
          return sp.ltr ? <bdi key={si} dir="ltr">{body}</bdi> : <span key={si}>{body}</span>
        })}
      </div>

      {/* בנק מילים (לחיצה = ניסיון), או הקלדה חופשית לכל חלל */}
      {bankMode ? (
        <div className="flex flex-wrap gap-2 justify-center mt-4" style={{ touchAction: locked ? 'auto' : 'none' }}>
          {bank!.map((w, i) => {
            const used = usedBankIdx.has(i)
            const isDragged = drag?.bankIdx === i
            return (
              <button
                key={i}
                className={used ? 'holo-button is-correct' : 'holo-button'}
                style={{
                  padding: '0.5rem 1rem',
                  cursor: locked || used ? 'default' : isDragged ? 'grabbing' : 'grab',
                  userSelect: 'none',
                  position: isDragged ? 'relative' : undefined,
                  zIndex: isDragged ? 20 : undefined,
                  pointerEvents: isDragged ? 'none' : undefined,
                  transform: isDragged ? `translate(${drag.dx}px, ${drag.dy}px) scale(1.04)` : undefined,
                  transition: isDragged ? 'none' : undefined,
                  boxShadow: isDragged ? 'var(--shadow-student)' : undefined,
                }}
                disabled={locked || used}
                onPointerDown={(e) => {
                  if (locked || used || e.button !== 0) return
                  dragRef.current = { word: w, bankIdx: i, startX: e.clientX, startY: e.clientY, moved: false }
                }}
                onClick={() => {
                  if (justDraggedRef.current) { justDraggedRef.current = false; return }
                  attemptFromBank(w, i)
                }}
              >
                {used ? '✓ ' : ''}<MathText text={w} />
              </button>
            )
          })}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-2 mt-4 justify-center">
            {values.map((v, i) => (
              <input
                key={i}
                dir={isLtrBlank ? 'ltr' : undefined}
                value={v}
                onChange={(e) => setBlank(i, e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && submitTyped()}
                disabled={locked}
                placeholder={blankCount > 1 ? `חלל ${i + 1}` : 'המילה החסרה…'}
                className="rounded-lg p-2 text-center"
                style={{ ...fieldStyle, minWidth: '9rem' }}
              />
            ))}
          </div>
          <div className="flex justify-center mt-4">
            <button
              className="holo-button"
              style={{ padding: '0.5rem 1.6rem' }}
              disabled={locked || !allFilled}
              onClick={submitTyped}
            >
              בדיקה
            </button>
          </div>
        </>
      )}
    </div>
  )
}
