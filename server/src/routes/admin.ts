import { Router } from 'express'
import { z } from 'zod'
import { supabaseAdmin } from '../lib/supabase.js'
import { AppError } from '../middleware/errors.js'
import { requireSuperAdmin } from '../middleware/staffAuth.js'
import { hasQuestReports, hasFictitious, hasApprovalStatus, hasAiUsageLog } from '../lib/activeColumn.js'
import { paidBudgetStatus } from '../lib/paidBudget.js'

/* כל ה-routes כאן מוגנים ב-requireSuperAdmin (role=super_admin בלבד) */
export const adminRouter = Router()
adminRouter.use(requireSuperAdmin)

/* האם עמודת is_active כבר קיימת (אחרי schema.sql)? נבדק פעם אחת ונשמר ב-cache.
   כך הפאנל עובד גם לפני המיגרציה (הכול נחשב פעיל), ופעולות ההשבתה דורשות את העמודה. */
let isActiveAvail: boolean | null = null
async function hasIsActive(): Promise<boolean> {
  if (isActiveAvail !== null) return isActiveAvail
  const { error } = await supabaseAdmin.from('users').select('is_active').limit(1)
  isActiveAvail = !error
  return isActiveAvail
}

/* יצירת משתמש ב-Supabase Auth; מחזיר את ה-id */
async function createAuthUser(email: string, password: string): Promise<string> {
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true })
  if (error || !data.user) throw new AppError(400, 'יצירת חשבון ההזדהות נכשלה: ' + (error?.message ?? ''))
  return data.user.id
}

/* השבתה/הפעלה דרך Supabase Auth ban — חוסם התחברות **בלי תלות בעמודת is_active**.
   כך השבתת מנהל/בית ספר עובדת מיד, גם לפני המיגרציה. */
async function setBan(authId: string | null | undefined, banned: boolean): Promise<void> {
  if (!authId) return
  await supabaseAdmin.auth.admin.updateUserById(authId, { ban_duration: banned ? '876000h' : 'none' }).catch(() => {})
}

/* קבוצת ה-auth ids החסומים כעת — לחישוב סטטוס פעיל/מושבת ללא עמודה */
async function bannedAuthIds(): Promise<Set<string>> {
  const set = new Set<string>()
  try {
    const { data } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 1000 })
    const now = Date.now()
    for (const u of data?.users ?? []) {
      const bu = (u as { banned_until?: string }).banned_until
      if (bu && new Date(bu).getTime() > now) set.add(u.id)
    }
  } catch {
    /* התעלמות — נחזיר סט ריק */
  }
  return set
}

/* ── בתי ספר ── */

const createSchoolSchema = z.object({
  name: z.string().min(1),
  slug: z.string().min(1).regex(/^[a-z0-9-]+$/, 'slug באנגלית קטנה/מקפים בלבד'),
  admin: z.object({ email: z.string().email(), password: z.string().min(6), name: z.string().min(1) }),
})

/* POST /api/admin/schools — בית ספר חדש + חשבון המנהל הראשון שלו (אטומי) */
adminRouter.post('/schools', async (req, res, next) => {
  try {
    const parsed = createSchoolSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'בקשה לא תקינה: ' + parsed.error.message)
    const { name, slug, admin } = parsed.data
    const withActive = await hasIsActive()

    const schoolPayload: Record<string, unknown> = { name, slug }
    if (withActive) schoolPayload.is_active = true
    const { data: school, error: sErr } = await supabaseAdmin
      .from('schools')
      .insert(schoolPayload)
      .select('id, name, slug')
      .single()
    if (sErr || !school) throw new AppError(400, 'יצירת בית הספר נכשלה: ' + (sErr?.message ?? ''))

    try {
      const authId = await createAuthUser(admin.email, admin.password)
      const userPayload: Record<string, unknown> = { name: admin.name, role: 'admin', school_id: school.id, auth_id: authId }
      if (withActive) userPayload.is_active = true
      const { error: uErr } = await supabaseAdmin.from('users').insert(userPayload)
      if (uErr) {
        await supabaseAdmin.auth.admin.deleteUser(authId).catch(() => {})
        throw new AppError(500, 'יצירת המנהל נכשלה: ' + uErr.message)
      }
    } catch (e) {
      await supabaseAdmin.from('schools').delete().eq('id', school.id)
      throw e
    }

    res.status(201).json({ ok: true, school })
  } catch (err) {
    next(err)
  }
})

