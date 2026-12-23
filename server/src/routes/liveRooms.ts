import { assertPlayableForRelease } from '../lib/checkLessonRoute.js'
import { randomBytes, randomInt } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import { supabaseAdmin } from '../lib/supabase.js'
import { AppError } from '../middleware/errors.js'
import { requireStaff, requireCanShare, isDemoGuest } from '../middleware/staffAuth.js'
import { assertCanShareCopy } from '../lib/billing/subscriptions.js'
import { rateLimitByIp } from '../middleware/rateLimit.js'

/* ── שיתוף מהיר לכיתה (קוד 6 ספרות + קישור /join/:code + לוח חי למורה) ────
   פתרון מותאם לבתי ספר בישראל (חדרי מחשבים, כרומבוקים, משו"ב, Google Classroom, מייל):
   בלי QR ובלי הקמת כיתה/PINים מראש. התלמיד נכנס עם קישור קצר או 6 ספרות + שם פרטי,
   והמורה רואה בזמן אמת מי הצטרף, באיזה עמוד הוא נמצא וכמה גבישים הכיתה צברה יחד. */

export const liveRoomsRouter = Router()

export function normalizeJoinCode(raw: string): string {
  return raw.replace(/[\s-]+/g, '').trim()
}

export function isValidJoinCode(code: string): boolean {
  return /^\d{6}$/.test(code)
}

export function generateJoinCode(): string {
  return String(randomInt(100000, 1000000))
}

const createRoomSchema = z.object({
  questId: z.string().uuid(),
  forceNew: z.boolean().optional(),
})

/* POST /api/live-rooms — יצירה (או החזרת חדר פעיל קיים) לשיתוף מהיר של שיעור */
liveRoomsRouter.post('/', requireStaff, requireCanShare, async (req, res, next) => {
  try {
    if (isDemoGuest(req)) {
      throw new AppError(403, 'כדי לשתף שיעור לכיתה יש להתחבר עם חשבון מורה')
    }
    const parsed = createRoomSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'מזהה שיעור לא תקין')
    const { questId, forceNew } = parsed.data
    const userId = req.staff!.userId

    const { data: quest, error: qErr } = await supabaseAdmin
      .from('quests')
      .select('id, title, game_data, created_by, original_author_id, is_public')
      .eq('id', questId)
      .single()
    if (qErr || !quest) throw new AppError(404, 'שיעור לא נמצא')
    const canUse = quest.created_by === userId || quest.is_public === true || req.staff!.role === 'super_admin'
    if (!canUse) throw new AppError(403, 'אין הרשאה לשתף שיעור זה')
    /* שיתוף שיעור מהספרייה הציבורית או עותק שלה דורש מנוי פעיל / ניסיון (מונע עקיפת paywall דרך קוד חי) */
    const qRow = quest as { created_by?: string | null; original_author_id?: string | null }
    await assertCanShareCopy(req, {
      created_by: userId,
      original_author_id: qRow.original_author_id ?? (qRow.created_by !== userId ? qRow.created_by : null),
    })

    const scenes = (quest.game_data as { scenes?: unknown[] } | null)?.scenes
    const sceneCount = Array.isArray(scenes) ? scenes.length : 0
    if (sceneCount === 0) throw new AppError(400, 'השיעור עדיין לא מוכן לשיתוף')
    assertPlayableForRelease(quest.game_data)

    const nowIso = new Date().toISOString()

    /* שימוש חוזר בחדר פתוח ותקף לאותו מורה+שיעור (אלא אם ביקש במפורש קוד חדש) */
    if (!forceNew) {
      const { data: existing } = await supabaseAdmin
        .from('live_rooms')
        .select('id, code, quest_id, title, scene_count, is_open, created_at, expires_at')
        .eq('created_by', userId)
        .eq('quest_id', questId)
        .eq('is_open', true)
        .gt('expires_at', nowIso)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (existing) {
        res.json({ room: existing })
        return
      }
    }

    /* ניסיון יצירת קוד 6 ספרות ייחודי (עד 5 ניסיונות במקרה התנגשות נדירה) */
    let created: Record<string, unknown> | null = null
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = generateJoinCode()
      const expiresAt = new Date(Date.now() + 24 * 60 * 60_000).toISOString()
      const { data, error } = await supabaseAdmin
        .from('live_rooms')
        .insert({
          code,
          quest_id: questId,
          created_by: userId,
          title: quest.title,
          scene_count: sceneCount,
          is_open: true,
          expires_at: expiresAt,
        })
        .select('id, code, quest_id, title, scene_count, is_open, created_at, expires_at')
        .single()
      if (!error && data) {
        created = data as unknown as Record<string, unknown>
        break
      }
      if ((error as { code?: string } | null)?.code !== '23505') {
        throw new AppError(500, 'יצירת קישור השיתוף נכשלה: ' + (error?.message ?? ''))
      }
    }
    if (!created) throw new AppError(500, 'לא הצלחנו להנפיק קוד הצטרפות ייחודי — נסו שוב')

    res.status(201).json({ room: created })
  } catch (err) {
    next(err)
  }
})

