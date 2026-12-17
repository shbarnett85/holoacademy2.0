import { Router } from 'express'
import { z } from 'zod'
import { supabaseAdmin } from '../lib/supabase.js'
import { AppError } from '../middleware/errors.js'
import { requireSuperAdmin } from '../middleware/staffAuth.js'
import { hasQuestReports, hasFictitious, hasApprovalStatus, hasAiUsageLog } from '../lib/activeColumn.js'
import { paidBudgetStatus } from '../lib/paidBudget.js'
import { billingEnforced, hasSubscriptions, paymentProvider } from '../lib/billing/subscriptions.js'
import { cancelSumitRecurring, isSumitConfigured, parseSumitRef } from '../lib/billing/sumit.js'
import { BILLING, periodEndOf, trialEnd } from '../../../src/shared/lib/billing.js'
import {
  buildAccountsOverview,
  computeExtendedTrialEnd,
  USD_TO_ILS,
  type FeatureCostSummary,
  type RawAccountUser,
  type RawSubscriptionRow,
} from '../lib/adminAccounts.js'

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

/* ── מערכת ניהול חשבונות, מנויים ורווחיות (SuperAdmin) ─────────────────────────
   GET  /api/admin/accounts — תמונת מצב מלאה: כל המורים והמנהלים, מנויים, MRR/ARR,
        עלות AI ל-30 יום (סה"כ ולפי מורה/פיצ'ר) ויומן אירועי חיוב אחרונים.
   POST /api/admin/accounts/:userId/subscription — ניהול ידני של מנוי/ניסיון/VIP. */