/* GET /api/admin/schools — כל בתי הספר עם מספר משתמשים וסטטוס */
adminRouter.get('/schools', async (_req, res, next) => {
  try {
    const withActive = await hasIsActive()
    const { data: schools, error } = await supabaseAdmin
      .from('schools')
      .select(withActive ? 'id, name, slug, is_active' : 'id, name, slug')
      .order('name')
    if (error) throw new AppError(500, 'שגיאה בשליפת בתי ספר: ' + error.message)

    const { data: users } = await supabaseAdmin
      .from('users')
      .select(withActive ? 'school_id, auth_id, is_active' : 'school_id, auth_id')
    const banned = await bannedAuthIds()
    const counts = new Map<string, { total: number; active: number }>()
    for (const u of (users ?? []) as unknown as { school_id: string | null; auth_id: string | null; is_active?: boolean }[]) {
      if (!u.school_id) continue
      const active = u.is_active !== false && !(u.auth_id && banned.has(u.auth_id))
      const c = counts.get(u.school_id) ?? { total: 0, active: 0 }
      c.total++
      if (active) c.active++
      counts.set(u.school_id, c)
    }

    res.json({
      schools: ((schools ?? []) as unknown as { id: string; name: string; slug: string; is_active?: boolean }[]).map((s) => ({
        id: s.id,
        name: s.name,
        slug: s.slug,
        is_active: s.is_active !== false,
        userCount: counts.get(s.id)?.total ?? 0,
        activeUserCount: counts.get(s.id)?.active ?? 0,
      })),
    })
  } catch (err) {
    next(err)
  }
})

/* החלפת סטטוס בית ספר + כל משתמשיו (ban לאנשי הצוות + is_active אם קיים) */
async function setSchoolActive(schoolId: string, active: boolean): Promise<void> {
  const withActive = await hasIsActive()
  if (withActive) {
    await supabaseAdmin.from('schools').update({ is_active: active }).eq('id', schoolId)
    let uq = supabaseAdmin.from('users').update({ is_active: active }).eq('school_id', schoolId)
    /* הפעלה מחדש של בית ספר לא מאשרת בקשות הצטרפות ממתינות — הן נשארות לא-פעילות עד אישור מפורש */
    if (active && (await hasApprovalStatus())) uq = uq.is('approval_status', null)
    await uq
  }
  /* חסימת/שחרור התחברות לכל אנשי הצוות של בית הספר (עובד גם ללא העמודה) */
  const { data: staff } = await supabaseAdmin.from('users').select('auth_id').eq('school_id', schoolId)
  for (const s of (staff ?? []) as { auth_id: string | null }[]) await setBan(s.auth_id, !active)
}

/* DELETE /api/admin/schools/:id — השבתה (לא מחיקה): בית הספר + כל משתמשיו */
adminRouter.delete('/schools/:id', async (req, res, next) => {
  try {
    await setSchoolActive(req.params.id, false)
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
})

/* POST /api/admin/schools/:id/reactivate — הפעלה מחדש של בית הספר ומשתמשיו */
adminRouter.post('/schools/:id/reactivate', async (req, res, next) => {
  try {
    await setSchoolActive(req.params.id, true)
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
})

/* ── משתמשים ── */

/* GET /api/admin/users?schoolId= — כל המשתמשים (כולל מושבתים) עם סטטוס */
adminRouter.get('/users', async (req, res, next) => {
  try {
    const withActive = await hasIsActive()
    const withApproval = await hasApprovalStatus()
    let query = supabaseAdmin
      .from('users')
      .select('id, name, role, school_id, auth_id, can_share' + (withActive ? ', is_active' : '') + (withApproval ? ', approval_status' : ''))
      .order('name')
    const schoolId = req.query.schoolId
    if (typeof schoolId === 'string' && schoolId) query = query.eq('school_id', schoolId)
    /* תלמידי דוגמה אינם משתמשים אמיתיים — לא נספרים ולא מוצגים בניהול המערכת */
    if (await hasFictitious()) query = query.eq('is_fictitious', false)
    const { data, error } = await query
    if (error) throw new AppError(500, 'שגיאה בשליפת משתמשים: ' + error.message)
    const banned = await bannedAuthIds()
    res.json({
      users: ((data ?? []) as unknown as { id: string; name: string; role: string; school_id: string | null; auth_id: string | null; is_active?: boolean; can_share?: boolean; approval_status?: string | null }[]).map((u) => ({
        id: u.id,
        name: u.name,
        role: u.role,
        school_id: u.school_id,
        can_share: u.can_share !== false,
        approval_status: u.approval_status === 'pending' ? 'pending' : null,
        is_active: u.is_active !== false && !(u.auth_id && banned.has(u.auth_id)),
      })),
    })
  } catch (err) {
    next(err)
  }
})

const createUserSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().min(1),
  role: z.enum(['teacher', 'admin', 'municipal_admin']),
  schoolId: z.string().uuid(),
})

