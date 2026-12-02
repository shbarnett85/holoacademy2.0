import { apiFetch } from '../../shared/lib/api'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import GameScreen from './GameScreen'
import RotateGate from './RotateGate'
import LoadingQuest from './LoadingQuest'
import { clearPreloadedLesson, preloadedLesson } from './lessonPreload'
import { homePathForRole } from '../../shared/lib/homePath'
import { recordGuestResult } from '../../shared/lib/guestStudent'
import { trackFunnel } from '../../shared/lib/funnel'
import { usePlaySession } from './usePlaySession'
import type { GameData } from './useGameEngine'
import { useIsPhonePortrait } from '../../shared/lib/useIsMobile'
import { setSoundOwnerFromToken } from '../../shared/lib/sound'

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
  const phonePortrait = useIsPhonePortrait()
  const { questId: rawId } = useParams<{ questId: string }>()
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

  /* מבקר אמיתי = בלי session משחק, בלי טוקן תלמיד ובלי session צוות (מורה בתצוגה
     מקדימה אינו מבקר) — מסך הסיום שלו מקבל פוטר המרה (שיתוף/עוד הדמיות/CTA למורים) */
  const isVisitor = settled && !sessionId && homePathForRole() === '/'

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


  return (
    <>
      {/* שער הסיבוב מרובד **מעל** המשחק ולא מחליף אותו: כך ה-state נשמר כשתלמיד
          מסובב לאורך באמצע סצנה (unmount היה מאבד קריסטלים/התקדמות תוך-סצנה).
          הטיימר היחיד שיכול להישבר מאחורי השער (Countdown של חיפוש המילים)
          מושהה בעצמו כל עוד השער פתוח — ראו challenges/failUi.tsx. */}
      {phonePortrait && <RotateGate />}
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
        saveResume={saveResume}
        onPause={pause}
        onComplete={(analytics, totalScore, crystalsFull, finished) => {
          /* תלמיד אורח: אין session ואין שמירה בשרת. מה שסיים נשמר בלשונית, כדי שהפורטל יציג "הושלם" והגבישים */
          if (finished && questId) recordGuestResult(questId, crystalsFull)
          return complete(analytics, totalScore, crystalsFull, finished)
        }}
        live={live}
        backPath={homePathForRole()}
        visitorMode={isVisitor}
      />
    </>
  )
}
