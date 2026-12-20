import { analyzeReachability, type ReachableSceneLike } from '../../../src/shared/lib/branchRules.js'
import { Router } from 'express'
import type { Request } from 'express'
import { z } from 'zod'
import { supabaseAdmin } from '../lib/supabase.js'
import { AppError } from '../middleware/errors.js'
import { requireStudent } from '../middleware/studentAuth.js'
import { warn } from '../lib/log.js'
import { questSubjectOut } from '../lib/subjects.js'
import { recalibrateProfile, ensureSubjectLevels } from '../lib/profileCalibration.js'
import { hasSessionProgress, hasSessionLive, hasSessionCrystals, hasProgressSnapshots, hasQuestSubject, hasQuestVariants, hasQuestSubjectId, hasSubjectLevels, hasAssignmentDueAt, hasQuestGrade, hasQuestThumb, hasSessionGems, hasClassEffects } from '../lib/activeColumn.js'
import { THUMB_COLUMNS, thumbsFor } from '../lib/lessonThumbStore.js'
import { lessonGradeRange } from '../../../src/shared/lib/lessonGrade.js'
import { lessonState, isLate } from '../../../src/shared/lib/lessonState.js'
import { challengeRecord, challengeSummary, firstByScene, visitSummary } from '../../../src/shared/lib/sessionProgress.js'
import { GATE_EVENT_TYPES, MAX_ANSWER_ROWS, MAX_GATE_EVENTS } from '../../../src/shared/lib/answerTelemetry.js'
import { perTypeFromChallenges } from '../../../src/shared/lib/difficultyCalibration.js'
import { answerWire, parseAnswers, parseMoral, parseGateEvents, toGateEventRow, writeAnswerTelemetry } from '../lib/answerWriter.js'
import { effectLevelOf, GEM_TOTAL, wholeGems } from '../../../src/shared/lib/gemModel.js'
import { classGemsFor, classGemsForLessons } from '../lib/classGems.js'
import { bookmarkPage, latestOpenReading, readingSceneId, resumePoint } from '../../../src/shared/lib/bookPages.js'

/* כל המסלולים דורשים תלמיד מחובר; תלמיד יכול לכתוב/לקרוא רק את ה-session שלו. */
export const sessionsRouter = Router()
sessionsRouter.use(requireStudent)