/* GET /api/live-rooms/:id/board — לוח חי למורה (משתתפים, שלב נוכחי וגבישי כיתה) */
liveRoomsRouter.get('/:id/board', requireStaff, async (req, res, next) => {
  try {
    const { data: room, error: rErr } = await supabaseAdmin
      .from('live_rooms')
      .select('id, code, quest_id, created_by, title, scene_count, is_open, created_at, expires_at')
      .eq('id', req.params.id)
      .single()
    if (rErr || !room) throw new AppError(404, 'חדר השיעור לא נמצא')
    if (room.created_by !== req.staff!.userId && req.staff!.role !== 'super_admin') {
      throw new AppError(403, 'אין הרשאה לצפות בחדר זה')
    }

    const { data: participants, error: pErr } = await supabaseAdmin
      .from('live_room_participants')
      .select('id, student_name, current_scene_idx, current_scene_title, gems, completed, joined_at, last_seen_at, completed_at')
      .eq('room_id', room.id)
      .order('joined_at', { ascending: true })
    if (pErr) throw new AppError(500, 'טעינת רשימת המשתתפים נכשלה: ' + pErr.message)

    const list = participants ?? []
    const totalGems = list.reduce((sum, p) => sum + (Number(p.gems) || 0), 0)
    const completedCount = list.filter((p) => p.completed).length

    res.json({
      room: {
        id: room.id,
        code: room.code,
        questId: room.quest_id,
        title: room.title,
        sceneCount: room.scene_count,
        isOpen: room.is_open && Date.parse(room.expires_at) > Date.now(),
        expiresAt: room.expires_at,
      },
      summary: {
        joinedCount: list.length,
        completedCount,
        totalGems,
      },
      participants: list.map((p) => ({
        id: p.id,
        name: p.student_name,
        sceneIdx: p.current_scene_idx,
        sceneTitle: p.current_scene_title,
        gems: p.gems,
        completed: p.completed,
        joinedAt: p.joined_at,
        lastSeenAt: p.last_seen_at,
        completedAt: p.completed_at,
      })),
    })
  } catch (err) {
    next(err)
  }
})

