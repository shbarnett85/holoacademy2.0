import { apiFetch } from '../../shared/lib/api'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { fieldStyle, modalBackdrop, panelStudent } from '../../styles/ui'
import GameScreen from './GameScreen'
import LoadingQuest from './LoadingQuest'
import { clearPreloadedLesson, preloadedLesson } from './lessonPreload'
import { homePathForRole } from '../../shared/lib/homePath'
import { recordGuestResult } from '../../shared/lib/guestStudent'
import { trackFunnel } from '../../shared/lib/funnel'
import { usePlaySession } from './usePlaySession'
import type { GameData } from './useGameEngine'
import { setSoundOwnerFromToken } from '../../shared/lib/sound'
import { getLiveRoomSession, reportLiveRoomProgress } from '../../shared/lib/liveRoomSession'

interface QuestPayload {
  id: string
  title: string
  game_data: GameData | null
}

/* slug ידידותי לכתובת ההדמיה הציבורית (URL קריא, כמו /play/leonardo) — מתורגם
   ל-id האמיתי דרך GET /api/quests/demo לפני שהמשחק/ה-session מתחילים. */
const DEMO_SLUGS: Record<string, true> = { leonardo: true }

/* כניסה למשחק — טעינת ה-quest לפי id (או slug ציבורי) והפעלת המנוע */
export default function Player() {
  const navigate = useNavigate()
  const { questId: rawId } = useParams<{ questId: string }>()
  const [bannerDismissed, setBannerDismissed] = useState(false)
  const [classModalOpen, setClassModalOpen] = useState(false)
  const [classCode, setClassCode] = useState('')
  const isDemoSlug = !!rawId && DEMO_SLUGS[rawId]
  /* עד שה-slug מתורגם ל-id אמיתי — questId נשאר undefined, כך ש-usePlaySession
     (וה-fetch) לא ינסו לפעול על מחרוזת לא-תקנית ("leonardo" אינו uuid). */
  /* השיעור כבר נטען במסך בחירת השיעורים, לפני הצלילה לפורטל (lessonPreload): המשחק מתחיל מיד, בלי מסך טעינה */
  const [pre] = useState(() => preloadedLesson(rawId))
  useEffect(() => { clearPreloadedLesson(rawId) }, [rawId])
  const [resolvedId, setResolvedId] = useState<string | undefined>(pre ? pre.questId : isDemoSlug ? undefined : rawId)
  const questId = resolvedId
  const [quest, setQuest] = useState<QuestPayload | null>(pre ? (pre.quest as unknown as QuestPayload) : null)
  const [error, setError] = useState<string | null>(null)
  /* מחזור חיי ה-session — start בתחילה, complete מרוכז בסיום (best-effort) */
  /* "שחקו שוב": מספר המשחק הנוכחי. מעלה אותו → session חדש ומנוע חדש */
  const [playKey, setPlayKey] = useState(0)
  const { sessionId, initialState, settled, saveResume, pause, complete, variantGameData, live, effectsLevel } = usePlaySession(questId, playKey, pre)
  const playAgain = useCallback((saved: Promise<void> | null) => {
    /* מחכים שהמשחק הקודם יישמר (עד 4 שניות), כדי שהשרת יזהה את החדש כמשחק חוזר */
    const timeout = new Promise<void>((resolve) => { window.setTimeout(resolve, 4000) })
    void Promise.race([saved ?? Promise.resolve(), timeout]).catch(() => undefined).then(() => setPlayKey((k) => k + 1))
  }, [])

  useEffect(() => {
    if (!isDemoSlug || pre) return
    fetch('/api/quests/demo')
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => null)
          throw new Error(body?.error ?? 'הדמו לא נמצא')
        }
        return res.json()
      })
      .then((body) => setResolvedId(body.id))
      .catch((e: Error) => setError(e.message))
  }, [isDemoSlug, pre])

  useEffect(() => {
    if (!questId || pre) return
    apiFetch(`/api/quests/${questId}`)
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => null)
          throw new Error(body?.error ?? 'שיעור לא נמצא')
        }
        return res.json()
      })
      .then((body) => setQuest(body.quest))
      .catch((e: Error) => setError(e.message))
  }, [questId, pre])

  /* כפתור ההשתקה נשמר לכל תלמיד/ה */
  useEffect(() => { setSoundOwnerFromToken() }, [])

  /* כותרת הלשונית = שם ההדמיה (קריא בהיסטוריה, בלשוניות ובשיתוף קישור) */
  useEffect(() => {
    if (!quest?.title) return
    const prev = document.title
    document.title = `${quest.title} · HoloAcademy`
    return () => { document.title = prev }
  }, [quest?.title])

  const liveRoomSession = getLiveRoomSession(questId)

  /* מבקר אמיתי = בלי session משחק, בלי טוקן תלמיד, בלי הצטרפות לחדר חי ובלי session צוות (מורה בתצוגה
     מקדימה אינו מבקר) — מסך הסיום שלו מקבל פוטר המרה (שיתוף/עוד הדמיות/CTA למורים) */
  const isVisitor = settled && !sessionId && !liveRoomSession && homePathForRole() === '/'

  /* מדידת משפך: התחלת משחק של מבקר (פעם אחת לכל טעינה; חייב לפני ה-early-returns) */
  const trackedStartRef = useRef(false)
  useEffect(() => {
    if (!isVisitor || !questId || trackedStartRef.current) return
    trackedStartRef.current = true
    trackFunnel('visitor_play_start', questId)
  }, [isVisitor, questId])

  if (error) {
    return (
      <div className="flex items-center justify-center min-h-screen p-6">
        <div className="holo-panel text-center" style={{ borderColor: 'var(--color-wrong)' }}>
          <p style={{ color: 'var(--color-ink)' }}>{error}</p>
        </div>
      </div>
    )
  }

  /* ממתינים גם לטעינת ההדמיה וגם לסיום ניסיון ה-session (כדי להחיל resume לפני אתחול המנוע) */
  if (!quest || !settled) {
    return <LoadingQuest />
  }

  if (!quest.game_data?.scenes?.length) {
    return (
      <div className="flex items-center justify-center min-h-screen p-6">
        <div className="holo-panel text-center">
          <p>לשיעור זה אין עדיין תוכן משחק</p>
        </div>
      </div>
    )
  }

  const effectiveGameData = (variantGameData as GameData | null) ?? quest.game_data
  /* נכנסו ממסך הבחירה, והשיעור ממשיך מעמוד שאחרי מסך הפתיחה: שם הייתה צלילה לפורטל (ולא החלפת ממשק אל מסך הפתיחה),
     ולכן הכניסה ממשיכה אותה, עם חור התולעת (resumeDive). כניסה רגילה ממסך הבחירה: מיד, בלי מעבר */
  const fromPicker = !!pre && playKey === 0
  const resumeDive = fromPicker && !!initialState && initialState.currentSceneId !== effectiveGameData.entrySceneId


  function submitClassCode() {
    const code = classCode.trim()
    if (!code || !questId) return
    navigate(`/class/${encodeURIComponent(code)}?next=${encodeURIComponent(`/play/${questId}`)}`)
  }

  return (
    <>
      <GameScreen
        key={playKey}
        questId={questId}
        instantStart={fromPicker && !resumeDive}
        resumeDive={resumeDive}
        hasSession={!!sessionId}
        effectsLevel={effectsLevel}
        onPlayAgain={playAgain}
        gameData={effectiveGameData}
        questTitle={quest.title}
        initialState={initialState}
        saveResume={(rs) => {
          saveResume(rs)
          if (liveRoomSession && questId) {
            const idx = effectiveGameData.scenes.findIndex((sc) => sc.id === rs.currentSceneId)
            const scTitle = idx >= 0 ? effectiveGameData.scenes[idx]?.title : undefined
            reportLiveRoomProgress(questId, {
              sceneIdx: idx >= 0 ? idx + 1 : undefined,
              sceneTitle: scTitle,
              gems: Math.max(0, Math.round(rs.crystals)),
            })
          }
        }}
        onPause={pause}
        onComplete={(analytics, totalScore, crystalsFull, finished) => {
          /* תלמיד אורח: אין session ואין שמירה בשרת. מה שסיים נשמר בלשונית, כדי שהפורטל יציג "הושלם" והגבישים */
          if (finished && questId) recordGuestResult(questId, crystalsFull)
          if (liveRoomSession && questId) {
            reportLiveRoomProgress(questId, {
              sceneIdx: effectiveGameData.scenes.length,
              gems: Math.max(0, Math.round(crystalsFull)),
              completed: finished,
            })
          }
          return complete(analytics, totalScore, crystalsFull, finished)
        }}
        live={live}
        backPath={homePathForRole()}
        visitorMode={isVisitor}
      />

      {/* כניסת תלמיד ישירות מתוך קישור /play (למשל וואטסאפ) — לא חוסם משחק, ומחזיר ישר לשיעור אחרי PIN */}
      {isVisitor && questId && !bannerDismissed && !classModalOpen && (
        <div
          dir="rtl"
          role="region"
          aria-label="התחברות תלמיד לכיתה"
          style={{
            position: 'fixed',
            bottom: 'max(12px, env(safe-area-inset-bottom))',
            insetInline: 12,
            zIndex: 70,
            display: 'flex',
            justifyContent: 'center',
            pointerEvents: 'none',
          }}
        >
          <div
            style={{
              pointerEvents: 'auto',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 10,
              flexWrap: 'wrap',
              padding: '8px 14px',
              borderRadius: 999,
              background: 'var(--color-surface)',
              border: '2px solid var(--color-machine-deep)',
              boxShadow: '4px 4px 0 var(--color-ink)',
              fontSize: 13.5,
              color: 'var(--color-ink)',
            }}
          >
            <span>נשלחתם מהכיתה?</span>
            <button
              type="button"
              onClick={() => setClassModalOpen(true)}
              className="holo-button"
              style={{ padding: '4px 12px', borderRadius: 999, fontSize: 13, fontWeight: 700 }}
            >
              התחברו כדי שהתוצאה תישמר למורה
            </button>
            <button
              type="button"
              aria-label="סגירת הודעה"
              onClick={() => setBannerDismissed(true)}
              style={{
                background: 'transparent',
                border: 'none',
                color: 'var(--color-muted)',
                fontSize: 15,
                cursor: 'pointer',
                padding: '2px 6px',
              }}
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {classModalOpen && (
        <div
          dir="rtl"
          style={{ position: 'fixed', inset: 0, zIndex: 110, display: 'grid', placeItems: 'center', padding: 16, ...modalBackdrop }}
          onClick={() => setClassModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ ...panelStudent, borderRadius: 20, padding: '28px 26px', width: 'min(360px, 100%)', textAlign: 'center' }}
          >
            <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--color-machine-deep)', marginBottom: 6 }}>כניסה לכיתה</div>
            <div style={{ fontSize: 14, color: 'var(--color-muted)', marginBottom: 18, lineHeight: 1.5 }}>
              הזינו את קוד הכיתה שקיבלתם מהמורה, ומיד תחזרו לשיעור הזה.
            </div>
            <input
              autoFocus
              value={classCode}
              onChange={(e) => setClassCode(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && submitClassCode()}
              placeholder="קוד כיתה"
              maxLength={32}
              dir="ltr"
              style={{
                width: '100%',
                boxSizing: 'border-box',
                ...fieldStyle,
                borderRadius: 12,
                padding: '12px 14px',
                fontSize: 18,
                fontWeight: 700,
                fontFamily: 'var(--font-mono)',
                textAlign: 'center',
                letterSpacing: '.1em',
              }}
            />
            <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
              <button
                type="button"
                onClick={submitClassCode}
                disabled={!classCode.trim()}
                className="holo-button"
                style={{ flex: 1, padding: '10px 14px', borderRadius: 10, fontSize: 14, fontWeight: 700 }}
              >
                המשך לכיתה ←
              </button>
              <button
                type="button"
                onClick={() => setClassModalOpen(false)}
                className="holo-button"
                style={{ padding: '10px 14px', borderRadius: 10, fontSize: 14, background: 'var(--color-surface)' }}
              >
                ביטול
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
