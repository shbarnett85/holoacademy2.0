import { pendingOption, type PendingChoice } from './pendingChoice'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { Placement } from '../player/stageRouting'
import { puzzleTypeLabel } from '../../shared/lib/labels'
import type { Puzzle } from './useGameEngine'
import TileSwapChallenge from './challenges/TileSwapChallenge'
import WordSearchChallenge from './challenges/WordSearchChallenge'
import MemoryChallenge from './challenges/MemoryChallenge'
import MatchPairsChallenge from './challenges/MatchPairsChallenge'
import WordCompletionChallenge from './challenges/WordCompletionChallenge'
import SequenceOrderChallenge from './challenges/SequenceOrderChallenge'
import HangmanChallenge from './challenges/HangmanChallenge'
import FinalQuizChallenge from './challenges/FinalQuizChallenge'
import MoralDilemmaChallenge from './challenges/MoralDilemmaChallenge'
import { triggerErrorFlash } from './challenges/errorFlash'
import DigitalEntrance from '../../shared/components/DigitalEntrance'
import { MathText } from '../../shared/ui/MathText'
import { panelCorrect, panelWrong } from '../../styles/ui'
import { challengePoints, hasSecondTry } from '../../shared/lib/gemModel'
import { bigEntrance, feelCorrect, revealEl, setMood } from './gameFeel/engine'
import { HUD_TEXT, RETRY_TEXT, retryHint } from './gameFeel/text'
import {
  createPuzzleTelemetry, buildPresentation, presentChoices, isTrueFalse, trailingMistakes, PUZZLE_READY_DELAY_MS,
  type PuzzleTelemetry, type PresentationRecord,
} from '../../shared/lib/answerTelemetry'

interface Props {
  puzzle: Puzzle
  /* תמונת הסצנה — לפאזל ההזזה */
  imageUrl?: string
  /* correct/score: לפי הניסיון הראשון בלבד (אנליטיקה וכיול). gemPoints: הנקודות של שכבת המשחק */
  onSolve: (correct: boolean, score?: number, gemPoints?: number) => void
  /* כמה גבישים שווה נקודה אחת בשיעור הזה (5 ÷ מספר האתגרים) — לגודל הגביש המעופף */
  gemsPerPoint?: number
  /* האתגר האחרון בשיעור: מסגרת בצבע אחר וכניסה מודגשת */
  isFinalChallenge?: boolean
  /* מבחן סיכום: הנקודות שכבר נצברו, כדי שהגביש יתמלא שאלה-שאלה */
  pendingChoice?: PendingChoice
  onFirstMiss?: (optionId: string) => void
  onLivePoints?: (points: number) => void
  onClose: () => void
  /* "המשך ←" אחרי ההסבר — הדרך היחידה להתקדם */
  onContinue: () => void
  /* אם האתגר מסתיים באיסוף מפתח — מחליפים את "המשך" בכפתור איסוף ישיר (פישוט התהליך) */
  onCollect?: () => void
  collectLabel?: string
  /* 'panel' = תשובת טקסט/בחירה, בתוך הפאנל הצדדי (המשך דברי הדוקטור).
     'stage'  = אתגר מניפולציה, במרכז הבמה. ראו stageRouting.ts */
  placement?: Placement
  /* ── טלמטריית תשובות (שלב 1B) — hook נפרד לצד onSolve; לא משפיע על מהלך המשחק ── */
  sceneId?: string
  /* הצגה מס' N של האתגר בסצנה (פתיחה/סגירה חוזרת = הצגה חדשה) */
  presentationSeq?: number
  /* נקרא פעם אחת בסיום ההצגה (תשובה / סגירה) עם השורות שיש לשמור */
  onTelemetry?: (rec: PresentationRecord) => void
  /* "תצוגה חיה": רושם בדיקה חיה של הטעויות ברצף באתגר הפתוח (null בסגירה). לא משפיע על מהלך המשחק */
  onLiveProbe?: (probe: (() => number) | null) => void
}

interface Result {
  correct: boolean
  score: number
  /* נקודות הגבישים של האתגר */
  points: number
  /* בחירה מרובה: הצליח/ה בניסיון השני */
  secondTry?: boolean
}