/* POST /api/live-rooms/:id/close — סגירת חדר השיעור ע"י המורה */
liveRoomsRouter.post('/:id/close', requireStaff, async (req, res, next) => {
  try {
    const { data: room, error: rErr } = await supabaseAdmin
      .from('live_rooms')
      .select('id, created_by')
      .eq('id', req.params.id)
      .single()
    if (rErr || !room) throw new AppError(404, 'חדר השיעור לא נמצא')
    if (room.created_by !== req.staff!.userId && req.staff!.role !== 'super_admin') {
      throw new AppError(403, 'אין הרשאה לסגור חדר זה')
    }
    const { error } = await supabaseAdmin.from('live_rooms').update({ is_open: false }).eq('id', room.id)
    if (error) throw new AppError(500, 'סגירת החדר נכשלה: ' + error.message)
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
})

/* GET /api/live-rooms/code/:code — אימות קוד הצטרפות (ציבורי, מוגבל בקצב) */
liveRoomsRouter.get('/code/:code', rateLimitByIp('live-room-lookup', 40), async (req, res, next) => {
  try {
    const code = normalizeJoinCode(String(req.params.code ?? ''))
    if (!isValidJoinCode(code)) throw new AppError(400, 'קוד ההצטרפות צריך להכיל 6 ספרות')
    const { data: room, error } = await supabaseAdmin
      .from('live_rooms')
      .select('id, code, quest_id, title, scene_count, is_open, expires_at')
      .eq('code', code)
      .maybeSingle()
    if (error) throw new AppError(500, 'שגיאה בבדיקת הקוד: ' + error.message)
    if (!room) throw new AppError(404, 'קוד השיעור לא נמצא — בדקו את 6 הספרות שקיבלתם מהמורה')
    if (!room.is_open || Date.parse(room.expires_at) <= Date.now()) {
      throw new AppError(410, 'קישור השיעור הזה נסגר — בקשו מהמורה קישור חדש')
    }
    res.json({
      roomId: room.id,
      code: room.code,
      questId: room.quest_id,
      title: room.title,
      sceneCount: room.scene_count,
    })
  } catch (err) {
    next(err)
  }
})

const joinSchema = z.object({
  studentName: z.string().trim().min(2, 'כתבו שם של לפחות 2 אותיות').max(30, 'השם ארוך מדי (עד 30 תווים)'),
})

/* POST /api/live-rooms/code/:code/join — הצטרפות תלמיד עם שם פרטי בלבד (בלי חשבון/PIN) */
liveRoomsRouter.post('/code/:code/join', rateLimitByIp('live-room-join', 30), async (req, res, next) => {
  try {
    const code = normalizeJoinCode(String(req.params.code ?? ''))
    if (!isValidJoinCode(code)) throw new AppError(400, 'קוד ההצטרפות צריך להכיל 6 ספרות')
    const parsed = joinSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0]?.message ?? 'שם לא תקין')

    const { data: room, error: rErr } = await supabaseAdmin
      .from('live_rooms')
      .select('id, code, quest_id, title, is_open, expires_at')
      .eq('code', code)
      .maybeSingle()
    if (rErr) throw new AppError(500, 'שגיאה בהצטרפות: ' + rErr.message)
    if (!room) throw new AppError(404, 'קוד השיעור לא נמצא')
    if (!room.is_open || Date.parse(room.expires_at) <= Date.now()) {
      throw new AppError(410, 'קישור השיעור הזה נסגר')
    }

    const participantToken = randomBytes(16).toString('hex')
    const { data: p, error: pErr } = await supabaseAdmin
      .from('live_room_participants')
      .insert({
        room_id: room.id,
        student_name: parsed.data.studentName,
        participant_token: participantToken,
      })
      .select('id, student_name')
      .single()
    if (pErr || !p) throw new AppError(500, 'ההצטרפות לשיעור נכשלה: ' + (pErr?.message ?? ''))

    res.status(201).json({
      participantId: p.id,
      participantToken,
      roomId: room.id,
      code: room.code,
      questId: room.quest_id,
      title: room.title,
      studentName: p.student_name,
    })
  } catch (err) {
    next(err)
  }
})

const progressSchema = z.object({
  sceneIdx: z.number().int().min(0).max(50).optional(),
  sceneTitle: z.string().max(120).optional(),
  gems: z.number().int().min(0).max(10).optional(),
  completed: z.boolean().optional(),
})

/* PATCH /api/live-rooms/participant/:participantId — עדכון התקדמות חי מתוך נגן השיעור */
liveRoomsRouter.patch('/participant/:participantId', rateLimitByIp('live-room-progress', 120), async (req, res, next) => {
  try {
    const token = String(req.headers['x-participant-token'] ?? '').trim()
    if (!token) throw new AppError(401, 'חסר טוקן משתתף')
    const parsed = progressSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'נתוני התקדמות לא תקינים')

    const { data: row, error: fErr } = await supabaseAdmin
      .from('live_room_participants')
      .select('id, participant_token, completed, gems, current_scene_idx')
      .eq('id', req.params.participantId)
      .maybeSingle()
    if (fErr || !row) throw new AppError(404, 'משתתף לא נמצא')
    if (row.participant_token !== token) throw new AppError(403, 'טוקן לא תקף')

    const nowIso = new Date().toISOString()
    const patch: Record<string, unknown> = { last_seen_at: nowIso }
    if (parsed.data.sceneIdx !== undefined) patch.current_scene_idx = Math.max(row.current_scene_idx ?? 0, parsed.data.sceneIdx)
    if (parsed.data.sceneTitle !== undefined) patch.current_scene_title = parsed.data.sceneTitle
    if (parsed.data.gems !== undefined) patch.gems = Math.max(row.gems ?? 0, parsed.data.gems)
    if (parsed.data.completed === true && !row.completed) {
      patch.completed = true
      patch.completed_at = nowIso
    }

    const { error } = await supabaseAdmin.from('live_room_participants').update(patch).eq('id', row.id)
    if (error) throw new AppError(500, 'שמירת ההתקדמות נכשלה: ' + error.message)
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
})
