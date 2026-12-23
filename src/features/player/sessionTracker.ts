import type { TelemetrySnapshot } from '../../shared/lib/answerTelemetry'
import type { ChallengeRecord, SceneTime, ChallengeResult } from '../../shared/lib/sessionProgress'
export type { ChallengeRecord, SceneTime } from '../../shared/lib/sessionProgress'

export interface ProgressDetails {
  revision?: number
  challengeResults?: ChallengeResult[]
  sceneTimes?: SceneTime[]
  telemetry?: TelemetrySnapshot
}

export interface AnalyticsSummary {
  totalChallenges: number
  correctChallenges: number
  successRate: number /* 0..1 */
  avgSceneMs: number
  scenesVisited: number
  crystalsEarned: number
  completed: boolean
  durationMs: number
}

/* שורת answers כפי שנשלחת (השרת מוסיף student/class/subject/variant) */
export interface AnswerWire {
  clientEventId: string
  sceneId: string
  itemIndex: number
  puzzleType: string
  selectedOptionId: string | null
  selectedPosition: number | null
  correctPosition: number | null
  displayedOrder: string[] | null
  isCorrect: boolean
  attemptNo: number
  responseMs: number | null
  outcome: 'correct' | 'wrong' | 'timeout' | 'gave_up' | 'closed'
  interaction: Record<string, unknown> | null
  /* הרמה שבה שוחק האתגר בפועל + הממד (סוג האתגר) — לסיכום שיעור; חסר = השרת גוזר מה-game_data */
  levelAtPlay?: number | null
  levelDimension?: string | null
}

/* האובייקט התמציתי שנשלח פעם אחת ב-complete */
export interface CompletePayload {
  totalScore: number
  crystalsFull: number
  summary: AnalyticsSummary
  challenges: ChallengeRecord[]
  sceneTimes: SceneTime[]
  /* 1B — מערך נפרד מ-challenges (שמזין כיול ומוגבל ל-100): מבחן סיכום מכפיל שורות */
  answers?: AnswerWire[]
  moralChoices?: { sceneId: string; optionId: string }[]
  gateEvents?: { type: string; sceneId: string | null; payload: Record<string, unknown>; clientTs: number }[]
  /* שכבת המשחק. finished=false: יציאה באמצע, לא נספרת כמשחק לגבישים */
  gemPoints?: number
  gemPossible?: number
  finished?: boolean
}

export interface SessionStart extends ProgressDetails {
  sessionId: string
  resumed: boolean
  currentSceneId: string | null
  inventory: unknown[]
  visitedScenes: unknown[]
  crystals: number
  variantGameData?: unknown
  /* עוצמת האפקטים שהמורה בחר/ה לכיתה */
  effectsLevel?: string
  isReplay?: boolean
}

import { getStudentToken } from '../../shared/lib/studentSession'

const API = '/api/sessions'
const PENDING_KEY = 'holo_pending_complete'
const PENDING_QUEUE_KEY = 'holo_pending_complete_queue'
const MAX_PENDING_QUEUE = 10

function authFetch(path: string, opts: RequestInit = {}) {
  const token = getStudentToken()
  return fetch(path, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts.headers ?? {}),
    },
  })
}

async function fetchWithRetry(path: string, opts: RequestInit, delaysMs: number[]): Promise<Response> {
  let lastErr: unknown
  for (let i = 0; i <= delaysMs.length; i++) {
    try {
      const res = await authFetch(path, opts)
      if (res.ok || (res.status >= 400 && res.status < 500)) return res
      lastErr = new Error(String(res.status))
    } catch (err) {
      lastErr = err
    }
    if (i < delaysMs.length) await new Promise((r) => setTimeout(r, delaysMs[i]))
  }
  throw lastErr instanceof Error ? lastErr : new Error('network error')
}

/* יצירה/resume של session בתחילת המשחק (עם ניסיון חוזר קצר בתקלת רשת/5xx). null אם אין token או שהקריאה נכשלה. */
export async function startSession(questId: string, assignmentId?: string): Promise<SessionStart | null> {
  if (!getStudentToken()) return null
  try {
    const res = await fetchWithRetry(
      `${API}/start`,
      {
        method: 'POST',
        body: JSON.stringify({ questId, ...(assignmentId ? { assignmentId } : {}) }),
      },
      [350, 1000],
    )
    if (!res.ok) return null
    return (await res.json()) as SessionStart
  } catch {
    return null
  }
}

