import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  startSession, completeSession, retryPendingComplete, reportLive, type LiveReport,
  saveResumeLocal, loadResumeLocal, clearResumeLocal, saveProgress, GUEST_RESUME_ID,
  type SessionStart, type CompletePayload,
} from './sessionTracker'
import { isGuestStudent } from '../../shared/lib/guestStudent'
import type { CollectableItem, GameAnalytics, ChallengeResult } from './useGameEngine'
import { ANSWER_SCHEMA_VERSION, type TelemetrySnapshot } from '../../shared/lib/answerTelemetry'
import { LIVE_RULES } from '../../shared/lib/analyticsConfig'

export interface InitialState {
  currentSceneId: string
  inventory: CollectableItem[]
  visitedScenes: string[]
  challengeResults?: ChallengeResult[]
  /* טלמטריית תשובות שנשמרה לפני refresh */
  telemetry?: TelemetrySnapshot
}

export interface ResumeState {
  currentSceneId: string
  inventory: unknown[]
  visitedScenes: unknown[]
  crystals: number
  /* מילוי הקריסטלים החלקי — נשמר ומשוחזר כדי שלא יתאפס ביציאה-וחזרה */
  challengeResults?: unknown[]
  telemetry?: unknown
  /* לבית של התלמיד: מספר העמוד, התמונה שלו, והאם זה מסך הפתיחה */
  page?: number | null
  imageUrl?: string | null
  atOpening?: boolean
}

interface PlaySession {
  sessionId: string | null
  initialState?: InitialState
  /* settled=true ברגע שניסיון יצירת/שחזור ה-session הסתיים (בהצלחה או בכישלון) */
  settled: boolean
  /* וריאציה מותאמת-תלמיד (game_data שכתוב לרמת הקריאה+מגדר+קושי) — null אם אין */
  variantGameData?: unknown
  /* שמירת מצב ביניים ל-resume — מקומי בלבד, ללא קריאת רשת */
  saveResume: (s: ResumeState) => void
  /* יציאה מאמצע שיעור: השיעור לא נסגר. המקום נשמר (מקומית, ולתלמיד עם session גם בשרת), והכניסה הבאה ממשיכה ממנו */
  pause: (s: ResumeState) => Promise<void>
  /* שליחה מרוכזת אחת בסיום — רקעית, לא חוסמת את מסך הסיכום. ההבטחה מסתיימת כשהשמירה הסתיימה (גבישי הכיתה נטענים אחריה, ומשחק חוזר מתחיל אחריה) */
  complete: (analytics: GameAnalytics, totalScore: number, crystalsFull: number, finished: boolean) => Promise<void>
  /* עוצמת האפקטים של הכיתה (ברירת מחדל: בינוני) */
  effectsLevel?: string
  /* "תצוגה חיה" של המורה — undefined כשאין session (מבקר/מקרן/תצוגה מקדימה) */
  live?: LiveApi
}

/* מה ש-GameScreen מדווח: הסצנה הנוכחית, בדיקה חיה של הטעויות ברצף באתגר הפתוח, וסוף כל אתגר */
export interface LiveApi {
  setScene: (sceneId: string) => void
  setProbe: (probe: (() => number) | null) => void
  challengeEnd: (sceneId: string, outcome: NonNullable<LiveReport['outcome']>) => void
}

/* מחזור חיי ה-session במודל המרוכז:
   - בתחילה: start (sessionId + resume). אין תיעוד events שוטף ואין קריאות רשת במהלך המשחק.
   - resume נשמר מקומית בכל מעבר עמוד; השרת אינו מתעדכן תוך כדי משחק, רק ביציאה מאמצע שיעור (pause), שלא סוגרת אותו.
   - בסיום: complete יחיד עם סיכום האנליטיקה (רקעי, best-effort, retry בטעינה הבאה). */
type SessionState = { sessionId: string | null; initialState?: InitialState; settled: boolean; variantGameData?: unknown; effectsLevel?: string }

