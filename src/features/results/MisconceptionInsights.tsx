/* ──────────────────────────────────────────────────────────────────────────
   MisconceptionInsights — אבחון טעויות תפיסה סמנטיות (Analytics 2.0) + יצירת מיני-שיעור חיזוק (3 סצנות) בלחיצה.
   · קורא ל-POST /api/results/submission/:id/misconceptions (אנונימי לחלוטין — ללא שמות תלמידים).
   · מציג כל טעות תפיסה חוצת-שאלות + טיפ הבהרה של 2 דקות לכיתה + כפתור "צור מיני-שיעור חיזוק (3 סצנות)".
   ────────────────────────────────────────────────────────────────────────── */
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { apiFetch } from '../../shared/lib/api'
import { BTN, FONT, Icon, NESTED_LINE, RADIUS, T } from '../teacherUi'
import { primaryButton, secondaryButton, soft } from './styles'

interface SemanticMisconception {
  id: string
  title: string
  pattern: string
  teachingTip: string
  challengeOrders: number[]
  severity: 'high' | 'medium'
}

interface MisconceptionsAnalysis {
  misconceptions: SemanticMisconception[]
  summaryLine: string
  source: 'ai' | 'heuristic'
  analyzedChallenges: number
}

type MiniPhase =
  | { name: 'idle' }
  | { name: 'working' }
  | { name: 'ready'; reviewId: string; title: string }
  | { name: 'error'; message: string }

const POLL_MS = 4000
const MAX_POLLS = 180