/* "תצוגה חיה" של המורה: פעימה / סוף אתגר. best-effort לגמרי — כשל, חוסר רשת או שרת ישן לא משפיעים על המשחק. keepalive כדי שיעבור גם בסגירת לשונית */
export interface LiveReport {
  sceneId: string
  inPuzzle: boolean
  mistakes: number
  event?: 'beat' | 'challenge_end'
  outcome?: 'correct' | 'wrong' | 'timeout' | 'gave_up' | 'closed'
}
export async function reportLive(sessionId: string, r: LiveReport): Promise<void> {
  try {
    await authFetch(`${API}/${encodeURIComponent(sessionId)}/live`, { method: 'POST', body: JSON.stringify(r), keepalive: true })
  } catch { /* ignore */ }
}

/* שליחה מרוכזת אחת בסיום (עם retry והשהיה). כשל → נשמר בתור עמיד ב-localStorage לשליחה כשהרשת חוזרת. */
export async function completeSession(sessionId: string, payload: CompletePayload): Promise<boolean> {
  try {
    const res = await fetchWithRetry(
      `${API}/${encodeURIComponent(sessionId)}/complete`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      [500, 1500],
    )
    if (!res.ok) throw new Error(String(res.status))
    clearPending(sessionId)
    return true
  } catch {
    /* לא מאבדים אנליטיקה של משחק שהושלם — נשמר בתור עמיד ל-retry כשהרשת חוזרת / בכניסה הבאה */
    savePending(sessionId, payload)
    return false
  }
}

interface PendingEntry { sessionId: string; payload: CompletePayload }

function readPendingQueue(): PendingEntry[] {
  const out: PendingEntry[] = []
  const seen = new Set<string>()
  const push = (item: unknown) => {
    if (!item || typeof item !== 'object') return
    const { sessionId, payload } = item as { sessionId?: unknown; payload?: unknown }
    if (typeof sessionId === 'string' && sessionId && payload && typeof payload === 'object' && !seen.has(sessionId)) {
      seen.add(sessionId)
      out.push({ sessionId, payload: payload as CompletePayload })
    }
  }
  try {
    const raw = localStorage.getItem(PENDING_QUEUE_KEY)
    if (raw) {
      const arr = JSON.parse(raw) as unknown
      if (Array.isArray(arr)) arr.forEach(push)
    }
  } catch { /* ignore */ }
  /* תאימות לאחור לפריט בודד ישן ב-sessionStorage */
  try {
    const legacy = sessionStorage.getItem(PENDING_KEY)
    if (legacy) push(JSON.parse(legacy))
  } catch { /* ignore */ }
  return out
}

function writePendingQueue(queue: PendingEntry[]) {
  try {
    if (queue.length === 0) localStorage.removeItem(PENDING_QUEUE_KEY)
    else localStorage.setItem(PENDING_QUEUE_KEY, JSON.stringify(queue.slice(-MAX_PENDING_QUEUE)))
  } catch { /* אחסון מלא / לא זמין */ }
}

function savePending(sessionId: string, payload: CompletePayload) {
  const next = readPendingQueue().filter((x) => x.sessionId !== sessionId)
  next.push({ sessionId, payload })
  writePendingQueue(next)
}

function clearPending(sessionId: string) {
  writePendingQueue(readPendingQueue().filter((x) => x.sessionId !== sessionId))
  try {
    const raw = sessionStorage.getItem(PENDING_KEY)
    if (raw && (JSON.parse(raw) as { sessionId?: string }).sessionId === sessionId) {
      sessionStorage.removeItem(PENDING_KEY)
    }
  } catch { /* ignore */ }
}

/* ניסיון חוזר לשליחת אנליטיקה מהתור העמיד — נקרא בטעינת הדף וברגע שהרשת חוזרת (online). */
let flushingQueue = false
export async function retryPendingComplete(): Promise<void> {
  if (flushingQueue || !getStudentToken()) return
  const queue = readPendingQueue()
  if (queue.length === 0) return
  flushingQueue = true
  try {
    for (const item of queue) {
      await completeSession(item.sessionId, item.payload)
    }
  } finally {
    flushingQueue = false
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { void retryPendingComplete() })
}

