/* האתגרים בהדמיה — מצב "לפי תלמיד". אותה רשימה ואותו מקום כמו במצב הכיתה: שורה אחת לאתגר עם תג התוצאה (מילה + אייקון),
   ו"פירוט" שפותח עובדות על התלמיד/ה: מה נבחר, מה התשובה הנכונה, כמה ניסיונות, ואם ויתר/ה — וכמה זמן. תשובה שגויה עם תגית מציגה את שם
   הטעות הנפוצה. עובדות בלבד — בלי פרשנות על התלמיד/ה. כל השורות סגורות כברירת מחדל כדי שכל האתגרים ייכנסו במסך אחד. */
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { detailAvailableLine } from '../../shared/lib/findingsNarrative'
import type { StudentChallenge, StudentItem, StudentSubmissionView } from '../../shared/types/resultsV1'
import { BTN, EmptyState, FILL, findingInline, FONT, Icon, NESTED_LINE, RADIUS, T, VisuallyHidden } from '../teacherUi'
import ChallengeRowShell from './ChallengeRow'
import { ExtraIcon, OutcomeTag } from './marks'
import { attemptsWord, formatSeconds } from './logic'
import { caption, secondaryButton, soft } from './styles'
import { UI } from './text'
import { BidiText } from '../../shared/ui/MathText'

const MORAL = 'moralDilemma'

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ ...caption, fontWeight: 700 }}>{label}</div>
      <div style={{ fontFamily: FONT, fontSize: 16, fontWeight: 600, color: T.text, lineHeight: 1.45, overflowWrap: 'anywhere', display: 'flex', gap: 6, alignItems: 'flex-start' }}>{children}</div>
    </div>
  )
}

function Mark({ ok }: { ok: boolean }) {
  return (
    <span style={{ color: ok ? T.good : T.bad, display: 'inline-flex', marginTop: 3 }}>
      {ok ? <Icon name="check" size={18} strokeWidth={2.6} /> : <ExtraIcon name="cross" size={18} />}
      <VisuallyHidden>{ok ? UI.optCorrect : UI.optWrong}</VisuallyHidden>
    </span>
  )
}

function ItemFacts({ item, showPrompt }: { item: StudentItem; showPrompt: boolean }) {
  const wrong = item.isCorrect === false
  const hasAnswer = item.answerText !== null
  const showCorrect = item.correctText !== null && item.isCorrect !== true
  const facts = [item.attempts > 0 ? attemptsWord(item.attempts) : null, item.seconds !== null ? `${UI.time}: ${formatSeconds(item.seconds)}` : null].filter((x): x is string => !!x)
  return (
    <div data-item={item.itemIndex} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {showPrompt && <div style={{ fontFamily: FONT, fontSize: 16, fontWeight: 700, color: T.text, lineHeight: 1.5 }}><BidiText text={item.prompt} /></div>}
      {(hasAnswer || showCorrect) && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '6px 16px' }}>
          {hasAnswer && <Fact label={UI.chosenAnswer}>{item.isCorrect !== null && <Mark ok={!wrong} />}<span><BidiText text={item.answerText ?? ''} /></span></Fact>}
          {showCorrect && <Fact label={UI.correctAnswer}><span><BidiText text={item.correctText ?? ''} /></span></Fact>}
        </div>
      )}
      {wrong && item.commonMistake && !item.errorTag && (
        <div data-common-mistake style={{ display: 'flex', alignItems: 'center', gap: 8, fontFamily: FONT, fontSize: 16, color: T.text, lineHeight: 1.5 }}>
          <span style={{ color: T.warn, display: 'inline-flex' }}><Icon name="alert" size={18} /></span>
          <span style={findingInline}><strong>{UI.commonErrorShort}:</strong> <BidiText text={item.commonMistake} /></span>
        </div>
      )}
      {wrong && item.errorTag && (
        <div data-common-error style={{ display: 'flex', alignItems: 'center', gap: 8, fontFamily: FONT, fontSize: 16, color: T.text, lineHeight: 1.5 }}>
          <span style={{ color: T.warn, display: 'inline-flex' }}><Icon name="alert" size={18} /></span>
          <span style={findingInline}><strong>{UI.commonErrorShort}:</strong> {item.errorTag.title}{item.commonMistake ? ` — ${item.commonMistake}` : ''}</span>
        </div>
      )}
      {facts.length > 0 && <div style={soft}>{facts.join(' · ')}</div>}
    </div>
  )
}