adminRouter.get('/accounts', async (_req, res, next) => {
  try {
    const now = Date.now()
    const withActive = await hasIsActive()
    const withSubs = await hasSubscriptions()
    const withUsage = await hasAiUsageLog()

    /* 1. משתמשי צוות (מורים, מנהלים, מנהלי-על) + כתובות מייל מ-Supabase Auth */
    let uq = supabaseAdmin
      .from('users')
      .select('id, name, role, school_id, auth_id, can_share, created_at' + (withActive ? ', is_active' : ''))
      .in('role', ['teacher', 'admin', 'municipal_admin', 'super_admin'])
      .order('created_at', { ascending: false })
      .limit(2000)
    if (await hasFictitious()) uq = uq.eq('is_fictitious', false)

    const [{ data: userRows, error: uErr }, { data: schoolRows }, { data: questRows }, authUsersRes] = await Promise.all([
      uq,
      supabaseAdmin.from('schools').select('id, name, demo_data_enabled').then((r) =>
        r.error ? supabaseAdmin.from('schools').select('id, name') : r,
      ),
      supabaseAdmin.from('quests').select('id, created_by').not('created_by', 'is', null).limit(10000),
      supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 1000 }).catch(() => ({ data: { users: [] } })),
    ])
    if (uErr) throw new AppError(500, 'שגיאה בשליפת חשבונות: ' + uErr.message)

    const emailByAuthId = new Map<string, string>()
    const banned = new Set<string>()
    for (const au of authUsersRes.data?.users ?? []) {
      if (au.email) emailByAuthId.set(au.id, au.email)
      const bu = (au as { banned_until?: string }).banned_until
      if (bu && new Date(bu).getTime() > now) banned.add(au.id)
    }

    const schoolById = new Map<string, { name: string; demo: boolean }>()
    for (const s of (schoolRows ?? []) as Array<{ id: string; name: string; demo_data_enabled?: boolean }>) {
      schoolById.set(s.id, { name: s.name, demo: s.demo_data_enabled === true })
    }

    const questCounts = new Map<string, number>()
    const ownerByQuestId = new Map<string, string>()
    for (const q of (questRows ?? []) as Array<{ id: string; created_by: string | null }>) {
      if (!q.created_by) continue
      questCounts.set(q.created_by, (questCounts.get(q.created_by) ?? 0) + 1)
      ownerByQuestId.set(q.id, q.created_by)
    }

    /* 2. מנויים + אירועי חיוב אחרונים (עמיד לפני מיגרציית billing_subscriptions.sql) */
    let subscriptions: RawSubscriptionRow[] = []
    let recentEvents: Array<{
      id: string; userId: string; userName: string; type: string; plan: string | null
      amount: number | null; provider: string | null; createdAt: string
    }> = []
    let collectedIls = 0

    if (withSubs) {
      const [{ data: subRows }, { data: evRows }] = await Promise.all([
        supabaseAdmin
          .from('subscriptions')
          .select('user_id, status, plan, trial_ends_at, period_start, period_end, provider, canceled_at, refund_amount')
          .limit(2000),
        supabaseAdmin
          .from('billing_events')
          .select('id, user_id, type, plan, amount, provider, created_at')
          .order('created_at', { ascending: false })
          .limit(50),
      ])
      subscriptions = (subRows ?? []) as unknown as RawSubscriptionRow[]
      const nameById = new Map(((userRows ?? []) as unknown as Array<{ id: string; name: string }>).map((u) => [u.id, u.name]))
      for (const e of (evRows ?? []) as Array<{ id: string; user_id: string; type: string; plan: string | null; amount: number | null; provider: string | null; created_at: string }>) {
        if (e.type === 'paid' && typeof e.amount === 'number') collectedIls += e.amount
        if (e.type === 'refund' && typeof e.amount === 'number') collectedIls -= e.amount
        recentEvents.push({
          id: e.id,
          userId: e.user_id,
          userName: nameById.get(e.user_id) ?? 'משתמש',
          type: e.type,
          plan: e.plan,
          amount: e.amount,
          provider: e.provider,
          createdAt: e.created_at,
        })
      }
      recentEvents = recentEvents.slice(0, 25)
    }

    /* 3. עלות AI אמיתית ב-30 הימים האחרונים (לפי מורה ולפי פיצ'ר) */
    const aiCostUsdByUser = new Map<string, number>()
    const featureMap = new Map<string, { calls: number; costUsd: number }>()
    let totalAiCost30dUsd = 0

    if (withUsage) {
      const since30 = new Date(now - 30 * 86_400_000).toISOString()
      const { data: uLogs } = await supabaseAdmin
        .from('ai_usage_log')
        .select('teacher_id, quest_id, feature, cost_usd')
        .gte('created_at', since30)
        .limit(15000)
      for (const r of (uLogs ?? []) as Array<{ teacher_id: string | null; quest_id: string | null; feature: string; cost_usd: number | null }>) {
        const cost = Number(r.cost_usd) || 0
        totalAiCost30dUsd += cost
        const ownerId = r.teacher_id ?? (r.quest_id ? ownerByQuestId.get(r.quest_id) ?? null : null)
        if (ownerId) aiCostUsdByUser.set(ownerId, (aiCostUsdByUser.get(ownerId) ?? 0) + cost)
        const cur = featureMap.get(r.feature) ?? { calls: 0, costUsd: 0 }
        cur.calls++
        cur.costUsd += cost
        featureMap.set(r.feature, cur)
      }
    }

    const rawUsers: RawAccountUser[] = ((userRows ?? []) as unknown as Array<{
      id: string; name: string; role: string; school_id: string | null; auth_id: string | null
      can_share?: boolean; is_active?: boolean; created_at?: string | null
    }>).map((u) => {
      const sch = u.school_id ? schoolById.get(u.school_id) : undefined
      return {
        id: u.id,
        name: u.name,
        email: u.auth_id ? emailByAuthId.get(u.auth_id) ?? null : null,
        role: u.role,
        schoolId: u.school_id,
        schoolName: sch?.name ?? null,
        isDemoSchool: sch?.demo ?? false,
        isActive: u.is_active !== false && !(u.auth_id && banned.has(u.auth_id)),
        canShare: u.can_share !== false,
        createdAt: u.created_at ?? null,
      }
    })

    const { accounts, kpis } = buildAccountsOverview({
      users: rawUsers,
      subscriptions,
      questCounts,
      aiCostUsdByUser,
      totalAiCost30dUsd,
      now,
    })

    const featureCosts: FeatureCostSummary[] = [...featureMap.entries()]
      .map(([feature, v]) => ({
        feature,
        calls: v.calls,
        costUsd: Math.round(v.costUsd * 10000) / 10000,
        costIls: Math.round(v.costUsd * USD_TO_ILS * 100) / 100,
      }))
      .sort((a, b) => b.costUsd - a.costUsd)

    res.set('Cache-Control', 'private, no-store')
    res.json({
      kpis,
      billingConfig: {
        enforced: billingEnforced(),
        subscriptionsReady: withSubs,
        usageReady: withUsage,
        paymentProvider: paymentProvider(),
        collectedIls: Math.max(0, Math.round(collectedIls)),
        prices: { monthly: BILLING.monthly, yearlyPerMonth: BILLING.yearlyPerMonth, yearly: BILLING.yearly, trialDays: BILLING.trialDays },
      },
      featureCosts,
      accounts,
      recentEvents,
    })
  } catch (err) {
    next(err)
  }
})

const manageSubSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('extend_trial'), days: z.number().int().min(1).max(365) }),
  z.object({ action: z.literal('grant_comp') }),
  z.object({ action: z.literal('grant_plan'), plan: z.enum(['monthly', 'yearly']), amountIls: z.number().min(0).max(10000).optional() }),
  z.object({ action: z.literal('expire_now') }),
])