/* POST /api/admin/users — יצירת מורה/מנהל בבית ספר נתון */
adminRouter.post('/users', async (req, res, next) => {
  try {
    const parsed = createUserSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'בקשה לא תקינה: ' + parsed.error.message)
    const { email, password, name, role, schoolId } = parsed.data
    const withActive = await hasIsActive()

    const authId = await createAuthUser(email, password)
    const payload: Record<string, unknown> = { name, role, school_id: schoolId, auth_id: authId }
    if (withActive) payload.is_active = true
    const { data: userRow, error: uErr } = await supabaseAdmin
      .from('users')
      .insert(payload)
      .select('id, name, role, school_id')
      .single()
    if (uErr || !userRow) {
      await supabaseAdmin.auth.admin.deleteUser(authId).catch(() => {})
      throw new AppError(500, 'יצירת המשתמש נכשלה: ' + (uErr?.message ?? ''))
    }
    res.status(201).json({ ok: true, user: userRow })
  } catch (err) {
    next(err)
  }
})

/* ── הרשאת שיתוף (can_share) — פר-מורה ופר-ארגון. מנהל-על בלבד: מנהל עירוני/ארגון
   אינו יכול להפעיל לעצמו (אין לו נתיב לכאן). ── */
const permsSchema = z.object({ canShare: z.boolean() })

/* PATCH /api/admin/users/:id/permissions { canShare } — הפעלה/כיבוי שיתוף למורה בודד */
adminRouter.patch('/users/:id/permissions', async (req, res, next) => {
  try {
    const parsed = permsSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'בקשה לא תקינה')
    const { data, error } = await supabaseAdmin
      .from('users').update({ can_share: parsed.data.canShare }).eq('id', req.params.id).select('id, name, can_share').single()
    if (error || !data) throw new AppError(404, 'משתמש לא נמצא או שהעמודה can_share חסרה (הרץ org_permissions.sql)')
    res.json({ ok: true, user: data })
  } catch (err) { next(err) }
})

const orgPolicySchema = z.object({
  teachersCanShareDefault: z.boolean().optional(),
  restrictedOrg: z.boolean().optional(),
  applyToExistingTeachers: z.boolean().optional(),
})

/* PATCH /api/admin/schools/:id/policy — מדיניות ארגון: ברירת-מחדל שיתוף למורים חדשים,
   ארגון-פיילוט מוגבל (מוסתר מהרשמה), ואופציונלית החלה על המורים הקיימים בארגון. */
adminRouter.patch('/schools/:id/policy', async (req, res, next) => {
  try {
    const parsed = orgPolicySchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'בקשה לא תקינה')
    const { teachersCanShareDefault, restrictedOrg, applyToExistingTeachers } = parsed.data
    const patch: Record<string, unknown> = {}
    if (teachersCanShareDefault !== undefined) patch.teachers_can_share_default = teachersCanShareDefault
    if (restrictedOrg !== undefined) patch.is_restricted_org = restrictedOrg
    if (Object.keys(patch).length > 0) {
      const { error } = await supabaseAdmin.from('schools').update(patch).eq('id', req.params.id)
      if (error) throw new AppError(500, 'עדכון הארגון נכשל: ' + error.message)
    }
    let affected = 0
    if (applyToExistingTeachers && teachersCanShareDefault !== undefined) {
      const { data } = await supabaseAdmin
        .from('users').update({ can_share: teachersCanShareDefault })
        .eq('school_id', req.params.id).eq('role', 'teacher').select('id')
      affected = data?.length ?? 0
    }
    res.json({ ok: true, teachersUpdated: affected })
  } catch (err) { next(err) }
})

/* השבתה/הפעלה של משתמש בודד — ban (עובד תמיד) + is_active אם קיים */
async function setSingleUserActive(userId: string, active: boolean): Promise<void> {
  const { data: u } = await supabaseAdmin.from('users').select('auth_id').eq('id', userId).single()
  /* בקשת הצטרפות ממתינה מאושרת רק דרך teacher-requests/:id/approve (שבודק שהמייל אומת) */
  if (active && (await hasApprovalStatus())) {
    const { data: ap } = await supabaseAdmin.from('users').select('approval_status').eq('id', userId).maybeSingle()
    if ((ap as { approval_status?: string | null } | null)?.approval_status === 'pending') {
      throw new AppError(409, 'זו בקשת הצטרפות ממתינה — יש לאשר או לדחות אותה (בקשות הצטרפות), לא להפעיל')
    }
  }
  await setBan((u as { auth_id: string | null } | null)?.auth_id, !active)
  if (await hasIsActive()) await supabaseAdmin.from('users').update({ is_active: active }).eq('id', userId)
}

