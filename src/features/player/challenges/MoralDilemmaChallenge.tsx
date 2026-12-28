import { useState } from 'react'
import type { Puzzle } from '../useGameEngine'
import type { PuzzleTelemetry } from '../../../shared/lib/answerTelemetry'
import { MathText } from '../../../shared/ui/MathText'

interface Props {
  puzzle: Puzzle
  /* נקרא פעם אחת ברגע הבחירה — מזכה ברסיסי הקריסטל (אין כישלון, score מלא) */
  onResolve: () => void
  /* מעבר לסצנה הבאה אחרי קריאת ההשלכה */
  onContinue: () => void
  /* טלמטריה (1B): הבחירה נכתבת רק ל-moral_choices, בלי student_id */
  tel?: PuzzleTelemetry
}

/* ── שאלת מוסר (moralDilemma) ── דילמה ערכית ללא תשובה נכונה.
   שתי פאזות: בחירה → השלכה. כל בחירה מתקבלת ומזכה בקריסטלים. הדילמה וההשלכה מוצגות על
   משטח machine-tint עם כותרת ב-machine-deep, וכך נבדלות מחידת ידע. האפשרויות הן כפתורים רגילים. */
export default function MoralDilemmaChallenge({ puzzle, onResolve, onContinue, tel }: Props) {
  const situation = puzzle.situation ?? puzzle.question
  const choices = puzzle.moralChoices ?? []
  const [chosen, setChosen] = useState<number | null>(null)

  function choose(i: number) {
    if (chosen !== null) return
    tel?.act('moral_choice', { index: i })
    setChosen(i)
    onResolve() /* רסיסי הקריסטל מוענקים מיד — כל בחירה מתקבלת */
  }


  return (
    <div className="mt-2 text-start">
      <style>{`
        @keyframes md-in { from{opacity:0;transform:translateY(8px);} to{opacity:1;transform:translateY(0);} }
        .md-in { animation: md-in 0.4s ease; }
      `}</style>

      {/* כותרת הדילמה */}
      <div
        className="rounded-xl p-4 mb-4"
        style={{ background: 'var(--color-machine-tint)', border: '1px solid var(--color-line-strong)' }}
      >
        <div className="text-xs font-bold mb-2" style={{ color: 'var(--color-machine-deep)', letterSpacing: '0.05em' }}>⚖️ דילמה — אין תשובה נכונה</div>
        <p className="leading-relaxed" style={{ color: 'var(--color-ink)' }}><MathText text={situation} /></p>
      </div>

      {chosen === null ? (
        /* פאזת הבחירה */
        <div className="flex flex-col gap-3">
          {choices.map((c, i) => (
            <button
              key={i}
              onClick={() => choose(i)}
              className="holo-button text-start"
              style={{ padding: '0.85rem 1.1rem' }}
            >
              <MathText text={c.text} />
            </button>
          ))}
        </div>
      ) : (
        /* פאזת ההשלכה — מתארת את תוצאת הבחירה שנבחרה */
        <div className="md-in">
          <div
            className="rounded-xl p-4"
            style={{ background: 'var(--color-machine-tint)', border: '1px solid var(--color-line-strong)' }}
          >
            <div className="text-sm mb-2" style={{ color: 'var(--color-muted)' }}>בחרתם: <b style={{ color: 'var(--color-ink)' }}><MathText text={choices[chosen]?.text ?? ''} /></b></div>
            <div className="font-bold mb-1" style={{ color: 'var(--color-machine-deep)' }}>מה שקרה בעקבות הבחירה:</div>
            <p className="leading-relaxed" style={{ color: 'var(--color-ink)' }}><MathText text={choices[chosen]?.consequence ?? ''} /></p>
          </div>
          <div className="text-center mt-4">
            <button className="holo-button text-lg" style={{ padding: '0.7rem 2.5rem' }} onClick={onContinue}>
              המשך ←
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