/* GET /api/sessions/assigned — הדמיות המוקצות לכיתת התלמיד */
sessionsRouter.get('/assigned', async (req, res, next) => {
  try {
    const classId = req.student!.classId
    if (!classId) return res.json({ quests: [] })

    const withDue = await hasAssignmentDueAt()
    const { data: asgData, error: asgErr } = await supabaseAdmin
      .from('assignments')
      .select(withDue ? 'quest_id, created_at, due_at' : 'quest_id, created_at')
      .eq('class_id', classId)
    if (asgErr) throw new AppError(500, asgErr.message)

    type AsgRow = { quest_id: string; created_at: string; due_at?: string | null }
    const asgRows = (asgData ?? []) as unknown as AsgRow[]
    const questIds = [...new Set(asgRows.map((r) => r.quest_id))]
    if (questIds.length === 0) { res.json({ quests: [] }); return }

    /* מיפוי quest_id → ההקצאה האחרונה (מועד השליחה ומועד ההגשה שלה) */
    const latestAsg = new Map<string, AsgRow>()
    for (const r of asgRows) { const cur = latestAsg.get(r.quest_id); if (!cur || r.created_at > cur.created_at) latestAsg.set(r.quest_id, r) }
    const assignedAtMap = new Map([...latestAsg].map(([id, r]) => [id, r.created_at]))

    const [withGrade, withThumb, withGems, withLive] = await Promise.all([hasQuestGrade(), hasQuestThumb(), hasSessionGems(), hasSessionLive()])
    const [questResult, sessionResult] = await Promise.all([
      supabaseAdmin.from('quests').select('id, title, game_data, art_style, created_by, difficulty_settings' + (withGrade ? ', grade_min, grade_max' : '') + (withThumb ? ', ' + THUMB_COLUMNS : '')).in('id', questIds),
      supabaseAdmin.from('sessions')
        .select('quest_id, completed_at, started_at, current_scene_id, crystals, total_score, max_score' + (withGems ? ', gems' : '') + (withLive ? ', live, last_seen_at' : ''))
        .eq('user_id', req.student!.userId)
        .in('quest_id', questIds),
    ])

    if (questResult.error) throw new AppError(500, questResult.error.message)

    type Scene = { id: string; imageUrl?: string | null }
    type GameData = { scenes?: Scene[]; entrySceneId?: string; reviewOf?: unknown }
    type QuestRow = { id: string; title: string; game_data: GameData; art_style?: string; created_by?: string | null; difficulty_settings?: unknown; grade_min?: number | null; grade_max?: number | null; thumb_url?: string | null; thumb_src?: string | null }
    /* תמונה ממוזערת שמורה (נוצרת ברקע לשיעור שעוד אין לו) */
    const questRows = (questResult.data ?? []) as unknown as QuestRow[]
    const thumbs = await thumbsFor(questRows)

    /* שמות מורים לפי created_by */
    const teacherIds = [...new Set(questRows.map((q) => q.created_by).filter(Boolean))] as string[]
    const teacherMap = new Map<string, string>()
    if (teacherIds.length > 0) {
      const { data: teachers } = await supabaseAdmin.from('users').select('id, name').in('id', teacherIds)
      for (const t of (teachers ?? []) as { id: string; name: string }[]) teacherMap.set(t.id, t.name)
    }

    /* subject — שאילתה נפרדת, דיפנסיבית */
    const subjectMap = new Map<string, string>()
    const subjectCodeMap = new Map<string, string>()
    if (await hasQuestSubject()) {
      const withId = await hasQuestSubjectId()
      const { data: subjectRows } = await supabaseAdmin.from('quests').select(withId ? 'id, subject, subject_id' : 'id, subject').in('id', questIds)
      for (const r of (subjectRows ?? []) as unknown as { id: string; subject?: string | null; subject_id?: string | null }[]) {
        const out = await questSubjectOut({ subject: withId ? undefined : r.subject, subject_id: withId ? (r.subject_id ?? null) : undefined })
        if (out.subject) subjectMap.set(r.id, out.subject)
        if (out.subjectCode) subjectCodeMap.set(r.id, out.subjectCode)
      }
    }

    /* מיפוי quest_id → מצב session הטוב ביותר */
    type SessionRow = { quest_id: string; completed_at: string | null; started_at?: string | null; current_scene_id?: string | null; crystals?: number | null; total_score?: number | null; max_score?: number | null; gems?: number | null; live?: { sceneId?: unknown } | null; last_seen_at?: string | null }
    const sessionsByQuest = new Map<string, SessionRow[]>()
    for (const s of (sessionResult.data ?? []) as unknown as SessionRow[]) {
      const arr = sessionsByQuest.get(s.quest_id) ?? []
      arr.push(s)
      sessionsByQuest.set(s.quest_id, arr)
    }

    const dueAtOf = (questId: string): string | null => latestAsg.get(questId)?.due_at ?? null
    /* המסע: השיעורים שכל הכיתה סגרה בהם את הסיפור (סימון משותף). נכשל — פשוט בלי הסימון */
    const closedLessons = withGems ? await classGemsForLessons(classId, questIds).catch(() => new Set<string>()) : new Set<string>()
    const quests = questRows.map((q) => {
      const gd = q.game_data as GameData
      const entryScene = gd?.scenes?.find((s) => s.id === gd.entrySceneId) ?? gd?.scenes?.[0]

      const sessions = sessionsByQuest.get(q.id) ?? []
      const completedSession = sessions
        .filter((s) => s.completed_at)
        .sort((a, b) => (b.gems ?? b.crystals ?? 0) - (a.gems ?? a.crystals ?? 0))[0] ?? null
      /* "באיחור" = ההשלמה הראשונה של התלמיד הייתה אחרי מועד ההגשה (isLate — פונקציה אחת) */
      const firstDone = sessions.filter((s) => s.completed_at).sort((a, b) => String(a.completed_at).localeCompare(String(b.completed_at)))[0] ?? null
      /* קריאה פתוחה שעדיין במסך הפתיחה (נכנסו ויצאו בלי להתחיל) אינה "באמצע": השיעור לא התחיל */
      const open = latestOpenReading(sessions)
      const openAt = open ? readingSceneId(open) : null
      const openStarted = !!open && !(openAt && openAt === gd?.entrySceneId)
      const sessionStatus = completedSession ? 'completed'
        : openStarted ? 'in_progress'
        : null

      return {
        id: q.id,
        title: q.title,
        sceneCount: gd?.scenes?.length ?? 0,
        isReview: !!gd?.reviewOf,
        artStyle: q.art_style,
        subject: subjectMap.get(q.id) ?? null,
        subjectCode: subjectCodeMap.get(q.id) ?? null,
        teacherName: q.created_by ? (teacherMap.get(q.created_by) ?? null) : null,
        assignedAt: assignedAtMap.get(q.id) ?? null,
        entryImageUrl: entryScene?.imageUrl ?? null,
        thumbUrl: thumbs.get(q.id) ?? null,
        /* תגית השכבות בכרטיס */
        ...(lessonGradeRange(q) ?? { gradeMin: null, gradeMax: null }),
        /* מועד ההגשה של ההקצאה האחרונה + מצב השיעור מפונקציית המצב היחידה (open/ended; אין "פעיל עכשיו" ברשימת התלמיד) */
        dueAt: dueAtOf(q.id),
        state: lessonState({ now: Date.now(), dueAt: dueAtOf(q.id) }),
        late: isLate(firstDone?.completed_at, dueAtOf(q.id)),
        sessionStatus,
        crystals: completedSession?.crystals ?? null,
        /* הגבישים של המשחק הטוב ביותר — המסע והכרטיס. שיעור שנעצר באמצע: בלי גבישים */
        gems: completedSession ? (completedSession.gems ?? null) : null,
        classClosed: closedLessons.has(q.id),
        maxScore: completedSession?.max_score ?? null,
        /* הסימנייה במדף הספרים: העמוד שבו נעצרה הקריאה הפתוחה (מהדופק החי). רק לשיעור שנמצא בקריאה */
        bookmarkPage: sessionStatus === 'in_progress' ? bookmarkPage(gd?.scenes, sessions) : null,
        /* המקום השמור של קריאה פתוחה שעברה את מסך הפתיחה: הפורטל אומר "המשך", והשיגור ממשיך משם. גם במשחק חוזר של שיעור
           שהושלם (המצב נשאר "הושלם", והגבישים של המשחק הטוב ביותר) */
        resume: (() => { const r = resumePoint(gd?.scenes, gd?.entrySceneId, sessions); return r ? { page: r.page, imageUrl: r.imageUrl } : null })(),
      }
    })

    res.json({ quests })
  } catch (err) { next(err) }
})