/* POST /api/admin/users/:id/deactivate — השבתת משתמש בודד */
adminRouter.post('/users/:id/deactivate', async (req, res, next) => {
  try { await setSingleUserActive(req.params.id, false); res.json({ ok: true }) } catch (err) { next(err) }
})

/* POST /api/admin/users/:id/reactivate — הפעלה מחדש של משתמש בודד */
adminRouter.post('/users/:id/reactivate', async (req, res, next) => {
  try { await setSingleUserActive(req.params.id, true); res.json({ ok: true }) } catch (err) { next(err) }
})

/* ── מודרציה: דיווחים על הדמיות ציבוריות (super_admin) ── */

/* GET /api/admin/reports — דיווחים (ברירת מחדל: פתוחים) עם כותרת ההדמיה ושם המדווח */
adminRouter.get('/reports', async (req, res, next) => {
  try {
    if (!(await hasQuestReports())) { res.json({ reports: [] }); return }
    const status = typeof req.query.status === 'string' ? req.query.status : 'open'
    let query = supabaseAdmin.from('quest_reports').select('id, quest_id, reporter_id, reason, status, created_at').order('created_at', { ascending: false })
    if (status !== 'all') query = query.eq('status', status)
    const { data, error } = await query
    if (error) throw new AppError(500, 'שגיאה בשליפת דיווחים: ' + error.message)
    const reports = (data ?? []) as { id: string; quest_id: string; reporter_id: string | null; reason: string; status: string; created_at: string }[]

    const questIds = [...new Set(reports.map((r) => r.quest_id))]
    const reporterIds = [...new Set(reports.map((r) => r.reporter_id).filter((x): x is string => !!x))]
    const qTitles = new Map<string, { title: string; is_public: boolean }>()
    if (questIds.length) {
      const { data: qs } = await supabaseAdmin.from('quests').select('id, title, is_public').in('id', questIds)
      for (const q of (qs ?? []) as { id: string; title: string; is_public?: boolean }[]) qTitles.set(q.id, { title: q.title, is_public: q.is_public === true })
    }
    const rNames = new Map<string, string>()
    if (reporterIds.length) {
      const { data: us } = await supabaseAdmin.from('users').select('id, name').in('id', reporterIds)
      for (const u of (us ?? []) as { id: string; name: string }[]) rNames.set(u.id, u.name)
    }

    res.json({
      reports: reports.map((r) => ({
        id: r.id, questId: r.quest_id, reason: r.reason, status: r.status, createdAt: r.created_at,
        questTitle: qTitles.get(r.quest_id)?.title ?? '(נמחקה)',
        questIsPublic: qTitles.get(r.quest_id)?.is_public ?? false,
        reporterName: (r.reporter_id && rNames.get(r.reporter_id)) || 'מורה',
      })),
    })
  } catch (err) {
    next(err)
  }
})

/* PATCH /api/admin/reports/:id — טיפול בדיווח: סטטוס reviewed/dismissed + אפשרות unshare להדמיה */
const reportPatchSchema = z.object({
  status: z.enum(['reviewed', 'dismissed']).optional(),
  unshare: z.boolean().optional(),
})
adminRouter.patch('/reports/:id', async (req, res, next) => {
  try {
    if (!(await hasQuestReports())) throw new AppError(503, 'מערכת הדיווחים עדיין לא זמינה')
    const parsed = reportPatchSchema.safeParse(req.body ?? {})
    if (!parsed.success) throw new AppError(400, 'בקשה לא תקינה')
    const { data: report, error } = await supabaseAdmin.from('quest_reports').select('id, quest_id').eq('id', req.params.id).single()
    if (error || !report) throw new AppError(404, 'דיווח לא נמצא')

    if (parsed.data.unshare) {
      await supabaseAdmin.from('quests').update({ is_public: false }).eq('id', (report as { quest_id: string }).quest_id)
    }
    const newStatus = parsed.data.status ?? (parsed.data.unshare ? 'reviewed' : undefined)
    if (newStatus) {
      const { error: upErr } = await supabaseAdmin.from('quest_reports').update({ status: newStatus }).eq('id', report.id)
      if (upErr) throw new AppError(500, 'שגיאה בעדכון הדיווח: ' + upErr.message)
    }
    res.json({ ok: true, status: newStatus, unshared: !!parsed.data.unshare })
  } catch (err) {
    next(err)
  }
})