/* המצב של המשחק אחרי שניסיון ההתחלה הסתיים: בלי session (מבקר, אורח או כשל), או עם session ומה שנשמר להמשך */
function settledState(questId: string, s: SessionStart | null): SessionState {
  /* תלמיד אורח: אין session, אבל המקום שבו עצר נשמר בלשונית */
  if (!s) {
    const guest = isGuestStudent() ? loadResumeLocal(questId, GUEST_RESUME_ID) : null
    return { sessionId: null, settled: true, initialState: guest?.currentSceneId ? toInitialState(guest) : undefined }
  }
  /* resume — מעדיפים את ה-snapshot המקומי; אם אין, נופלים ל-snapshot מהשרת (אם קיים) */
  const local = loadResumeLocal(questId, s.sessionId)
  const snap = local ?? (s.resumed && s.currentSceneId
    ? { currentSceneId: s.currentSceneId, inventory: s.inventory, visitedScenes: s.visitedScenes, crystals: s.crystals }
    : null)
  const initialState = snap?.currentSceneId ? toInitialState(snap) : undefined
  return { sessionId: s.sessionId, initialState, settled: true, variantGameData: s.variantGameData ?? undefined, effectsLevel: s.effectsLevel }
}

/* מה שנשמר בשרת (PATCH /sessions/:id/progress): העמוד, התיק, העמודים שנקראו והגבישים השלמים */
const progressOf = (s: ResumeState) => ({ currentSceneId: s.currentSceneId, inventory: s.inventory, visitedScenes: s.visitedScenes, crystals: Math.max(0, Math.round(s.crystals)) })

function toInitialState(snap: { currentSceneId: string; inventory?: unknown[]; visitedScenes?: unknown[]; challengeResults?: unknown[]; telemetry?: unknown }): InitialState {
  return {
    currentSceneId: snap.currentSceneId,
    inventory: (snap.inventory as CollectableItem[]) ?? [],
    visitedScenes: (snap.visitedScenes as string[]) ?? [],
    challengeResults: (snap.challengeResults as ChallengeResult[]) ?? [],
    telemetry: snap.telemetry as TelemetrySnapshot | undefined,
  }
}