/* ה-event types התקפים (תואם enum public.event_type ב-DB) */
const EVENT_TYPES = [
  'scene_enter', 'scene_exit', 'choice_made', 'puzzle_attempt',
  'puzzle_solved', 'puzzle_failed', 'item_collected', 'item_used',
  'item_used_wrong', 'session_completed',
] as const

/* ודא שה-session שייך לתלמיד המחובר */
async function loadOwnSession(req: Request, sessionId: string, withProgress = false) {
  const withGems = await hasSessionGems()
  const { data, error } = await supabaseAdmin
    .from('sessions')
    .select('id, user_id, quest_id, completed_at' + (withGems ? ', is_replay' : '') + (withProgress ? ', resume_state' : ''))
    .eq('id', sessionId)
    .single()
  const row = data as unknown as { id: string; user_id: string; quest_id: string; completed_at: string | null; is_replay?: boolean; resume_state?: unknown } | null
  if (error || !row) throw new AppError(404, 'session לא נמצא')
  if (row.user_id !== req.student!.userId) throw new AppError(403, 'אין גישה ל-session זה')
  return row
}

/* עוצמת האפקטים של הכיתה של התלמיד/ה. בלי כיתה/בלי עמודה — בינוני */
async function effectsLevelOfClass(classId: string | null | undefined) {
  if (!classId || !(await hasClassEffects())) return effectLevelOf(null)
  const { data } = await supabaseAdmin.from('classes').select('effects_level').eq('id', classId).maybeSingle()
  return effectLevelOf((data as { effects_level?: string | null } | null)?.effects_level)
}

/* ספירת אתגרים בהדמיה — לקביעת max_score */
function reachableChallenges(gameData: unknown): Set<string> | undefined {
  const data = gameData as { entrySceneId?: string; scenes?: (ReachableSceneLike & { puzzle?: unknown })[] } | null
  if (!Array.isArray(data?.scenes)) return undefined
  const { reachable } = analyzeReachability({ entrySceneId: data.entrySceneId ?? '', scenes: data.scenes })
  return new Set(data.scenes.filter(s => s.puzzle && reachable.has(s.id)).map(s => s.id))
}

/* טעינת וריאציה מותאמת-תלמיד (אם קיימת וטבלת quest_variants קיימת) */
async function loadVariantGameData(questId: string, userId: string): Promise<unknown> {
  if (!(await hasQuestVariants())) return null
  const { data } = await supabaseAdmin
    .from('quest_variants').select('game_data').eq('quest_id', questId).eq('student_id', userId).maybeSingle()
  return (data as { game_data?: unknown } | null)?.game_data ?? null
}

/* ── POST /api/sessions/start — יצירה או resume של session פתוח ── */
const startSchema = z.object({ questId: z.string().uuid(), assignmentId: z.string().uuid().optional() })

sessionsRouter.post('/start', async (req, res, next) => {
  try {
    const parsed = startSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'בקשה לא תקינה')
    const { questId, assignmentId } = parsed.data
    const userId = req.student!.userId
    const withCrystals = await hasSessionCrystals()
    const withGems = await hasSessionGems()
    const effectsLevel = await effectsLevelOfClass(req.student!.classId)

    /* resume — session פתוח (ללא completed_at) לאותו תלמיד+הדמיה */
    const { data: open } = await supabaseAdmin
      .from('sessions')
      .select('*')
      .eq('user_id', userId)
      .eq('quest_id', questId)
      .is('completed_at', null)
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (open) {
      const o = open as unknown as Record<string, unknown>
      const variantGameData = await loadVariantGameData(questId, userId)
      res.json({
        sessionId: o.id, resumed: true,
        currentSceneId: o.current_scene_id ?? null,
        ...resumeDetails(o.resume_state),
        inventory: o.inventory ?? [],
        visitedScenes: o.visited_scenes ?? [],
        crystals: withCrystals ? (o.crystals ?? 0) : 0,
        variantGameData, effectsLevel,
        isReplay: o.is_replay === true,
      })
      return
    }

    /* משחק חוזר = כבר יש לתלמיד/ה משחק שהגיע לסוף באותו שיעור (gems נכתב רק למשחק כזה; יציאה באמצע לא נספרת).
       לא נכנס לאנליטיקה, לכיול ולזיהוי הדפוסים — משפר רק את שכבת המשחק. */
    let isReplay = false
    if (withGems) {
      const { data: done } = await supabaseAdmin.from('sessions').select('id').eq('user_id', userId).eq('quest_id', questId).not('gems', 'is', null).limit(1)
      isReplay = (done ?? []).length > 0
    }

    /* max_score לפי מספר האתגרים בהדמיה */
    const { data: quest } = await supabaseAdmin.from('quests').select((await hasQuestSubjectId()) ? 'game_data, subject_id' : 'game_data').eq('id', questId).single()
    const variantGameData = await loadVariantGameData(questId, userId)
    const maxScore = reachableChallenges(variantGameData ?? (quest as { game_data?: unknown } | null)?.game_data)?.size ?? 0
    /* מקצוע חדש לתלמיד = פרופיל חדש ברמת הפתיחה (trigger='seed' ביומן הרמות) — לא מועתק מהגלובלי */
    const startSubjectId = (quest as { subject_id?: string | null } | null)?.subject_id ?? null
    if (startSubjectId && (await hasSubjectLevels())) {
      try { await ensureSubjectLevels(userId, req.student!.classId ?? null, startSubjectId) } catch { /* best-effort */ }
    }

    const payload: Record<string, unknown> = {
      user_id: userId, quest_id: questId, started_at: new Date().toISOString(),
      max_score: maxScore, total_score: 0, visited_scenes: [], inventory: [],
    }
    if (assignmentId) payload.assignment_id = assignmentId
    if (withCrystals) payload.crystals = 0
    if (withGems) payload.is_replay = isReplay

    const { data: created, error } = await supabaseAdmin.from('sessions').insert(payload).select('id').single()
    if (error || !created) throw new AppError(500, 'יצירת session נכשלה: ' + (error?.message ?? ''))
    res.status(201).json({ sessionId: created.id, resumed: false, currentSceneId: null, inventory: [], visitedScenes: [], crystals: 0, variantGameData, effectsLevel, isReplay })
  } catch (err) {
    next(err)
  }
})