/* המילה שליד הסימן על תשובה שסומנה (נכון / לא נכון): תג קטן ונפרד, כדי שלא ייקרא כחלק מנוסח התשובה */
const CHOICE_WORD: CSSProperties = {
  display: 'inline-block', marginInlineStart: '.6em', padding: '0 .55em', borderRadius: 999, verticalAlign: 'middle',
  background: 'var(--color-surface)', color: 'var(--color-ink)', border: '2px solid var(--color-ink)',
  fontSize: '.78em', fontWeight: 800, lineHeight: 1.5, whiteSpace: 'nowrap',
}
/* כותרת המשוב: correct / wrong מוכהים מעט בדיו, כדי לעבור 4.5:1 גם על רקע המשוב העדין */
const RESULT_HEAD = { good: 'var(--color-correct-text)', bad: 'var(--color-wrong-text)' } as const

/* אתגרים שהפתרון שלהם מוצג בתוך האתגר עצמו: האתגר נשאר על המסך עד הלחיצה על "המשך" (כלל 11 של תחושת משחק) */
const SOLUTION_IN_CHALLENGE = new Set(['tileSwap', 'slidingPuzzle', 'wordSearch', 'memory', 'matchPairs', 'wordCompletion', 'sequenceOrder', 'hangman'])

/* רוחב המודאל לפי סוג האתגר — חלקם דורשים שטח רחב יותר */
function maxWidthFor(type?: string): string {
  switch (type) {
    case 'tileSwap':
    case 'slidingPuzzle':
    case 'wordSearch':
    case 'memory':
    case 'matchPairs':
    case 'sequenceOrder':
    case 'hangman':
    case 'finalQuiz':
    case 'moralDilemma':
      return '34rem'
    default:
      return '28rem'
  }
}