function ChallengeRow({ c }: { c: StudentChallenge }) {
  const reached = c.outcome !== 'not_reached'
  const levelText = c.level !== null && c.level !== undefined && reached ? UI.levelWord(c.level) : null
  const moral = c.type === MORAL
  const multi = c.items.length > 1
  const canExpand = reached && (moral || c.items.length > 0)
  /* אתגר שלא הצליחו בו: שם הטעות הנפוצה וההשוואה לתלמידים ברמה דומה גלויים בשורה עצמה (לא רק בפירוט) — כדי שיהיו במרחק שתי לחיצות מהרשימה.
     אתגר שהצליחו בו: ההשוואה בפירוט בלבד. */
  const failed = reached && !moral && c.outcome !== 'correct'
  const mistake = failed && !multi ? (c.items[0]?.commonMistake ?? null) : null
  const showCompare = failed && !!c.comparison
  return (
    <ChallengeRowShell sceneId={c.sceneId} order={c.order} title={c.title} typeLabel={`${c.typeLabel}${levelText ? ` · ${levelText}` : ''}${multi && c.seconds !== null ? ` · ${UI.totalTime}: ${formatSeconds(c.seconds)}` : ''}`}
      footer={(mistake || showCompare) ? (
        <div data-row-note style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '0 0 4px 0', paddingInlineStart: 46, fontFamily: FONT, fontSize: 16, color: T.text, lineHeight: 1.4 }}>
          <span style={{ color: mistake ? T.warn : T.muted, display: 'inline-flex', marginTop: 2 }}><Icon name={mistake ? 'alert' : 'info'} size={18} /></span>
          <span style={mistake ? findingInline : undefined}>{[mistake ? `${UI.commonErrorShort}: ${mistake}` : null, showCompare ? c.comparison?.sentence : null].filter(Boolean).join(' · ')}</span>
        </div>
      ) : undefined}
      dataOutcome={c.outcome} canExpand={canExpand} summaryGrows={false} summary={<OutcomeTag outcome={c.outcome} />}>
      <div style={{ padding: '10px 14px', borderRadius: RADIUS.md, background: FILL.neutral, border: NESTED_LINE, display: 'flex', flexDirection: 'column', gap: 10 }}>
        {moral ? <p style={{ ...soft, margin: 0 }}>{UI.moralStudentNote}</p> : c.items.map((item) => <ItemFacts key={item.itemIndex} item={item} showPrompt />)}
        {/* השוואה הוגנת: רק מול תלמידים שהגיעו לאותו אתגר בדרגה דומה — או ההסבר שאין מספיק כאלה */}
        {c.comparison && !showCompare && (
          <div data-comparison={c.comparison.kind} style={{ display: 'flex', alignItems: 'center', gap: 8, fontFamily: FONT, fontSize: 16, color: T.text, lineHeight: 1.5 }}>
            <span style={{ color: T.muted, display: 'inline-flex' }}><Icon name="info" size={18} /></span>
            <span>{c.comparison.sentence}</span>
          </div>
        )}
      </div>
    </ChallengeRowShell>
  )
}

export default function StudentChallenges({ view, progressTo, progressLabel }: { view: StudentSubmissionView; /* קישור להתקדמות התלמיד/ה במקצוע (אנליטיקה) */ progressTo?: string; progressLabel?: string }) {
  const none = view.challenges.length > 0 && view.challenges.every((c) => c.outcome === 'not_reached')
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {progressTo && progressLabel && (
        <div>
          <Link to={progressTo} data-tu-press data-progress-link className={BTN} style={{ ...secondaryButton, textDecoration: 'none' }}>
            <Icon name="growth" size={18} />
            {progressLabel}
          </Link>
        </div>
      )}
      {view.head.levelNotice && (
        <p data-level-note style={{ ...soft, margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ color: T.muted, display: 'inline-flex' }}><Icon name="info" size={18} /></span>
          {view.head.levelNotice}
        </p>
      )}
      {!view.hasAnswerDetail && view.detailAvailableFrom && (
        <p data-detail-note style={{ ...soft, margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ color: T.muted, display: 'inline-flex' }}><Icon name="info" size={18} /></span>
          {detailAvailableLine(view.detailAvailableFrom)}
        </p>
      )}
      {view.challenges.length === 0 ? (
        <p style={soft}>{UI.noChallenges}</p>
      ) : none ? (
        <EmptyState title={UI.studentNoResults} whatNext={view.student.status === 'in_progress' ? UI.studentNoResultsMiddle : UI.studentNoResultsNext} />
      ) : (
        <ol style={{ margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }} aria-label={UI.challengesTitle}>
          {view.challenges.map((c) => <ChallengeRow key={c.sceneId} c={c} />)}
        </ol>
      )}
    </div>
  )
}