/* ── POST /api/sessions/:id/event — כתיבת event(ים), בודד או באצווה ── */
const eventSchema = z.object({
  type: z.enum(EVENT_TYPES),
  sceneId: z.string().optional().nullable(),
  payload: z.record(z.string(), z.unknown()).optional(),
})
const eventBodySchema = z.union([
  z.object({ events: z.array(eventSchema).min(1).max(200) }),
  eventSchema, /* גם event בודד נתמך */
])

sessionsRouter.post('/:id/event', async (req, res, next) => {
  try {
    const session = await loadOwnSession(req, req.params.id)
    const parsed = eventBodySchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'בקשת event לא תקינה: ' + parsed.error.message)
    const events = 'events' in parsed.data ? parsed.data.events : [parsed.data]

    const rows = events.map((e) => ({
      session_id: session.id,
      user_id: session.user_id,
      quest_id: session.quest_id,
      type: e.type,
      scene_id: e.sceneId ?? null,
      payload: e.payload ?? {},
    }))
    const { error } = await supabaseAdmin.from('events').insert(rows)
    if (error) throw new AppError(500, 'כתיבת events נכשלה: ' + error.message)
    res.json({ ok: true, count: rows.length })
  } catch (err) {
    next(err)
  }
})

/* ── PATCH /api/sessions/:id/progress — שמירת מצב ביניים (resume) ── */
export const sceneTimeSchema = z.object({
  sceneId: z.string(),
  dwellMs: z.number().nonnegative(),
  /* 1B — שדות טלמטריה: פגומים לא מפילים את ה-complete (catch → undefined) */
  wordCount: z.number().int().min(0).max(20000).optional().catch(undefined),
  closedDwellMs: z.number().min(0).max(86_400_000).optional().catch(undefined),
  /* כלל אורך הטקסט לתלמיד: מספר עמודי הטקסט שהוצגו + זמן על כל עמוד (פגום → נזרק, לא מפיל) */
  pages: z.number().int().min(1).max(50).optional().catch(undefined),
  pageMs: z.array(z.number().min(0).max(86_400_000)).max(50).optional().catch(undefined),
})

/* Only compact answer rows are resumable on another device. Raw interaction
   traces and anonymous moral choices must not be attached to the student. */
const checkpoint = z.object({
  revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  challengeResults: z.array(z.object({
    sceneId: z.string().min(1).max(120), sceneTitle: z.string().max(2000),
    puzzleType: z.string().min(1).max(40), difficulty: z.number().nullable().optional(),
    correct: z.boolean(), score: z.number().min(0).max(1),
    gemPoints: z.number().min(0).max(1).optional(), solveTimeMs: z.number().nonnegative().nullable().optional(),
  })).max(100).transform(firstByScene),
  sceneTimes: z.array(sceneTimeSchema).max(200),
  telemetry: z.object({
    answers: z.array(answerWire.omit({ clientEventId: true }).extend({
      localId: z.string().min(1).max(180), interaction: z.null().catch(null),
    }).nullable().catch(null)).max(MAX_ANSWER_ROWS).transform(rows => rows.filter(r => r !== null).filter(r => r.puzzleType !== 'moralDilemma')),
    seqs: z.record(z.string().max(120), z.number().int().nonnegative()),
    gate: z.array(z.object({
      type: z.enum(GATE_EVENT_TYPES), sceneId: z.string().max(120).nullable(), clientTs: z.number(),
      payload: z.object({ itemId: z.string().optional(), sceneId: z.string().optional(), choiceId: z.string().optional(), blocked: z.boolean().optional() }),
    })).max(MAX_GATE_EVENTS),
  }).optional().catch(undefined),
})