/* מודאל אתגר הולוגרפי — אתגר אינטראקטיבי → פאנל תוצאה/הסבר → המשך */
export default function PuzzleModal({ puzzle, pendingChoice, onFirstMiss, imageUrl, onSolve, onClose, onContinue, onCollect, collectLabel, placement = 'panel', sceneId = '', presentationSeq = 1, onTelemetry, onLiveProbe, gemsPerPoint = 1, isFinalChallenge = false, onLivePoints }: Props) {
  const [result, setResult] = useState<Result | null>(null)
  /* בחירה מרובה: האפשרות השגויה שנבחרה בניסיון הראשון — מסומנת וננעלת */
  const [restoredMiss] = useState(() => pendingOption(pendingChoice, sceneId, puzzle))
  const [wrongChoiceId, setWrongChoiceId] = useState(restoredMiss)
  const [pickedId, setPickedId] = useState<string | null>(null)
  /* טלמטריה להצגה הזו — נוצרת פעם אחת לכל mount (= הצגה) */
  const telRef = useRef<PuzzleTelemetry | null>(null)
  if (telRef.current === null) telRef.current = createPuzzleTelemetry()
  const tel = telRef.current
  const finalizedRef = useRef(false)
  useEffect(() => {
    const t = window.setTimeout(() => tel.markReady(), PUZZLE_READY_DELAY_MS)
    return () => window.clearTimeout(t)
  }, [tel])

  /* ערבוב בזמן ההצגה — בחירה מרובה בלבד (נכון/לא-נכון נשאר בסדר קבוע). נבנה פעם אחת להצגה;
     האובייקטים נשארים אותם אובייקטים (id/isCorrect), ולכן בדיקת הנכונות נשארת זהה. */
  const presented = useMemo(() => {
    const t = puzzle.type
    const isChoiceType = !t || t === 'multipleChoice' || t === 'trueFalse'
    if (!isChoiceType || !puzzle.choices || puzzle.choices.length === 0) return null
    return presentChoices(puzzle.choices, { fixed: isTrueFalse(t, puzzle.choices) })
  }, [puzzle])
  /* רישום הסדר שהוצג — ב-effect ולא בתוך ה-memo: React (StrictMode) מריץ memo פעמיים בערבוב אקראי,
     ותופעת-לוואי בתוכו תרשום סדר שונה מזה שנבחר להצגה. */
  useEffect(() => {
    if (presented) tel.setDisplay(presented.displayedOrder, presented.correctPosition)
  }, [presented, tel])

  /* סגירת ההצגה → שורות answers. עטוף ב-try: כשל טלמטריה לעולם לא משפיע על האתגר. */
  useEffect(() => {
    if (!onLiveProbe) return
    onLiveProbe(() => { try { return trailingMistakes(tel.state.events) } catch { return 0 } })
    return () => onLiveProbe(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function finalize(res: { correct: boolean; score?: number } | null) {
    if (finalizedRef.current) return
    finalizedRef.current = true
    try {
      if (!onTelemetry) return
      const rec = buildPresentation(tel, {
        sceneId, restoredMiss, puzzleType: puzzle.type ?? 'multipleChoice', seq: presentationSeq, result: res, level: puzzle.difficulty,
        puzzle: { choices: puzzle.choices, items: puzzle.items, correctOrder: puzzle.correctOrder, questions: puzzle.questions, moralChoices: puzzle.moralChoices },
      })
      onTelemetry(rec)
    } catch { /* ignore */ }
  }
  function handleClose() {
    tel.act('closed')
    finalize(null)
    onClose()
  }
  /* הגנה מלחיצה כפולה — ה-state אסינכרוני, ה-ref מיידי */
  const lockedRef = useRef(false)
  const panelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const panel = panelRef.current
    if (!panel || (panel.contains(document.activeElement) && document.activeElement !== panel)) return
    panel.focus({ preventScroll: true })
  }, [wrongChoiceId])

  /* האתגר האחרון נכנס בכניסה מודגשת (לא חוסם: הטלמטריה מודדת מהרגע שהאתגר מוכן, כמו היום) */
  useEffect(() => {
    if (isFinalChallenge) bigEntrance(panelRef.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* סיום האתגר. r.correct/r.score: הניסיון הראשון. points: שכבת המשחק. שום אנימציה לא חוסמת: המעוף יוצא לדרך, והכפתור "המשך" זמין מיד */
  function finish(r: { correct: boolean; score?: number }, points: number, from?: Element | null, secondTry = false) {
    if (lockedRef.current) return
    lockedRef.current = true
    const score = r.score ?? (r.correct ? 1 : 0)
    setResult({ correct: r.correct, score, points, secondTry })
    onSolve(r.correct, score, points)
    finalize({ correct: r.correct, score })
    if (points > 0) feelCorrect({ from: from ?? panelRef.current, gain: points * gemsPerPoint, clean: points >= 1 })
    else setMood('thinking')
  }

  /* כל האתגרים חוץ מבחירה מרובה: מבחן סיכום לפי השאלות שלו; כל אתגר אחר בינארי — הצליח נקודה מלאה, לא הצליח אפס */
  function handleResult(r: { correct: boolean; score?: number; quizAttempts?: number[] }) {
    const points = type === 'finalQuiz'
      ? challengePoints({ type, solved: r.correct, quizAttempts: r.quizAttempts ?? [] })
      : challengePoints({ type, solved: r.correct })
    finish(r, points)
  }

  /* בחירה מרובה ונכון/לא נכון. בחירה מרובה: אחרי טעות אפשר לבחור פעם נוספת אחת; אחרי שתי טעויות התשובה הנכונה מסומנת.
     לכיול ולאנליטיקה נכנס רק הניסיון הראשון. */
  function pickChoice(c: { id: string; isCorrect: boolean }, pos: number, el: Element) {
    if (lockedRef.current || c.id === wrongChoiceId) return
    tel.act('select', { optionId: c.id, position: pos, correct: c.isCorrect })
    setPickedId(c.id)
    const secondAttempt = wrongChoiceId !== null
    if (c.isCorrect) {
      finish({ correct: !secondAttempt, score: secondAttempt ? 0 : 1 }, secondAttempt ? 0.5 : 1, el, secondAttempt)
      return
    }
    triggerErrorFlash(el)
    if (secondAttempt || !retryAllowed) finish({ correct: false, score: 0 }, 0)
    else {
      setWrongChoiceId(c.id)
      onFirstMiss?.(c.id)
    }
  }

  const type = puzzle.type
  const correctChoiceText = puzzle.choices?.find((c) => c.isCorrect)?.text
  const retryAllowed = hasSecondTry(type, isTrueFalse(type, puzzle.choices))
  const keepsChallenge = SOLUTION_IN_CHALLENGE.has(type ?? '')

  /* ── פאנל התוצאה: הסבר מעמיק / סיכום מבחן / הצלחה-כישלון ── */
  function renderResult(res: Result) {
    let header: string
    let body: string
    /* ההסבר של שאלת בחירה חוזר על התשובה הנכונה: שבר בתוכו מוצג כמונה מעל מכנה, כמו על הכפתור (תצוגה בלבד) */
    let echoesAnswer = false
    const good = res.points >= 0.5

    if (type === 'finalQuiz') {
      const n = puzzle.questions?.length ?? 0
      const correctCount = Math.round(res.score * n)
      header = `נכון בניסיון הראשון: ${correctCount} מתוך ${n}`
      body =
        res.points === 1
          ? 'מבחן מושלם! שליטה מלאה בחומר! 🌟'
          : res.points >= 0.5
            ? 'כל הכבוד — תפסתם את עיקרי החומר!'
            : 'שווה לחזור על החומר ולנסות שוב במשחק הבא.'
    } else if (res.secondTry) {
      header = RETRY_TEXT.secondTryHeader
      body = puzzle.explanationCorrect ?? RETRY_TEXT.secondTryNote
      echoesAnswer = true
    } else if (type === 'multipleChoice' || type === 'trueFalse' || type === 'wordCompletion' || !type) {
      header = good ? '✓ תשובה נכונה!' : '✗ לא בדיוק…'
      /* בכישלון מציגים את התשובה הנכונה: השלמת מילים → ה-answer; רב-ברירה → הבחירה הנכונה */
      const wcAnswer = puzzle.answers && puzzle.answers.length > 0 ? puzzle.answers.join(', ') : puzzle.answer
      const correctText = type === 'wordCompletion' ? wcAnswer : correctChoiceText
      body = good
        ? (puzzle.explanationCorrect ?? 'נכון מאוד!')
        : (puzzle.explanationIncorrect ??
          (correctText ? `התשובה הנכונה היא: ${correctText}` : 'נסו לזכור להבא!'))
      echoesAnswer = true
    } else {
      /* אתגרים אינטראקטיביים (פאזל/חיפוש/זיכרון) */
      header = good ? '✓ כל הכבוד! פתרתם את האתגר' : '✗ האתגר לא הושלם'
      body = good ? 'מעולה! ממשיכים הלאה 🌟' : 'לא נורא — אפשר לנסות שוב במשחק הבא.'
    }

    /* הפתרון מעל הפס: הפס קומפקטי ונשאר בתחתית הפאנל, כדי שהפתרון וכפתור ההמשך ייראו יחד */
    const compact = keepsChallenge
    return (
      <div
        ref={compact ? undefined : revealEl}
        data-puzzle-result={compact ? 'bar' : 'panel'}
        className={compact ? 'rounded-xl mt-3 text-start flex flex-wrap items-center gap-x-4 gap-y-2' : 'rounded-xl p-4 mt-4 text-start'}
        style={{
          ...(good ? panelCorrect : panelWrong),
          ...(compact ? { padding: '0.55rem 0.8rem', position: 'sticky', bottom: 0, zIndex: 3 } : {}),
        }}
      >
        <div style={compact ? { flex: '1 1 7rem', minWidth: 0 } : undefined}>
          <div className={compact ? 'font-bold' : 'font-bold mb-2'} style={{ color: good ? RESULT_HEAD.good : RESULT_HEAD.bad }}>{header}</div>
          {/* בפס: רק הסבר שנכתב לאתגר הזה. ההודעה הכללית לוקחת מקום מהפתרון */}
          {(!compact || type === 'wordCompletion') && <p className={compact ? 'text-sm' : 'leading-relaxed'} style={{ color: 'var(--color-ink)', margin: 0 }}>{echoesAnswer ? <MathText text={body} /> : body}</p>}
        </div>
        <div className={compact ? 'text-center' : 'text-center mt-4'} style={compact ? { marginInline: 'auto' } : undefined}>
          {onCollect ? (
            /* האתגר הסתיים עם מפתח לאיסוף — כפתור איסוף ישיר במקום "המשך" (פחות לחיצות) */
            <button
              className="holo-button text-lg"
              style={{ padding: compact ? '0.5rem 1.4rem' : '0.7rem 2rem' }}
              onClick={onCollect}
            >
              {collectLabel ?? 'אספו את המפתח 🔑'}
            </button>
          ) : (
            <button className="holo-button text-lg" style={{ padding: compact ? '0.5rem 2rem' : '0.7rem 2.5rem' }} onClick={onContinue}>
              המשך ←
            </button>
          )}
        </div>
      </div>
    )
  }

  /* האפשרויות של בחירה מרובה: נכונה נצבעת, שגויה מסומנת וננעלת, ואחרי שתי טעויות הנכונה מסומנת */
  function choiceButtons() {
    const done = result !== null
    return (
      <div className="flex flex-col gap-3 mt-5 holo-answers">
        {(presented?.choices ?? puzzle.choices ?? []).map((c, pos) => {
          const isWrongPick = c.id === wrongChoiceId || (done && c.id === pickedId && !c.isCorrect)
          const isRight = done && c.isCorrect
          return (
            <button
              key={c.id}
              className={`holo-button${isRight ? ' is-correct' : isWrongPick ? ' is-wrong' : ''}`}
              disabled={done || c.id === wrongChoiceId}
              data-choice-state={isRight ? 'correct' : isWrongPick ? 'wrong' : undefined}
              aria-label={isRight ? `${c.text} (התשובה הנכונה)` : isWrongPick ? `${c.text} (לא נכון)` : undefined}
              style={{ padding: '0.8rem' }}
              onClick={(e) => pickChoice(c, pos, e.currentTarget)}
            >
              {isRight ? '✓ ' : isWrongPick ? '✗ ' : ''}<MathText text={c.text} />
              {(isRight || isWrongPick) && <span data-choice-word style={CHOICE_WORD}>{isRight ? 'תשובה נכונה' : 'תשובה שגויה'}</span>}
            </button>
          )
        })}
      </div>
    )
  }

  /* ── ניתוב לאתגר המתאים ── */
  function renderChallenge() {
    switch (type) {
      case 'tileSwap':
      case 'slidingPuzzle':
        return <TileSwapChallenge puzzle={puzzle} imageUrl={imageUrl} onResult={handleResult} tel={tel} />
      case 'wordSearch':
        return <WordSearchChallenge puzzle={puzzle} onResult={handleResult} tel={tel} />
      case 'memory':
        return <MemoryChallenge puzzle={puzzle} onResult={handleResult} tel={tel} />
      case 'matchPairs':
        return <MatchPairsChallenge puzzle={puzzle} onResult={handleResult} tel={tel} />
      case 'wordCompletion':
        return <WordCompletionChallenge puzzle={puzzle} onResult={handleResult} tel={tel} />
      case 'sequenceOrder':
        return <SequenceOrderChallenge puzzle={puzzle} onResult={handleResult} tel={tel} />
      case 'hangman':
        return <HangmanChallenge puzzle={puzzle} onResult={handleResult} tel={tel} />
      case 'finalQuiz':
        return <FinalQuizChallenge puzzle={puzzle} onResult={handleResult} tel={tel} onLivePoints={onLivePoints} />
      default:
        /* multipleChoice / trueFalse / ברירת מחדל — שאלה + תשובות */
        if (puzzle.choices && puzzle.choices.length > 0) {
          return (
            <>
              <h3 className="text-xl font-bold mt-4"><MathText text={puzzle.question} /></h3>
              {choiceButtons()}
              {wrongChoiceId && (
                <p ref={revealEl} className="text-start mt-3 leading-relaxed" role="status" data-retry-hint style={{ color: 'var(--color-human-deep)' }}>
                  <MathText text={puzzle.retryHint ?? retryHint(puzzle.explanationIncorrect, correctChoiceText)} /> {RETRY_TEXT.tryAgain}
                </p>
              )}
            </>
          )
        }
        /* חידה ללא נתונים תקינים — דילוג בטוח */
        return (
          <>
            <h3 className="text-xl font-bold mt-4"><MathText text={puzzle.question} /></h3>
            <p className="mt-3" style={{ color: 'var(--color-muted)' }}>לא ניתן להציג אתגר זה.</p>
            <button className="holo-button mt-4" onClick={() => handleResult({ correct: true })}>המשך ←</button>
          </>
        )
    }
  }

  return (
    /* פאנל inline — מוצג *במקום* הנרטיב בתוך זרימת הסצנה (לא מודאל צף, אין שכבת כיסוי).
       הקריאוּת מובטחת ע"י רקע ה-holo-panel עצמו. נכנס דרך DigitalEntrance (glitch+scale+blur)
       כמכל-תיבה אחד — מכסה את כל סוגי האתגרים, בלי לעטוף קלפים/טיילים פנימיים. */
    <DigitalEntrance className="w-full mx-auto">
    <div
      ref={panelRef}
      role="region"
      tabIndex={-1}
      aria-label={puzzle.question}
      className="holo-panel w-full text-center mx-auto"
      data-puzzle-panel
      data-puzzle-type={type}
      data-final-challenge={isFinalChallenge ? 'true' : undefined}
      data-solution-view={result && keepsChallenge ? 'true' : undefined}
      style={{
        maxWidth: placement === 'stage' ? 'none' : maxWidthFor(type), maxHeight: `calc(100dvh - var(--puzzle-vgutter, ${placement === 'stage' ? '6.4rem' : '12rem'}))`, overflowY: 'auto',
        ...(isFinalChallenge ? { borderColor: 'var(--color-human)' } : {}),
      }}
    >
        <span data-solution-hide className="text-xs rounded-full px-3 py-1" style={isFinalChallenge
          ? { background: 'var(--color-human-tint)', border: '1.5px solid var(--color-human-deep)', color: 'var(--color-human-deep)', fontWeight: 700 }
          : { background: 'var(--color-machine-tint)', border: '1.5px solid var(--color-ink)', color: 'var(--color-ink)' }}>
          {isFinalChallenge ? `${HUD_TEXT.bigChallenge} · ` : (type === 'finalQuiz' ? '📝 ' : '🧩 ')}{puzzleTypeLabel(type)}
        </span>

        {/* ── ההוראה נוסעת עם האתגר ────────────────────────────────────────
            כשהאתגר עולה לבמה, הפאנל עם דברי הדוקטור מתעמעם בצד. אם ההוראה
            נשארת שם בלבד, התלמיד מתחיל לגרור ושוכח מה ביקשו — הוא נאלץ
            להחזיק את השאלה בזיכרון העבודה תוך כדי מניפולציה (קשב מפוצל).
            לכן ההוראה מוצגת כאן, צמודה למה שהידיים עושות. */}
        {/* ההוראה/השאלה מוצגת **יחד עם התשובות** במרכז, לכל סוגי האתגרים —
            לא מפוצלת בין עמוד הטקסט לאתגר. רב-ברירה ונכון/לא-נכון מציגים את
            השאלה בעצמם למטה, ולכן שם הכותרת הזו מושמטת כדי לא לכפול אותה. */}
        {placement === 'stage' && puzzle.question && type !== 'multipleChoice' && type !== 'trueFalse' && (
          <h3 data-solution-hide className="holo-stage-instruction"><MathText text={puzzle.question} /></h3>
        )}

        {type === 'moralDilemma' ? (
          /* שאלת מוסר — מנהלת בעצמה בחירה→השלכה→המשך; כל בחירה מזכה בקריסטלים, אין כישלון */
          <MoralDilemmaChallenge puzzle={puzzle} tel={tel} onResolve={() => finish({ correct: true, score: 1 }, 1)} onContinue={onCollect ?? onContinue} />
        ) : result === null || keepsChallenge ? (
          <>
            {renderChallenge()}
            {result && renderResult(result)}
            {/* יציאה זמינה רק לפני מתן תשובה, ובאתגרים שאינם רצף שאלות */}
            {!result && type !== 'finalQuiz' && (
              <button
                className="holo-link text-sm mt-4 cursor-pointer block mx-auto"
                onClick={handleClose}
              >
                סגירה
              </button>
            )}
          </>
        ) : (
          <>
            {/* בחירה מרובה: האפשרויות נשארות על המסך, והנכונה מסומנת */}
            {!!presented && <>
              <h3 className="text-lg font-bold mt-3"><MathText text={puzzle.question} /></h3>
              {choiceButtons()}
            </>}
            {renderResult(result)}
          </>
        )}
    </div>
    </DigitalEntrance>
  )
}