/* started: ה-session כבר הותחל לפני הכניסה לנגן (lessonPreload), ולכן המשחק הראשון לא מתחיל אותו שוב ולא מחכה לרשת */
export function usePlaySession(questId: string | undefined, playKey = 0, started?: { session: SessionStart | null }): PlaySession {
  const [state, setState] = useState<SessionState>(() => (questId && started ? settledState(questId, started.session) : { sessionId: null, settled: false }))
  const sessionIdRef = useRef<string | null>(null)

  useEffect(() => {
    if (!questId) return
    let cancelled = false
    if (started && playKey === 0) {
      sessionIdRef.current = started.session?.sessionId ?? null
      void retryPendingComplete()
      return
    }
    sessionIdRef.current = null
    setState({ sessionId: null, settled: false })

    /* ניסיון חוזר לשליחת אנליטיקה של משחק קודם שהושלם אך השליחה נכשלה */
    void retryPendingComplete()

    startSession(questId).then((s: SessionStart | null) => {
      if (cancelled) return
      sessionIdRef.current = s?.sessionId ?? null
      setState(settledState(questId, s))
    })

    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- started נקרא רק במשחק הראשון, והוא קבוע מרגע הכניסה לנגן
  }, [questId, playKey])

  /* ── "תצוגה חיה": פעימה כל LIVE_RULES.heartbeatMs + סוף כל אתגר. בלי session — אין כלום ── */
  const liveCtx = useRef<{ sceneId: string | null; probe: (() => number) | null }>({ sceneId: null, probe: null })
  const doneRef = useRef(false)
  const beat = useCallback((event: LiveReport['event'] = 'beat', outcome?: LiveReport['outcome']) => {
    const sid = sessionIdRef.current
    const c = liveCtx.current
    if (!sid || doneRef.current || !c.sceneId) return
    const mistakes = c.probe ? c.probe() : 0
    void reportLive(sid, { sceneId: c.sceneId, inPuzzle: c.probe !== null, mistakes, event, ...(outcome ? { outcome } : {}) })
  }, [])
  useEffect(() => {
    if (!state.sessionId) return
    doneRef.current = false
    const iv = window.setInterval(() => { if (document.visibilityState === 'visible') beat() }, LIVE_RULES.heartbeatMs)
    return () => window.clearInterval(iv)
  }, [state.sessionId, beat])
  const live = useMemo<LiveApi>(() => ({
    setScene: (sceneId) => { const changed = liveCtx.current.sceneId !== sceneId; liveCtx.current.sceneId = sceneId; if (changed) beat() },
    setProbe: (probe) => { liveCtx.current.probe = probe },
    challengeEnd: (sceneId, outcome) => { liveCtx.current.sceneId = sceneId; beat('challenge_end', outcome) },
  }), [beat])

  /* המזהה שאליו המקום נשמר: ה-session, או "אורח" לתלמיד אורח. בלי אף אחד (מורה בתצוגה מקדימה, מבקר) לא נשמר כלום */
  /* המקום נשמר מקומית, ולתלמיד עם session גם בשרת (קריאה קטנה אחת לכל מעבר עמוד, כמו הדופק החי): כך הפורטל בבית של
     התלמיד יודע מאיפה ממשיכים גם אם הלשונית נסגרה באמצע, וגם במחשב אחר השיעור ממשיך מאותו עמוד, עם אותו תיק */
  const saveResume = useCallback((s: ResumeState) => {
    const sid = sessionIdRef.current
    const id = sid ?? (isGuestStudent() ? GUEST_RESUME_ID : null)
    if (!questId || !id) return
    saveResumeLocal(questId, { sessionId: id, ...s })
    if (sid && !doneRef.current) void saveProgress(sid, progressOf(s), false)
  }, [questId])

  const pause = useCallback(async (s: ResumeState): Promise<void> => {
    const sid = sessionIdRef.current
    const id = sid ?? (isGuestStudent() ? GUEST_RESUME_ID : null)
    if (questId && id) saveResumeLocal(questId, { sessionId: id, ...s })
    doneRef.current = true /* אחרי היציאה אין עוד פעימות מהמסך הזה */
    if (sid) await saveProgress(sid, progressOf(s), true)
  }, [questId])

  const complete = useCallback(async (analytics: GameAnalytics, totalScore: number, crystalsFull: number, finished: boolean): Promise<void> => {
    /* השיעור נגמר: אין יותר מקום להמשיך ממנו (גם לאורח, שאין לו session) */
    if (questId) clearResumeLocal(questId)
    const sid = sessionIdRef.current
    if (!sid) return
    const payload: CompletePayload = {
      gemPoints: analytics.gemPoints,
      gemPossible: analytics.gemPossible,
      finished,
      totalScore,
      crystalsFull,
      summary: { ...analytics.summary, crystalsEarned: crystalsFull, completed: true },
      challenges: analytics.challenges,
      sceneTimes: analytics.sceneTimes,
      /* 1B — מערכים נפרדים (לא מזינים כיול). clientEventId = session + מזהה מקומי → אידמפוטנטי ב-retry */
      answers: (analytics.answers ?? []).map((a) => ({
        clientEventId: `${sid}:${a.localId}`,
        sceneId: a.sceneId, itemIndex: a.itemIndex, puzzleType: a.puzzleType,
        selectedOptionId: a.selectedOptionId, selectedPosition: a.selectedPosition, correctPosition: a.correctPosition,
        displayedOrder: a.displayedOrder, isCorrect: a.isCorrect, attemptNo: a.attemptNo, responseMs: a.responseMs,
        outcome: a.outcome, interaction: a.interaction as Record<string, unknown> | null,
        ...(a.levelAtPlay != null ? { levelAtPlay: a.levelAtPlay, levelDimension: a.levelDimension ?? a.puzzleType } : {}),
      })),
      moralChoices: analytics.moralChoices ?? [],
      gateEvents: (analytics.gateEvents ?? []).map((g) => ({ type: g.type, sceneId: g.sceneId, payload: g.payload, clientTs: g.clientTs })),
    }
    void ANSWER_SCHEMA_VERSION /* גרסת הסכמה נקבעת בשרת (schema_version) */
    /* הגנה על ה-complete: גוף הבקשה מוגבל (2MB בשרת). אם הטלמטריה גדולה — מורידים קודם את פירוט
       האינטראקציה ואז את השורות, כדי שהכיול והאנליטיקה המסוכמת לעולם לא יאבדו בגללה. */
    try {
      if (JSON.stringify(payload).length > 1_500_000) {
        payload.answers = (payload.answers ?? []).map((a) => ({ ...a, interaction: null }))
        if (JSON.stringify(payload).length > 1_500_000) payload.answers = []
      }
    } catch { payload.answers = [] }
    doneRef.current = true /* אחרי ה-complete אין עוד פעימות (והשרת ממילא מתעלם מסשן שהושלם) */
    /* רקעי — לא ממתינים, לא חוסם את מסך הסיכום */
    await completeSession(sid, payload)
  }, [questId])

  return { ...state, saveResume, pause, complete, live: state.sessionId ? live : undefined }
}