function resumeDetails(raw: unknown) {
  const saved = checkpoint.safeParse(raw)
  return saved.success ? saved.data : undefined
}

const progressSchema = z.object({
  currentSceneId: z.string().optional(),
  inventory: z.array(z.unknown()).optional(),
  visitedScenes: z.array(z.unknown()).optional(),
  crystals: z.number().int().min(0).optional(),
})

sessionsRouter.patch('/:id/progress', async (req, res, next) => {
  try {
    const session = await loadOwnSession(req, req.params.id)
    if (session.completed_at) { res.json({ ok: true }); return }
    const parsed = progressSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'בקשה לא תקינה')
    const patch: Record<string, unknown> = {}
    if (parsed.data.currentSceneId !== undefined) patch.current_scene_id = parsed.data.currentSceneId
    if (parsed.data.inventory !== undefined) patch.inventory = parsed.data.inventory
    if (parsed.data.visitedScenes !== undefined) patch.visited_scenes = parsed.data.visitedScenes
    if (parsed.data.crystals !== undefined && (await hasSessionCrystals())) patch.crystals = parsed.data.crystals
    if (Object.keys(patch).length === 0) { res.json({ ok: true }); return }
    const withProgress = await hasSessionProgress()
    const saved = withProgress && req.body.revision !== undefined ? resumeDetails(req.body) : undefined
    if (withProgress && req.body.revision !== undefined && !saved) throw new AppError(400, 'שמירת משחק לא תקינה')
    if (saved) {
      patch.resume_state = saved
      patch.resume_revision = saved.revision
    }
    // Test the version and completion status on the write, even for a late in-flight PATCH.
    let update = supabaseAdmin.from('sessions').update(patch).eq('id', session.id).is('completed_at', null)
    if (withProgress) update = saved ? update.lt('resume_revision', saved.revision) : update.eq('resume_revision', 0)
    const { error } = await update
    if (error) throw new AppError(500, 'שמירת ההתקדמות נכשלה: ' + error.message)
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
})

/* ── POST /api/sessions/:id/live — "תצוגה חיה" של המורה (סיכום שיעור) ──
   הקליינט שולח פעימה כל LIVE_RULES.heartbeatMs וגם בסוף כל אתגר: באיזו סצנה התלמיד/ה, האם בתוך אתגר, וכמה טעויות ברצף בו.
   נשמר ב-sessions.last_seen_at + sessions.live (migrations/lesson_summary_data.sql). best-effort: כשל כאן לעולם לא משפיע על המשחק.
   progressAt = מעבר סצנה או סיום אתגר — לכלל "נתקע" (3 דקות בלי התקדמות). סשן שהושלם / מסד בלי העמודות → 204 בלי כלום. */
const liveSchema = z.object({
  sceneId: z.string().min(1).max(120),
  inPuzzle: z.boolean(),
  mistakes: z.number().int().min(0).max(100).default(0),
  event: z.enum(['beat', 'challenge_end']).default('beat'),
  outcome: z.enum(['correct', 'wrong', 'timeout', 'gave_up', 'closed']).optional(),
})
/* הגנה מפני הצפה: פעימה אחת לכל סשן בכל MIN_BEAT_GAP_MS (סיום אתגר — תמיד נכתב) */
const MIN_BEAT_GAP_MS = 2000
const lastBeat = new Map<string, number>()

sessionsRouter.post('/:id/live', async (req, res, next) => {
  try {
    const session = await loadOwnSession(req, req.params.id)
    const parsed = liveSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'בקשה לא תקינה')
    if (session.completed_at || !(await hasSessionLive())) { res.status(204).end(); return }
    const b = parsed.data
    const now = Date.now()
    if (b.event === 'beat') {
      if (now - (lastBeat.get(session.id) ?? 0) < MIN_BEAT_GAP_MS) { res.status(204).end(); return }
      lastBeat.set(session.id, now)
      if (lastBeat.size > 5000) for (const k of [...lastBeat.keys()].slice(0, 2500)) lastBeat.delete(k)
    }
    const { data: cur } = await supabaseAdmin.from('sessions').select('live').eq('id', session.id).maybeSingle()
    const prev = ((cur as { live?: Record<string, unknown> | null } | null)?.live ?? {}) as { sceneId?: string; progressAt?: string; lastChallenge?: unknown }
    const nowIso = new Date(now).toISOString()
    const moved = b.event === 'challenge_end' || prev.sceneId !== b.sceneId || !prev.progressAt
    const live = {
      sceneId: b.sceneId, inPuzzle: b.inPuzzle, mistakes: b.mistakes,
      progressAt: moved ? nowIso : prev.progressAt,
      lastChallenge: b.event === 'challenge_end' && b.outcome ? { sceneId: b.sceneId, outcome: b.outcome, at: nowIso } : (prev.lastChallenge ?? null),
    }
    const { error } = await supabaseAdmin.from('sessions').update({ last_seen_at: nowIso, live }).eq('id', session.id)
    if (error) warn('[live] שמירת פעימה נכשלה:', error.message)
    res.status(204).end()
  } catch (err) {
    next(err)
  }
})

/* ── GET /api/sessions/class-gems/:questId — גבישי הכיתה: הסכום, היעד וכמה מהם של התלמיד/ה. בלי שמות ובלי כמה סיימו ──
   הכיתה נלקחת מהטוקן בלבד, ושיעור שלא נשלח לכיתה הזאת מחזיר available:false. */