/* POST /api/admin/accounts/:userId/subscription — ניהול ידני של מנוי מורה (הארכת ניסיון / VIP / הפעלת מנוי / הפסקה) */
adminRouter.post('/accounts/:userId/subscription', async (req, res, next) => {
  try {
    if (!(await hasSubscriptions())) {
      throw new AppError(503, 'טבלת subscriptions עדיין לא הותקנה (הרץ migrations/billing_subscriptions.sql)')
    }
    const parsed = manageSubSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'פעולה לא תקינה')

    const userId = String(req.params.userId)
    const { data: userRow, error: uErr } = await supabaseAdmin.from('users').select('id, name').eq('id', userId).maybeSingle()
    if (uErr || !userRow) throw new AppError(404, 'משתמש לא נמצא')

    const now = Date.now()
    const nowIso = new Date(now).toISOString()
    const { data: existing } = await supabaseAdmin
      .from('subscriptions')
      .select('user_id, status, plan, trial_ends_at, period_start, period_end, provider, provider_ref')
      .eq('user_id', userId)
      .maybeSingle()

    const act = parsed.data
    const prevSub = existing as { status?: string; plan?: 'monthly' | 'yearly' | null; provider?: string | null; provider_ref?: string | null } | null
    /* לפני הפסקת מנוי או החלפת מנוי סאמיט חודשי — עוצרים את הוראת הקבע בסאמיט כדי למנוע גבייה ממשיכה */
    if (
      prevSub?.provider === 'sumit'
      && prevSub.status === 'active'
      && (act.action === 'expire_now' || act.action === 'grant_comp' || (act.action === 'grant_plan' && prevSub.plan === 'monthly'))
      && isSumitConfigured()
    ) {
      await cancelSumitRecurring(parseSumitRef(prevSub.provider_ref))
    }
    let upsertRow: Record<string, unknown>
    let eventType: 'trial_started' | 'paid' | 'canceled' = 'trial_started'
    let eventPlan: 'monthly' | 'yearly' | null = null
    let eventAmount: number | null = null
    let eventProvider = 'admin'

    if (act.action === 'extend_trial') {
      const nextTrial = computeExtendedTrialEnd((existing as { trial_ends_at?: string } | null)?.trial_ends_at, act.days, now)
      upsertRow = {
        user_id: userId,
        status: 'trial',
        plan: null,
        trial_ends_at: nextTrial,
        period_start: null,
        period_end: null,
        canceled_at: null,
        provider: 'admin_trial',
        updated_at: nowIso,
      }
      eventType = 'trial_started'
      eventProvider = `admin_extend_${act.days}d`
    } else if (act.action === 'grant_comp') {
      upsertRow = {
        user_id: userId,
        status: 'comp',
        plan: null,
        trial_ends_at: (existing as { trial_ends_at?: string } | null)?.trial_ends_at ?? trialEnd(now),
        period_start: nowIso,
        period_end: null,
        canceled_at: null,
        provider: 'admin_comp',
        updated_at: nowIso,
      }
      eventType = 'paid'
      eventAmount = 0
      eventProvider = 'admin_comp'
    } else if (act.action === 'grant_plan') {
      const defaultAmount = act.plan === 'yearly' ? BILLING.yearly : BILLING.monthly
      const amount = act.amountIls ?? defaultAmount
      upsertRow = {
        user_id: userId,
        status: 'active',
        plan: act.plan,
        trial_ends_at: (existing as { trial_ends_at?: string } | null)?.trial_ends_at ?? trialEnd(now),
        period_start: nowIso,
        period_end: periodEndOf(act.plan, now),
        canceled_at: null,
        refund_amount: null,
        provider: 'manual',
        updated_at: nowIso,
      }
      eventType = 'paid'
      eventPlan = act.plan
      eventAmount = amount
      eventProvider = 'manual'
    } else {
      upsertRow = {
        user_id: userId,
        status: 'canceled',
        plan: (existing as { plan?: 'monthly' | 'yearly' | null } | null)?.plan ?? null,
        trial_ends_at: nowIso,
        period_start: (existing as { period_start?: string | null } | null)?.period_start ?? null,
        period_end: nowIso,
        canceled_at: nowIso,
        provider: 'admin_revoke',
        updated_at: nowIso,
      }
      eventType = 'canceled'
      eventPlan = (existing as { plan?: 'monthly' | 'yearly' | null } | null)?.plan ?? null
      eventProvider = 'admin_revoke'
    }

    const { error: upErr } = await supabaseAdmin.from('subscriptions').upsert(upsertRow, { onConflict: 'user_id' })
    if (upErr) throw new AppError(500, 'עדכון המנוי נכשל: ' + upErr.message)

    try {
      await supabaseAdmin.from('billing_events').insert({
        user_id: userId,
        type: eventType,
        plan: eventPlan,
        amount: eventAmount,
        provider: eventProvider,
      })
    } catch { /* יומן האירועים לא מפיל את הפעולה */ }

    res.json({ ok: true, action: act.action, userId })
  } catch (err) {
    next(err)
  }
})