export default function MisconceptionInsights({
  questId,
  submissionId,
  apiQs = '',
  isGuest = false,
}: {
  questId: string
  submissionId: string
  apiQs?: string
  isGuest?: boolean
}) {
  const navigate = useNavigate()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [analysis, setAnalysis] = useState<MisconceptionsAnalysis | null>(null)
  const [mini, setMini] = useState<MiniPhase>({ name: 'idle' })
  const timer = useRef<number | null>(null)

  const stopPoll = (): void => {
    if (timer.current !== null) {
      window.clearInterval(timer.current)
      timer.current = null
    }
  }
  useEffect(() => stopPoll, [])

  async function runAnalysis(fresh = false): Promise<void> {
    if (loading) return
    setLoading(true)
    setError(null)
    try {
      const res = await apiFetch(`/api/results/submission/${encodeURIComponent(submissionId)}/misconceptions${apiQs}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fresh }),
      })
      const body = (await res.json().catch(() => null)) as { data?: MisconceptionsAnalysis; error?: string } | null
      if (!res.ok || !body?.data) throw new Error(body?.error ?? 'ניתוח טעויות התפיסה נכשל')
      setAnalysis(body.data)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ניתוח טעויות התפיסה נכשל')
    } finally {
      setLoading(false)
    }
  }

  async function createMiniLesson(): Promise<void> {
    if (!analysis || analysis.misconceptions.length === 0 || mini.name === 'working') return
    if (isGuest) {
      setMini({ name: 'error', message: 'במצב אורח אי אפשר ליצור שיעורים חדשים — הירשמו בחינם כדי ליצור מיני-שיעור חיזוק.' })
      return
    }
    stopPoll()
    setMini({ name: 'working' })
    try {
      const res = await apiFetch(`/api/quests/${encodeURIComponent(questId)}/review-quest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assignmentId: submissionId,
          mini: true,
          misconceptions: analysis.misconceptions.map((m) => ({ title: m.title, pattern: m.pattern })),
        }),
      })
      const body = (await res.json().catch(() => null)) as { questId?: string; title?: string; error?: string } | null
      if (!res.ok || !body?.questId) throw new Error(body?.error ?? 'יצירת מיני-שיעור החיזוק נכשלה')
      const reviewId = body.questId
      const title = body.title ?? 'חיזוק מהיר'
      let polls = 0
      timer.current = window.setInterval(async () => {
        polls++
        try {
          const r = await apiFetch(`/api/quests/${encodeURIComponent(reviewId)}`)
          const b = (await r.json()) as { quest?: { game_data?: { genError?: string; scenes?: unknown[] } } }
          const gd = b?.quest?.game_data
          if (gd?.genError) { stopPoll(); setMini({ name: 'error', message: 'יצירת מיני-שיעור החיזוק נכשלה. נסו שוב.' }) }
          else if (Array.isArray(gd?.scenes) && gd.scenes.length > 0) { stopPoll(); setMini({ name: 'ready', reviewId, title }) }
          else if (polls >= MAX_POLLS) { stopPoll(); setMini({ name: 'error', message: 'היצירה מתעכבת — אפשר למצוא את השיעור בספרייה בעוד רגע.' }) }
        } catch { /* ננסה שוב בסבב הבא */ }
      }, POLL_MS)
    } catch (e) {
      setMini({ name: 'error', message: e instanceof Error ? e.message : 'יצירת מיני-שיעור החיזוק נכשלה' })
    }
  }

  return (
    <section
      data-misconception-insights
      aria-labelledby="misconception-insights-head"
      style={{
        padding: '14px 16px',
        borderRadius: RADIUS.md,
        border: NESTED_LINE,
        background: T.aiFill,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 id="misconception-insights-head" style={{ margin: 0, fontFamily: FONT, fontSize: 17, fontWeight: 800, color: T.text }}>
            אבחון טעויות תפיסה עמוק (ד״ר הולו)
          </h2>
          <p style={{ ...soft, margin: '2px 0 0', lineHeight: 1.45 }}>
            מזהה בלבול מושגי שחוזר בין שאלות ומסיחים שונים בשיעור — ללא שליחת שמות תלמידים.
          </p>
        </div>
        <button
          type="button"
          data-tu-press
          className={BTN}
          disabled={loading}
          onClick={() => void runAnalysis(!!analysis)}
          style={analysis ? secondaryButton : primaryButton}
        >
          {loading ? 'מנתח מסיחים ושאלות…' : analysis ? 'רענון אבחון' : 'נתח טעויות תפיסה'}
        </button>
      </div>

      {error && (
        <p role="alert" style={{ margin: 0, fontFamily: FONT, fontSize: 15, fontWeight: 700, color: T.warn }}>
          {error}
        </p>
      )}

      {analysis && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <p style={{ margin: 0, fontFamily: FONT, fontSize: 16, fontWeight: 700, color: T.text, lineHeight: 1.5 }}>
            {analysis.summaryLine}
          </p>

          {analysis.misconceptions.length > 0 && (
            <ul style={{ margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {analysis.misconceptions.map((m) => (
                <li
                  key={m.id}
                  data-misconception-card={m.id}
                  style={{
                    listStyle: 'none',
                    padding: '10px 14px',
                    borderRadius: RADIUS.sm,
                    border: m.severity === 'high' ? `1.5px solid ${T.findingText}` : NESTED_LINE,
                    background: m.severity === 'high' ? T.findingFill : T.surface,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 5,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                    <strong style={{ fontFamily: FONT, fontSize: 16, fontWeight: 800, color: T.text }}>
                      {m.title}
                    </strong>
                    {m.challengeOrders.length > 0 && (
                      <span style={{ fontFamily: FONT, fontSize: 13, fontWeight: 700, color: T.muted }}>
                        אתגרים: {m.challengeOrders.join(', ')}
                      </span>
                    )}
                  </div>
                  <p style={{ margin: 0, fontFamily: FONT, fontSize: 15, lineHeight: 1.5, color: T.text }}>
                    {m.pattern}
                  </p>
                  <p style={{ margin: 0, fontFamily: FONT, fontSize: 14.5, lineHeight: 1.45, color: T.findingText, fontWeight: 600 }}>
                    הבהרה מהירה בכיתה (2 דקות): {m.teachingTip}
                  </p>
                </li>
              ))}
            </ul>
          )}

          {analysis.misconceptions.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10, paddingTop: 2 }}>
              {mini.name === 'idle' && (
                <button
                  type="button"
                  data-tu-press
                  data-create-mini-reinforcement
                  className={BTN}
                  style={primaryButton}
                  onClick={() => void createMiniLesson()}
                >
                  <Icon name="step" size={18} />
                  צור מיני-שיעור חיזוק לכיתה (3 סצנות)
                </button>
              )}
              {mini.name === 'working' && (
                <p role="status" style={{ ...soft, margin: 0, fontSize: 15.5, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ color: T.accent, display: 'inline-flex' }}><Icon name="half" size={19} /></span>
                  ד״ר הולו בונה מיני-שיעור חיזוק (3 סצנות) הממוקד בטעויות התפיסה שאותרו…
                </p>
              )}
              {mini.name === 'ready' && (
                <>
                  <p role="status" style={{ margin: 0, fontFamily: FONT, fontSize: 15.5, fontWeight: 700, color: T.text, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ color: T.good, display: 'inline-flex' }}><Icon name="check" size={19} strokeWidth={2.6} /></span>
                    מיני-שיעור החיזוק "{mini.title}" מוכן לעריכה ושליחה!
                  </p>
                  <button
                    type="button"
                    data-tu-press
                    className={BTN}
                    style={primaryButton}
                    onClick={() => navigate(`/creator/quest/${encodeURIComponent(mini.reviewId)}`)}
                  >
                    פתח מיני-שיעור לעריכה
                  </button>
                </>
              )}
              {mini.name === 'error' && (
                <>
                  <p role="alert" style={{ margin: 0, fontFamily: FONT, fontSize: 15, fontWeight: 700, color: T.warn }}>
                    {mini.message}
                  </p>
                  <button type="button" data-tu-press className={BTN} style={secondaryButton} onClick={() => void createMiniLesson()}>
                    נסה שוב
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