sessionsRouter.get('/class-gems/:questId', async (req, res, next) => {
  try {
    if (!z.string().uuid().safeParse(req.params.questId).success) throw new AppError(400, 'בקשה לא תקינה')
    res.json(await classGemsFor({ studentId: req.student!.userId, classId: req.student!.classId ?? null }, req.params.questId))
  } catch (err) {
    next(err)
  }
})

/* ── GET /api/sessions/:id — שליפת snapshot ל-resume ── */
sessionsRouter.get('/:id', async (req, res, next) => {
  try {
    await loadOwnSession(req, req.params.id)
    const withCrystals = await hasSessionCrystals()
    const { data, error } = await supabaseAdmin
      .from('sessions')
      .select('*')
      .eq('id', req.params.id)
      .single()
    if (error || !data) throw new AppError(404, 'session לא נמצא')
    const s = data as unknown as Record<string, unknown>
    res.json({
      session: {
        id: s.id, questId: s.quest_id,
        currentSceneId: s.current_scene_id ?? null,
        ...resumeDetails(s.resume_state),
        inventory: s.inventory ?? [],
        visitedScenes: s.visited_scenes ?? [],
        crystals: withCrystals ? (s.crystals ?? 0) : 0,
        totalScore: s.total_score ?? 0, maxScore: s.max_score ?? 0,
        startedAt: s.started_at, completedAt: s.completed_at ?? null,
      },
    })
  } catch (err) {
    next(err)
  }
})

/* ── POST /api/sessions/:id/complete — שליחה מרוכזת אחת בסיום ──
   מקבל סיכום אנליטיקה תמציתי (לא לוג גולמי): summary + רשומת אתגר תמציתית לכל אתגר
   + זמני שהייה בסצנות. כותב events מסוכמים (idempotent), מסיים את ה-session,
   ומריץ update_difficulty_profile (שצורכת אחוז הצלחה + זמן שהייה מטבלת events). */
const challengeSchema = z.object({
  sceneId: z.string(),
  puzzleType: z.string(),
  difficulty: z.number().nullable().optional(),
  correct: z.boolean(),
  attempts: z.number().int().nonnegative().optional(),
  solveTimeMs: z.number().nullable().optional(),
  shards: z.number().optional(),
  gemPoints: z.number().min(0).max(1).optional(),
})
const summarySchema = z.object({
  totalChallenges: z.number().int().nonnegative(),
  correctChallenges: z.number().int().nonnegative(),
  successRate: z.number(),
  avgSceneMs: z.number(),
  scenesVisited: z.number().int().nonnegative(),
  crystalsEarned: z.number().int().nonnegative(),
  completed: z.boolean(),
  durationMs: z.number(),
})
const completeSchema = z.object({
  totalScore: z.number().int().min(0),
  crystalsFull: z.number().int().min(0).optional(),
  summary: summarySchema.optional(),
  challenges: z.array(challengeSchema).max(100).optional(),
  sceneTimes: z.array(sceneTimeSchema).max(200).optional(),
  /* 1B — טלמטריית תשובות. unknown בכוונה: הפרסור פר-שורה וסובלני (answerWriter) כך ששורה פגומה
     לעולם לא גורמת ל-400 ואובדן הכיול. challenges (מוגבל ל-100) נשאר בדיוק כמו קודם. */
  answers: z.unknown().optional(),
  moralChoices: z.unknown().optional(),
  gateEvents: z.unknown().optional(),
  /* שכבת המשחק: הנקודות שנצברו, המקסימום, והאם המשחק הגיע לסוף. יציאה באמצע (finished=false) לא נספרת כמשחק לגבישים */
  gemPoints: z.number().min(0).max(1000).optional().catch(undefined),
  gemPossible: z.number().min(0).max(1000).optional().catch(undefined),
  finished: z.boolean().optional().catch(undefined),
})