/* ── ניטור עלויות יצירה: יצירות/עלות ליום, פילוח אנונימי/רשום, אחוז המרה ──
   הנתונים מ-gen_log (נכתב בכל יצירה). 14 הימים האחרונים + סיכום המרות. */
adminRouter.get('/gen-stats', async (_req, res, next) => {
  try {
    const since = new Date(Date.now() - 14 * 86_400_000).toISOString()
    const { data, error } = await supabaseAdmin
      .from('gen_log')
      .select('created_at, event, actor_type, actor_id, est_cost_agorot')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(5000)
    if (error) throw new AppError(500, error.message)
    interface Row { created_at: string; event: string; actor_type: string; actor_id: string; est_cost_agorot: number }
    const rows = (data ?? []) as Row[]
    const days = new Map<string, { count: number; costAgorot: number; anon: number; registered: number; guest: number }>()
    const anonActors = new Set<string>()
    const claimedActors = new Set<string>()
    for (const r of rows) {
      if (r.event === 'claim') { claimedActors.add(r.actor_id); continue }
      const day = r.created_at.slice(0, 10)
      const d = days.get(day) ?? { count: 0, costAgorot: 0, anon: 0, registered: 0, guest: 0 }
      /* העלות: כל הפעולות בתשלום (שיעורים, תמונות, גרסאות אישיות ועוד). הספירה: שיעורים חדשים בלבד */
      d.costAgorot += r.est_cost_agorot ?? 0
      days.set(day, d)
      if (r.event !== 'generate') continue
      d.count++
      if (r.actor_type === 'anon') { d.anon++; anonActors.add(r.actor_id) }
      else if (r.actor_type === 'guest') d.guest++
      else d.registered++
    }
    const conversion = anonActors.size > 0
      ? [...claimedActors].filter((a) => anonActors.has(a)).length / anonActors.size
      : null
    res.json({
      days: [...days.entries()].map(([date, d]) => ({ date, ...d })).sort((a, b) => b.date.localeCompare(a.date)),
      anonConversion: conversion,
      anonActors: anonActors.size,
      /* התקרה היומית: כמה נוצל היום מתוך כל תקרה (lib/paidBudget.ts) */
      budget: paidBudgetStatus(),
    })
  } catch (err) {
    next(err)
  }
})

/* GET /api/admin/ai-usage — דוח צריכת AI ועלויות אמיתיות בדולרים (מטבלת ai_usage_log) */
adminRouter.get('/ai-usage', async (req, res, next) => {
  try {
    if (!(await hasAiUsageLog())) {
      res.json({ available: false, message: 'טבלת ai_usage_log עדיין לא הותקנה (migrations/ai_usage_log.sql)' })
      return
    }
    const daysParam = Math.min(90, Math.max(1, Number(req.query.days) || 30))
    const since = new Date(Date.now() - daysParam * 86_400_000).toISOString()
    const { data, error } = await supabaseAdmin
      .from('ai_usage_log')
      .select('provider, model, feature, school_id, input_tokens, output_tokens, cached_tokens, grounded_queries, cost_usd, latency_ms, created_at')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(10000)

    if (error) throw new AppError(500, 'שגיאה בשליפת נתוני AI: ' + error.message)

    interface UsageRow {
      provider: string; model: string; feature: string; school_id: string | null
      input_tokens: number; output_tokens: number; cached_tokens: number
      grounded_queries: number; cost_usd: number; latency_ms: number | null
    }
    const rows = (data ?? []) as UsageRow[]
    let totalCostUsd = 0
    const byFeature: Record<string, { calls: number; costUsd: number }> = {}
    const byModel: Record<string, { calls: number; costUsd: number }> = {}

    for (const r of rows) {
      const c = Number(r.cost_usd) || 0
      totalCostUsd += c
      const f = byFeature[r.feature] ?? { calls: 0, costUsd: 0 }
      f.calls++; f.costUsd += c
      byFeature[r.feature] = f
      const m = byModel[`${r.provider}/${r.model}`] ?? { calls: 0, costUsd: 0 }
      m.calls++; m.costUsd += c
      byModel[`${r.provider}/${r.model}`] = m
    }

    res.json({
      available: true,
      days: daysParam,
      totalCalls: rows.length,
      totalCostUsd: Math.round(totalCostUsd * 10000) / 10000,
      byFeature,
      byModel,
    })
  } catch (err) {
    next(err)
  }
})