/* ── שמירת המקום (resume) — מקומית, ללא קריאת רשת במהלך המשחק ──
   נשמרת בכל מעבר עמוד, וביציאה מאמצע שיעור (לבקשת המשתמש: יציאה באמצע לא סוגרת את השיעור; בבית של התלמיד הפורטל
   של השיעור אומר "המשך", והשיגור מוביל ישר לעמוד שבו התלמיד עצר). תלמיד עם חשבון: localStorage, כדי שהמקום יישאר
   גם אחרי סגירת הלשונית (תקף רק ל-session שהשרת מחזיר, כך שאין דליפה בין תלמידים באותו מחשב). תלמיד אורח: sessionStorage
   של הלשונית בלבד, כמו שאר ההתקדמות שלו, ונמחק ביציאה מהאורח (guestStudent.ts). */

export interface LocalResume extends ProgressDetails {
  pendingChoice?: import('./pendingChoice').PendingChoice
  sessionId: string
  currentSceneId: string
  inventory: unknown[]
  visitedScenes: unknown[]
  crystals: number
  /* לבית של התלמיד: מספר העמוד בספר, התמונה שלו, והאם זה עדיין מסך הפתיחה (שם אין מה "להמשיך") */
  page?: number | null
  imageUrl?: string | null
  atOpening?: boolean
}

/* "ה-session" של תלמיד אורח: אין לו session בשרת, והמקום נשמר רק בלשונית */
export const GUEST_RESUME_ID = 'guest'
const RESUME_PREFIX = 'holo_resume_'
const resumeKey = (questId: string) => `${RESUME_PREFIX}${questId}`
const storeFor = (sessionId: string): Storage | null => {
  try { return sessionId === GUEST_RESUME_ID ? sessionStorage : localStorage } catch { return null }
}

export function saveResumeLocal(questId: string, state: LocalResume) {
  try {
    storeFor(state.sessionId)?.setItem(resumeKey(questId), JSON.stringify(state))
  } catch {
    /* אחסון מלא / לא זמין — המקום פשוט לא נשמר */
  }
}

function readResume(store: Storage | null, questId: string): LocalResume | null {
  try {
    const raw = store?.getItem(resumeKey(questId))
    return raw ? (JSON.parse(raw) as LocalResume) : null
  } catch {
    return null
  }
}

export function loadResumeLocal(questId: string, sessionId: string): LocalResume | null {
  /* תקף רק לאותו session שהשרת החזיר. sessionStorage: שמירות מגרסה קודמת (לפני המעבר ל-localStorage) */
  const r = readResume(storeFor(sessionId), questId) ?? (sessionId === GUEST_RESUME_ID ? null : readResume(storeFor(GUEST_RESUME_ID), questId))
  return r && r.sessionId === sessionId ? r : null
}

/* Use the same revision in the portal and in the player. Prefer local data
   on a tie, since it also contains full interaction details. */
export function latestResume(questId: string, session: SessionStart) {
  const local = loadResumeLocal(questId, session.sessionId)
  const remote = session.resumed && session.currentSceneId ? { ...session, currentSceneId: session.currentSceneId } : null
  if (!remote || (local && (local.revision ?? 0) >= (remote.revision ?? 0))) return local
  return remote
}

/* המקום השמור של תלמיד אורח בשיעור, אם יש (לבית של התלמיד) */
export function guestResume(questId: string): LocalResume | null {
  return loadResumeLocal(questId, GUEST_RESUME_ID)
}

export function clearResumeLocal(questId: string) {
  for (const s of [() => localStorage, () => sessionStorage]) {
    try { s().removeItem(resumeKey(questId)) } catch { /* ignore */ }
  }
}

/* יציאה מאמצע שיעור: המקום נשמר גם בשרת (sessions.current_scene_id ועוד), כדי שהבית של התלמיד יציג "המשך" בעמוד
   הנכון, וכדי שגם במחשב אחר השיעור ימשיך מאותו עמוד. נשמר גם בכל מעבר עמוד. best-effort: כשל לא משפיע על המשחק.
   keepalive (ביציאה): עובר גם בניווט ובסגירת הלשונית */
export async function saveProgress(sessionId: string, p: Omit<LocalResume, 'sessionId'>, keepalive = false): Promise<void> {
  try {
    const body = JSON.stringify(p)
    // keepalive has a small body limit. The normal request still works on an in-app exit.
    await authFetch(`${API}/${encodeURIComponent(sessionId)}/progress`, {
      method: 'PATCH', body, keepalive: keepalive && new Blob([body]).size < 60_000,
    })
  } catch { /* ignore */ }
}