sessionsRouter.post('/:id/complete', async (req, res, next) => {
  try {
    const withProgress = await hasSessionProgress()
    const session = await loadOwnSession(req, req.params.id, withProgress)
    /* אידמפוטנטיות: retry רשת על session שכבר הושלם לא מכייל מחדש ולא כותב אירועים כפולים */
    if (session.completed_at) {
      res.json({ ok: true, alreadyCompleted: true, profileUpdated: false })
      return
    }
    const parsed = completeSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'בקשה לא תקינה: ' + parsed.error.message)
    const saved = resumeDetails(session.resume_state)
    const { sceneTimes } = parsed.data
    // A teacher may have disconnected a station after the original checkpoint.
    // Reconcile saved results against the same lesson (or variant) the player loaded.
    let active: Set<string> | undefined
    if (saved?.challengeResults?.length) {
      const variant = await loadVariantGameData(session.quest_id, session.user_id)
      if (variant) active = reachableChallenges(variant)
      else {
        const { data } = await supabaseAdmin.from('quests').select('game_data').eq('id', session.quest_id).maybeSingle()
        active = reachableChallenges(data?.game_data)
      }
    }
    // Union by session + scene. The first completed result wins, including a
    // failure later awarded partial gem credit. Retries never add challenges.
    const challenges = firstByScene([
      ...(saved?.challengeResults ?? []).map(challengeRecord), ...(parsed.data.challenges ?? []),
    ]).filter(c => !active || active.has(c.sceneId))
    const stats = challengeSummary(challenges)
    const totalScore = challenges.length || active ? stats.correctChallenges : parsed.data.totalScore
    const summary = parsed.data.summary && (challenges.length || active)
      ? { ...parsed.data.summary, ...stats, ...(sceneTimes?.length ? visitSummary(sceneTimes) : {}) }
      : parsed.data.summary
    let crystalsFull = parsed.data.crystalsFull
    const priorAnswers = saved?.telemetry?.answers.map(({ localId, ...a }) => ({
      ...a, clientEventId: session.id + ':' + localId,
    })) ?? []
    // On the same device the final payload can also carry the full interaction.
    const byEvent = new Map([...priorAnswers, ...parseAnswers(parsed.data.answers)].map(a => [a.clientEventId, a]))
    const tAnswers = [...byEvent.values()].slice(0, MAX_ANSWER_ROWS)
    const tMoral = parseMoral(parsed.data.moralChoices)
    const tGate = parseGateEvents(parsed.data.gateEvents)

    /* שכבת המשחק: השרת מחשב את הגבישים השלמים מהנקודות. מה שנשמר בעמודת crystals הישנה זהה, לתאימות */
    const withGems = await hasSessionGems()
    const gemPatch: Record<string, unknown> = withProgress ? { resume_state: null } : {}
    if (active) gemPatch.max_score = active.size
    if (withGems && parsed.data.finished === true && parsed.data.gemPoints !== undefined && parsed.data.gemPossible !== undefined) {
      const possible = active?.size ?? parsed.data.gemPossible
      const earned = (challenges.length || active) && challenges.every(c => c.gemPoints !== undefined)
        ? challenges.reduce((sum, c) => sum + c.gemPoints!, 0) : parsed.data.gemPoints
      const points = Math.min(earned, possible)
      crystalsFull = wholeGems(points, possible)
      if (summary) summary.crystalsEarned = crystalsFull
      gemPatch.gem_points = points
      gemPatch.gems = Math.min(GEM_TOTAL, crystalsFull)
    }

    /* משחק חוזר: מעדכן רק את שכבת המשחק. בלי events, בלי כיול, בלי snapshot ובלי answers */
    if (session.is_replay === true) {
      const patch: Record<string, unknown> = { completed_at: new Date().toISOString(), total_score: totalScore, ...gemPatch }
      if (crystalsFull !== undefined && (await hasSessionCrystals())) patch.crystals = crystalsFull
      const { error } = await supabaseAdmin.from('sessions').update(patch).eq('id', session.id)
      if (error) throw new AppError(500, 'סיום ה-session נכשל: ' + error.message)
      res.json({ ok: true, profileUpdated: false, replay: true })
      return
    }

    /* מדדים לכיול — שיעור הצלחה פר סוג + זמן ממוצע לסצנה (זמני קריאה) */
    const perType = perTypeFromChallenges(challenges)
    const avgSceneMs = summary?.avgSceneMs ?? (sceneTimes && sceneTimes.length
      ? Math.round(sceneTimes.reduce((a, s) => a + s.dwellMs, 0) / sceneTimes.length)
      : 0)
    const skipping = avgSceneMs > 0 && avgSceneMs < 3000
    const perTypeSuccess: Record<string, number> = {}
    for (const [t, s] of Object.entries(perType)) {
      if (s && s.total > 0) perTypeSuccess[t] = Math.round((s.solved / s.total) * 100) / 100
    }

    /* כתיבת events מסוכמים — idempotent: מוחקים קודם (למקרה של retry) ואז כותבים */
    const rows: { session_id: string; user_id: string; quest_id: string; type: string; scene_id: string | null; payload: Record<string, unknown> }[] = []
    const base = { session_id: session.id, user_id: session.user_id, quest_id: session.quest_id }
    for (const c of challenges) {
      rows.push({
        ...base,
        type: c.correct ? 'puzzle_solved' : 'puzzle_failed',
        scene_id: c.sceneId,
        payload: { puzzleType: c.puzzleType, difficulty: c.difficulty ?? null, attempts: c.attempts ?? 1, solveTimeMs: c.solveTimeMs ?? null, shards: c.shards ?? 0 },
      })
    }
    for (const s of sceneTimes ?? []) {
      /* dwellMs נשאר כמו שהיה; word_count/closed_dwell_ms נוספים (1B) */
      const sp: Record<string, unknown> = { dwellMs: s.dwellMs }
      if (s.wordCount !== undefined) sp.word_count = s.wordCount
      if (s.closedDwellMs !== undefined) sp.closed_dwell_ms = Math.round(s.closedDwellMs)
      if (s.pages !== undefined) sp.pages = s.pages
      if (s.pageMs !== undefined) sp.page_ms = s.pageMs.map((x) => Math.round(x))
      rows.push({ ...base, type: 'scene_enter', scene_id: s.sceneId, payload: sp })
    }
    if (summary) {
      rows.push({ ...base, type: 'session_completed', scene_id: null, payload: { ...summary, skipping, perType: perTypeSuccess } })
    }
    /* 1B: שערים/מפתחות/בחירות שהיו נזרקים — נכתבים באותה אצווה (אידמפוטנטי יחד עם שאר ה-events) */
    for (const g of tGate) rows.push(toGateEventRow(g, base))

    /* האם זו שליחה חוזרת (כבר נכתב session_completed)? — לדילמות מוסריות (בלי מפתח אידמפוטנטי) */
    let isRetry = false
    if (tMoral.length > 0) {
      const { count } = await supabaseAdmin.from('events').select('id', { count: 'exact', head: true }).eq('session_id', session.id).eq('type', 'session_completed')
      isRetry = (count ?? 0) > 0
    }

    if (rows.length > 0) {
      /* idempotency בסדר בטוח: קודם insert של הרשומות החדשות (עם החזרת ה-ids),
         ואז delete של הישנות בלבד (id לא ברשימת החדשים). כך כשל ב-insert משאיר
         את הנתונים הישנים שלמים (בניגוד ל-delete-קודם, שאיבד הכול אם ה-insert
         נכשל אחריו); כשל ב-delete משאיר כפילויות — ו-retry הבא מנקה אותן. */
      const { data: inserted, error: evErr } = await supabaseAdmin.from('events').insert(rows).select('id')
      if (evErr) throw new AppError(500, 'כתיבת סיכום ה-events נכשלה: ' + evErr.message)
      const newIds = ((inserted ?? []) as { id: string }[]).map((r) => r.id)
      if (newIds.length > 0) {
        const { error: delErr } = await supabaseAdmin
          .from('events')
          .delete()
          .eq('session_id', session.id)
          .not('id', 'in', `(${newIds.join(',')})`)
        if (delErr) warn('[complete] ניקוי events ישנים נכשל (יתוקן ב-retry הבא):', delErr.message)
      }
    }

    const patch: Record<string, unknown> = { completed_at: new Date().toISOString(), total_score: totalScore, ...gemPatch }
    if (crystalsFull !== undefined && (await hasSessionCrystals())) patch.crystals = crystalsFull
    const { error } = await supabaseAdmin.from('sessions').update(patch).eq('id', session.id)
    if (error) throw new AppError(500, 'סיום ה-session נכשל: ' + error.message)

    /* כיול פרופיל הקושי בשרת (JS) — best-effort: כשל לא יפיל את הסיום */
    let profileUpdated = false
    try {
      /* מקצוע ההדמיה קובע לאיזה פרופיל מכוילים; הדמיה בלי מקצוע → הפרופיל הגלובלי */
      let subjectId: string | null = null
      if (await hasQuestSubjectId()) {
        const { data: qs } = await supabaseAdmin.from('quests').select('subject_id').eq('id', session.quest_id).maybeSingle()
        subjectId = (qs as { subject_id?: string | null } | null)?.subject_id ?? null
      }
      const cal = await recalibrateProfile(session.user_id, req.student!.classId ?? null, perType, avgSceneMs, { subjectId, sessionId: session.id })
      profileUpdated = cal !== null

      /* progress_snapshot — סדרת-הזמן של ההתקדמות. נכתב *אחרי* הכיול ורק לסשן שנספר
         (כויל בפועל → cal !== null). מצב מקרן לא יוצר session, ולכן לא מגיע לכאן.
         best-effort, ועמיד לפני המיגרציה (אם הטבלה חסרה — מדלגים). */
      if (cal && (await hasProgressSnapshots())) {
        const overall = summary?.successRate ?? (perTypeSuccess && Object.keys(perTypeSuccess).length
          ? Object.values(perTypeSuccess).reduce((a, b) => a + b, 0) / Object.keys(perTypeSuccess).length
          : null)
        /* idempotent — מוחקים snapshot קודם של אותו session (retry של complete לא יכפיל את סדרת-הזמן) */
        await supabaseAdmin.from('progress_snapshots').delete().eq('session_id', session.id)
        const snap: Record<string, unknown> = {
          student_id: session.user_id,
          class_id: req.student!.classId ?? null,
          session_id: session.id,
          text_level: cal.profile.textLevel,
          per_puzzle_level: cal.profile.perPuzzleLevel,
          success_rates: perTypeSuccess,
          overall_success: overall,
        }
        if (subjectId && (await hasQuestSubjectId())) snap.subject_id = subjectId
        const { error: snapErr } = await supabaseAdmin.from('progress_snapshots').insert(snap)
        if (snapErr) warn('[snapshot] כתיבת progress_snapshot נכשלה ל-session', session.id, '—', snapErr.message)
      }
    } catch (e) {
      warn('[calibrate] כיול הפרופיל נכשל ל-session', session.id, '—', e instanceof Error ? e.message : e)
    }
    /* טלמטריית תשובות (1B) — אחרי הליבה; best-effort מוחלט: לעולם לא משנה את התוצאה ולא חוסם */
    try {
      await writeAnswerTelemetry({
        sessionId: session.id, studentId: session.user_id, classId: req.student!.classId ?? null, questId: session.quest_id,
        answers: tAnswers, moral: tMoral, isRetry,
      })
    } catch (e) {
      warn('[telemetry] כתיבת answers נכשלה ל-session', session.id, '—', e instanceof Error ? e.message : e)
    }
    res.json({ ok: true, profileUpdated })
  } catch (err) {
    next(err)
  }
})
