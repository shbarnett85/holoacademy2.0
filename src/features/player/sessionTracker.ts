/* תיעוד אנליטיקה — מודל מרוכז: אין שום קריאת רשת לתיעוד במהלך המשחק.
   start (בתחילה, לקבלת sessionId + resume) ו-complete (בסיום, שליחה אחת מרוכזת).
   הכל best-effort ולא חוסם את חווית המשחק; כשל בסיום נשמר ב-sessionStorage ומנוסה שוב. */

export interface ChallengeRecord {
  sceneId: string
  puzzleType: string
  difficulty: number | null
  correct: boolean
  attempts: number
  solveTimeMs: number | null
  shards: number
}

export interface SceneTime {
  sceneId: string
  /* הזמן ההיסטורי (לא משתנה — מזין את כיול הקריאה 60/80) */
  dwellMs: number
  /* 1B: ספירת מילים של השקופית (narrative + drHoloDialog) ושהייה "סגורה":
     עד scene_exit/סגירה (ולא עד האירוע האחרון), בניכוי זמן שהלשונית הייתה מוסתרת */
  wordCount?: number
  closedDwellMs?: number
  /* כלל אורך הטקסט לתלמיד: כמה עמודים הוצגו בסצנה, וזמן (ms) על כל עמוד */
  pages?: number
  pageMs?: number[]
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

export interface SessionStart {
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

const API = '/api/sessions'
const PENDING_KEY = 'holo_pending_complete'

function authFetch(path: string, opts: RequestInit = {}) {
  const token = sessionStorage.getItem('holo_token')
  return fetch(path, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts.headers ?? {}),
    },
  })
}

/* יצירה/resume של session בתחילת המשחק. null אם אין token או שהקריאה נכשלה (המשחק ימשיך ללא תיעוד). */
export async function startSession(questId: string, assignmentId?: string): Promise<SessionStart | null> {
  if (!sessionStorage.getItem('holo_token')) return null
  try {
    const res = await authFetch(`${API}/start`, {
      method: 'POST',
      body: JSON.stringify({ questId, ...(assignmentId ? { assignmentId } : {}) }),
    })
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

/* שליחה מרוכזת אחת בסיום. כשל → שמירה ב-sessionStorage ל-retry. מחזיר האם הצליח. */
export async function completeSession(sessionId: string, payload: CompletePayload): Promise<boolean> {
  try {
    const res = await authFetch(`${API}/${sessionId}/complete`, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
    if (!res.ok) throw new Error(String(res.status))
    clearPending(sessionId)
    return true
  } catch {
    /* לא מאבדים אנליטיקה של משחק שהושלם — נשמר ל-retry בכניסה הבאה */
    savePending(sessionId, payload)
    return false
  }
}

function savePending(sessionId: string, payload: CompletePayload) {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ sessionId, payload }))
  } catch {
    /* אחסון מלא / לא זמין — מתעלמים */
  }
}

function clearPending(sessionId: string) {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY)
    if (raw && (JSON.parse(raw) as { sessionId?: string }).sessionId === sessionId) {
      sessionStorage.removeItem(PENDING_KEY)
    }
  } catch {
    /* ignore */
  }
}

/* ניסיון חוזר לשליחת אנליטיקה של משחק שהושלם אך השליחה נכשלה — נקרא בטעינת הדף. */
export async function retryPendingComplete(): Promise<void> {
  let pending: { sessionId: string; payload: CompletePayload } | null = null
  try {
    const raw = sessionStorage.getItem(PENDING_KEY)
    if (raw) pending = JSON.parse(raw) as { sessionId: string; payload: CompletePayload }
  } catch {
    return
  }
  if (!pending?.sessionId) return
  await completeSession(pending.sessionId, pending.payload)
}

/* ── שמירת המקום (resume) — מקומית, ללא קריאת רשת במהלך המשחק ──
   נשמרת בכל מעבר עמוד, וביציאה מאמצע שיעור (לבקשת המשתמש: יציאה באמצע לא סוגרת את השיעור; בבית של התלמיד הפורטל
   של השיעור אומר "המשך", והשיגור מוביל ישר לעמוד שבו התלמיד עצר). תלמיד עם חשבון: localStorage, כדי שהמקום יישאר
   גם אחרי סגירת הלשונית (תקף רק ל-session שהשרת מחזיר, כך שאין דליפה בין תלמידים באותו מחשב). תלמיד אורח: sessionStorage
   של הלשונית בלבד, כמו שאר ההתקדמות שלו, ונמחק ביציאה מהאורח (guestStudent.ts). */

export interface LocalResume {
  sessionId: string
  currentSceneId: string
  inventory: unknown[]
  visitedScenes: unknown[]
  crystals: number
  /* טלמטריית תשובות (1B) — כדי שלא תאבד ברענון */
  telemetry?: unknown
  /* מילוי הקריסטלים (כולל חלקי) — נשמר כדי ש-resume לא יאפס את ההתקדמות */
  challengeResults?: unknown[]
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
  const r = readResume(storeFor(sessionId), questId) ?? (sessionId === GUEST_RESUME_ID ? null : readResume(sessionStorage, questId))
  return r && r.sessionId === sessionId ? r : null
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
export async function saveProgress(sessionId: string, p: { currentSceneId: string; inventory: unknown[]; visitedScenes: unknown[]; crystals: number }, keepalive = false): Promise<void> {
  try {
    await authFetch(`${API}/${encodeURIComponent(sessionId)}/progress`, { method: 'PATCH', body: JSON.stringify(p), keepalive })
  } catch { /* ignore */ }
}
