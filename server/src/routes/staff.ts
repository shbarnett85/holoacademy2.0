import { Router } from 'express'
import type { Request } from 'express'
import { z } from 'zod'
import { supabaseAdmin } from '../lib/supabase.js'
import { AppError } from '../middleware/errors.js'
import { hashPin, isHashedPin } from '../lib/pinHash.js'
import { hasCanShare } from '../lib/activeColumn.js'
import { requireStaff, isDemoGuest, isOrgAdminRole } from '../middleware/staffAuth.js'
import { demoClassesV2, demoRosterV2 } from '../lib/analyticsV2/demoRoster.js'
import { v2LinkFor } from '../lib/staffV2Link.js'
import { hasIsActive, hasApprovalStatus, hasClassTeachers, hasGradeLabel, hasGradeLevel, hasFictitious, hasClassTeacherSubjectId, hasHomeroom, hasClassEffects } from '../lib/activeColumn.js'
import { EFFECT_LEVELS, effectLevelOf } from '../../../src/shared/lib/gemModel.js'
import { isValidGradeLevel, gradeLevelFromLabel, labelWithLevel, nextGradeLevel } from '../../../src/shared/lib/gradeLevels.js'
import { loadViewer } from '../lib/authz.js'
import { canManageJoinRequest } from '../lib/staffSignup.js'
import { info as logInfo } from '../lib/log.js'
import { subjectByCode, subjectById } from '../lib/subjects.js'
import { isSubjectCode, subjectName as subjectNameOf } from '../../../src/shared/lib/subjects.js'

/* שורת כיתה — שדות שעשויים להיות קיימים לפי מצב המיגרציה */
interface ClassRow {
  id: string
  name: string
  slug: string
  url_code: string
  school_id: string | null
  teacher_id?: string | null
  grade_label?: string | null
}

/* כל המסלולים דורשים הזדהות צוות. ההרשאות מדורגות בתוך כל handler. */
export const staffRouter = Router()
staffRouter.use(requireStaff)

/* מצב הדגמה (מורה אורח) — קריאה בלבד: כל כתיבת ניהול (הוספת/עריכת/מחיקת
   כיתות, תלמידים, מורים) חסומה, כדי שהדמו יישאר נקי ושלא ניתן יהיה לגעת
   בנתוני בית-הספר של חשבון הדמו. */
staffRouter.use((req, res, next) => {
  if (isDemoGuest(req) && req.method !== 'GET') {
    res.status(403).json({ error: 'מצב הדגמה — הניהול לקריאה בלבד. הירשמו כמורים כדי לנהל כיתות אמיתיות.' })
    return
  }
  next()
})

function isAdmin(req: Request): boolean {
  return isOrgAdminRole(req.staff?.role)
}
function requireAdminRole(req: Request): void {
  if (!isAdmin(req)) throw new AppError(403, 'נדרשת הרשאת מנהל')
}
function requireMigration(): never {
  throw new AppError(400, 'הפעולה דורשת עמודת is_active — הרץ את server/schema.sql ב-Supabase')
}
function rndPin(): string {
  return String(Math.floor(1000 + Math.random() * 9000))
}

/* יצירת משתמש ב-Supabase Auth (למורים/מנהלים) */
async function createAuthUser(email: string, password: string): Promise<string> {
  const { data, error } = await supabaseAdmin.auth.admin.createUser({ email, password, email_confirm: true })
  if (error || !data.user) throw new AppError(400, 'יצירת חשבון ההזדהות נכשלה: ' + (error?.message ?? ''))
  return data.user.id
}

/* האם מורה מקושר לכיתה — דרך class_teachers (מודל חדש) או teacher_id (fallback) */
async function teacherLinkedToClass(teacherId: string, cls: ClassRow): Promise<boolean> {
  if (await hasClassTeachers()) {
    const { data } = await supabaseAdmin.from('class_teachers').select('class_id').eq('class_id', cls.id).eq('teacher_id', teacherId).limit(1)
    return !!data && data.length > 0
  }
  return cls.teacher_id === teacherId
}

/* ודא גישת הצוות לכיתה: מנהל → כיתה בבית ספרו; מורה → כיתה שהוא מקושר אליה. */
async function loadClassForAccess(req: Request, classId: string): Promise<ClassRow> {
  const { data, error } = await supabaseAdmin.from('classes').select('*').eq('id', classId).single()
  if (error || !data) throw new AppError(404, 'כיתה לא נמצאה')
  const cls = data as ClassRow
  const s = req.staff!
  if (s.role === 'super_admin') return cls
  if (isAdmin(req)) {
    if (cls.school_id !== s.schoolId) throw new AppError(403, 'הכיתה אינה בבית ספרך')
    return cls
  }
  if (!(await teacherLinkedToClass(s.userId, cls))) throw new AppError(403, 'אין לך גישה לכיתה זו')
  return cls
}

/* מפת מורים לכל כיתה: classId → [{teacherId, name, subject}] (dual-path) */
type ClassTeacherOut = { teacherId: string; name: string; subject: string; subjectCode: string | null; isHomeroom: boolean }
async function teachersByClass(classIds: string[]): Promise<Map<string, ClassTeacherOut[]>> {
  const map = new Map<string, ClassTeacherOut[]>()
  if (classIds.length === 0) return map
  if (await hasClassTeachers()) {
    const { data: links } = await supabaseAdmin.from('class_teachers').select('*').in('class_id', classIds)
    const tIds = [...new Set((links ?? []).map((l) => l.teacher_id))]
    const names = new Map<string, string>()
    if (tIds.length) {
      const { data: ts } = await supabaseAdmin.from('users').select('id, name').in('id', tIds)
      for (const t of (ts ?? []) as { id: string; name: string }[]) names.set(t.id, t.name)
    }
    for (const l of (links ?? []) as { class_id: string; teacher_id: string; subject: string; subject_id?: string | null; is_homeroom?: boolean }[]) {
      const arr = map.get(l.class_id) ?? []
      const sj = l.subject_id ? await subjectById(l.subject_id) : null
      arr.push({
        teacherId: l.teacher_id, name: names.get(l.teacher_id) ?? '—',
        subject: sj?.nameHe ?? l.subject ?? '', subjectCode: sj?.code ?? null, isHomeroom: l.is_homeroom === true,
      })
      map.set(l.class_id, arr)
    }
  } else {
    /* fallback: teacher_id יחיד מתוך classes */
    const { data: cs } = await supabaseAdmin.from('classes').select('id, teacher_id').in('id', classIds)
    const tIds = [...new Set((cs ?? []).map((c) => (c as ClassRow).teacher_id).filter(Boolean) as string[])]
    const names = new Map<string, string>()
    if (tIds.length) {
      const { data: ts } = await supabaseAdmin.from('users').select('id, name').in('id', tIds)
      for (const t of (ts ?? []) as { id: string; name: string }[]) names.set(t.id, t.name)
    }
    for (const c of (cs ?? []) as ClassRow[]) {
      if (c.teacher_id) map.set(c.id, [{ teacherId: c.teacher_id, name: names.get(c.teacher_id) ?? '—', subject: '', subjectCode: null, isHomeroom: true }])
    }
  }
  return map
}

/* class ids שמורה מקושר אליהם (dual-path) */
async function teacherClassIds(teacherId: string): Promise<string[]> {
  if (await hasClassTeachers()) {
    const { data } = await supabaseAdmin.from('class_teachers').select('class_id').eq('teacher_id', teacherId)
    return (data ?? []).map((l) => l.class_id)
  }
  const { data } = await supabaseAdmin.from('classes').select('id').eq('teacher_id', teacherId)
  return (data ?? []).map((c) => c.id)
}

/* ודא שמשתמש (מורה/תלמיד) שייך לבית הספר של המנהל */
async function loadSchoolUser(req: Request, userId: string, role: 'teacher' | 'student') {
  const { data: u, error } = await supabaseAdmin
    .from('users')
    .select('id, name, role, school_id')
    .eq('id', userId)
    .single()
  if (error || !u || u.role !== role) throw new AppError(404, role === 'teacher' ? 'מורה לא נמצא' : 'תלמיד לא נמצא')
  /* מנהל (לא מנהל-על) מוגבל לבית ספרו. בלי הבדיקה הזו מנהל של בית ספר אחד יכול היה להשבית/להפעיל
     מורים של בית ספר אחר — ובכלל זה "להפעיל" בקשת הצטרפות ממתינה ולעקוף את האישור. */
  if (isAdmin(req) && req.staff!.role !== 'super_admin' && (u as { school_id: string | null }).school_id !== req.staff!.schoolId) {
    throw new AppError(403, role === 'teacher' ? 'המורה אינו בבית ספרך' : 'התלמיד אינו בבית ספרך')
  }
  return u
}

/* ── מורים (admin בלבד) ── */

staffRouter.get('/teachers', async (req, res, next) => {
  try {
    requireAdminRole(req)
    const withActive = await hasIsActive('users')
    /* מנהל-על (ללא school_id) רואה את כל המורים; מנהל רגיל — רק בבית ספרו (ללא school_id → ריק, מונע זליגה חוצת-מוסדות) */
    if (req.staff!.role !== 'super_admin' && !req.staff!.schoolId) {
      res.json({ teachers: [] })
      return
    }
    let tq = supabaseAdmin
      .from('users')
      .select(withActive ? 'id, name, role, is_active' : 'id, name, role')
      .eq('role', 'teacher')
    if (req.staff!.schoolId) tq = tq.eq('school_id', req.staff!.schoolId)
    /* בקשות הצטרפות ממתינות מוצגות בנפרד (teacher-requests) ולא כ"מורים מושבתים" */
    if (await hasApprovalStatus()) tq = tq.is('approval_status', null)
    const { data, error } = await tq.order('name')
    if (error) throw new AppError(500, 'שגיאה בשליפת מורים: ' + error.message)
    const teachers = (data ?? []) as unknown as { id: string; name: string; is_active?: boolean }[]
    /* מספר כיתות לכל מורה — class_teachers (מודל חדש) או teacher_id (fallback) */
    const classCount = new Map<string, number>()
    if (await hasClassTeachers()) {
      let scq = supabaseAdmin.from('classes').select('id')
      if (req.staff!.schoolId) scq = scq.eq('school_id', req.staff!.schoolId)
      const { data: schoolClasses } = await scq
      const ids = (schoolClasses ?? []).map((c) => c.id)
      if (ids.length) {
        const { data: links } = await supabaseAdmin.from('class_teachers').select('teacher_id').in('class_id', ids)
        for (const l of (links ?? []) as { teacher_id: string }[]) classCount.set(l.teacher_id, (classCount.get(l.teacher_id) ?? 0) + 1)
      }
    } else {
      let cq = supabaseAdmin.from('classes').select('teacher_id')
      if (req.staff!.schoolId) cq = cq.eq('school_id', req.staff!.schoolId)
      const { data: classes } = await cq
      for (const c of (classes ?? []) as { teacher_id: string | null }[]) {
        if (c.teacher_id) classCount.set(c.teacher_id, (classCount.get(c.teacher_id) ?? 0) + 1)
      }
    }
    res.json({
      teachers: teachers.map((t) => ({ id: t.id, name: t.name, is_active: t.is_active !== false, classCount: classCount.get(t.id) ?? 0 })),
    })
  } catch (err) {
    next(err)
  }
})

const createTeacherSchema = z.object({ email: z.string().email(), password: z.string().min(6), name: z.string().min(1) })

staffRouter.post('/teachers', async (req, res, next) => {
  try {
    requireAdminRole(req)
    const parsed = createTeacherSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'בקשה לא תקינה: ' + parsed.error.message)
    const withActive = await hasIsActive('users')
    const authId = await createAuthUser(parsed.data.email, parsed.data.password)
    const payload: Record<string, unknown> = { name: parsed.data.name, role: 'teacher', school_id: req.staff!.schoolId, auth_id: authId }
    if (withActive) payload.is_active = true
    /* ביקורת (מי יצר) + ירושת דגל השיתוף מברירת המחדל של הארגון. תמיד role='teacher' —
       אין דרך ליצור מנהלים/לשנות תפקידים מהנתיב הזה. */
    if (await hasCanShare()) {
      payload.created_by = req.staff!.userId
      let canShare = true
      if (req.staff!.schoolId) {
        const { data: org } = await supabaseAdmin.from('schools').select('teachers_can_share_default').eq('id', req.staff!.schoolId).maybeSingle()
        canShare = (org as { teachers_can_share_default?: boolean } | null)?.teachers_can_share_default !== false
      }
      payload.can_share = canShare
    }
    const { data: row, error } = await supabaseAdmin.from('users').insert(payload).select('id, name, role').single()
    if (error || !row) {
      await supabaseAdmin.auth.admin.deleteUser(authId).catch(() => {})
      throw new AppError(500, 'יצירת המורה נכשלה: ' + (error?.message ?? ''))
    }
    res.status(201).json({ ok: true, teacher: row })
  } catch (err) {
    next(err)
  }
})

/* האם המשתמש הוא בקשת הצטרפות שטרם אושרה (approval_status='pending') */
async function isPendingJoinRequest(userId: string): Promise<boolean> {
  if (!(await hasApprovalStatus())) return false
  const { data } = await supabaseAdmin.from('users').select('approval_status').eq('id', userId).maybeSingle()
  return (data as { approval_status?: string | null } | null)?.approval_status === 'pending'
}

async function setUserActive(req: Request, userId: string, role: 'teacher' | 'student', active: boolean, res: import('express').Response) {
  if (isAdmin(req)) await loadSchoolUser(req, userId, role)
  /* בקשת הצטרפות ממתינה מופעלת רק דרך אישור מפורש (teacher-requests/:id/approve), לא דרך "הפעלה" */
  if (active && role === 'teacher' && (await isPendingJoinRequest(userId))) {
    throw new AppError(409, 'זו בקשת הצטרפות ממתינה — אשרו או דחו אותה בלשונית "בקשות הצטרפות"')
  }
  if (!(await hasIsActive('users'))) requireMigration()
  const { error } = await supabaseAdmin.from('users').update({ is_active: active }).eq('id', userId)
  if (error) throw new AppError(500, 'שגיאה בעדכון הסטטוס: ' + error.message)
  res.json({ ok: true })
}

staffRouter.post('/teachers/:id/deactivate', async (req, res, next) => {
  try { requireAdminRole(req); await setUserActive(req, req.params.id, 'teacher', false, res) } catch (e) { next(e) }
})
staffRouter.post('/teachers/:id/reactivate', async (req, res, next) => {
  try { requireAdminRole(req); await setUserActive(req, req.params.id, 'teacher', true, res) } catch (e) { next(e) }
})

/* ── בקשות הצטרפות של מורים (הרשמה עצמית לבית ספר קיים) ──────────────────────────
   מורה שנרשם לבית ספר קיים נוצר approval_status='pending' (+ is_active=false כשהעמודה קיימת), ואינו
   יכול להתחבר עד אישור — האכיפה על approval_status ב-staff-login וב-requireStaff. מאשרים: מנהל / מנהל ארגון של אותו בית ספר בלבד, או מנהל-על (לכל בית ספר —
   גם כזה בלי מנהל). אישור דורש גם שהמייל אומת — מי שלא לחץ על קישור האימות לא יכול להתחבר ממילא. */

type PendingRow = { id: string; name: string; role: string; school_id: string | null; auth_id: string | null; approval_status?: string | null; created_at?: string | null }

async function loadPendingRequest(req: Request, id: string): Promise<PendingRow> {
  if (!(await hasApprovalStatus())) throw new AppError(503, 'בקשות הצטרפות דורשות את migrations/staff_signup_approval.sql')
  const { data } = await supabaseAdmin.from('users').select('*').eq('id', id).maybeSingle()
  const u = data as PendingRow | null
  /* אותה תגובה (404) לכל מי שאינו בקשה ממתינה שבסמכותך — לא חושפים משתמשים של בתי ספר אחרים */
  if (!u || u.role !== 'teacher' || u.approval_status !== 'pending' || !canManageJoinRequest(req.staff!, u.school_id)) {
    throw new AppError(404, 'בקשת ההצטרפות לא נמצאה')
  }
  return u
}

async function authEmailState(authId: string | null): Promise<{ email: string; verified: boolean }> {
  if (!authId) return { email: '', verified: false }
  const { data } = await supabaseAdmin.auth.admin.getUserById(authId)
  return { email: data?.user?.email ?? '', verified: !!data?.user?.email_confirmed_at }
}

staffRouter.get('/teacher-requests', async (req, res, next) => {
  try {
    requireAdminRole(req)
    if (!(await hasApprovalStatus())) { res.json({ requests: [] }); return }
    let q = supabaseAdmin.from('users').select('*').eq('role', 'teacher').eq('approval_status', 'pending')
    if (req.staff!.role !== 'super_admin') {
      if (!req.staff!.schoolId) { res.json({ requests: [] }); return }
      q = q.eq('school_id', req.staff!.schoolId)
    }
    const { data, error } = await q.limit(100)
    if (error) throw new AppError(500, 'שגיאה בשליפת בקשות: ' + error.message)
    const rows = (data ?? []) as PendingRow[]
    const schoolIds = [...new Set(rows.map((r) => r.school_id).filter((x): x is string => !!x))]
    const schoolNames = new Map<string, string>()
    if (schoolIds.length) {
      const { data: ss } = await supabaseAdmin.from('schools').select('id, name').in('id', schoolIds)
      for (const sc of (ss ?? []) as { id: string; name: string }[]) schoolNames.set(sc.id, sc.name)
    }
    const requests = await Promise.all(rows.map(async (r) => {
      const st = await authEmailState(r.auth_id)
      return {
        id: r.id, name: r.name, email: st.email, emailVerified: st.verified,
        schoolId: r.school_id, schoolName: (r.school_id && schoolNames.get(r.school_id)) || '',
        requestedAt: r.created_at ?? null,
      }
    }))
    res.json({ requests })
  } catch (err) {
    next(err)
  }
})

staffRouter.post('/teacher-requests/:id/approve', async (req, res, next) => {
  try {
    requireAdminRole(req)
    const u = await loadPendingRequest(req, req.params.id)
    const st = await authEmailState(u.auth_id)
    if (!st.verified) throw new AppError(409, 'המייל של המבקש/ת טרם אומת — אפשר לאשר רק אחרי שלחצו על קישור האימות')
    /* עדכון מותנה — לא מאשרים פעמיים/בתחרות עם דחייה */
    const { data: upd, error } = await supabaseAdmin
      .from('users').update({ approval_status: null, ...((await hasIsActive('users')) ? { is_active: true } : {}) })
      .eq('id', u.id).eq('approval_status', 'pending').select('id')
    if (error) throw new AppError(500, 'האישור נכשל: ' + error.message)
    if (!upd || upd.length !== 1) throw new AppError(404, 'בקשת ההצטרפות לא נמצאה')
    logInfo('[teacher-requests] אושרה בקשה', u.id, 'על ידי', req.staff!.userId)
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
})

staffRouter.post('/teacher-requests/:id/reject', async (req, res, next) => {
  try {
    requireAdminRole(req)
    const u = await loadPendingRequest(req, req.params.id)
    /* מוחקים רק שורה שעדיין ממתינה (מותנה), ואז את חשבון ה-Auth — הכתובת מתפנה להרשמה מחדש */
    const { data: del, error } = await supabaseAdmin
      .from('users').delete().eq('id', u.id).eq('approval_status', 'pending').select('id')
    if (error) throw new AppError(500, 'הדחייה נכשלה: ' + error.message)
    if (!del || del.length !== 1) throw new AppError(404, 'בקשת ההצטרפות לא נמצאה')
    if (u.auth_id) await supabaseAdmin.auth.admin.deleteUser(u.auth_id).catch(() => {})
    logInfo('[teacher-requests] נדחתה בקשה', u.id, 'על ידי', req.staff!.userId)
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
})

/* ── כיתות ── */

staffRouter.get('/classes', async (req, res, next) => {
  try {
    /* האם קיים מסך אנליטיקה לכיתות האלה (v2Linked): ארגון הדגמה מקבל כיתות DB פיקטיביות שאינן בעולם ההדגמה של האנליטיקה — בלי קישור, כדי שלא ינווט ל-404 */
    const link = await v2LinkFor(req)
    /* מצב הדגמה — הכיתה הווירטואלית בלבד (אותה כיתה כמו ברוסטר ובאנליטיקה) */
    if (isDemoGuest(req)) { res.json({ classes: demoClassesV2(req.staff!.userId).classes.map((c) => ({ ...c, ...link })) }); return }
    const withGrade = await hasGradeLabel()
    let query = supabaseAdmin.from('classes').select('*').order('name')
    if (isAdmin(req)) {
      /* מנהל-על (ללא school_id) → כל הכיתות; מנהל רגיל ללא school_id → ריק (בידוד דיירים) */
      if (req.staff!.role !== 'super_admin' && !req.staff!.schoolId) {
        res.json({ classes: [], ...link })
        return
      }
      if (req.staff!.schoolId) query = query.eq('school_id', req.staff!.schoolId)
    } else {
      /* מורה — רק כיתות שהוא מקושר אליהן (class_teachers / teacher_id) */
      const ids = await teacherClassIds(req.staff!.userId)
      query = query.in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000'])
    }
    const { data, error } = await query
    if (error) throw new AppError(500, 'שגיאה בשליפת כיתות: ' + error.message)
    const classes = (data ?? []) as unknown as (ClassRow & { is_active?: boolean; is_fictitious?: boolean; grade_level?: number | null })[]

    const ids = classes.map((c) => c.id)
    const teacherMap = await teachersByClass(ids)
    const { data: members } = await supabaseAdmin.from('class_members').select('class_id, users(role)').in('class_id', ids.length ? ids : ['_'])
    const studentCount = new Map<string, number>()
    for (const m of (members ?? []) as { class_id: string; users: { role: string } | { role: string }[] | null }[]) {
      const u = Array.isArray(m.users) ? m.users[0] : m.users
      if (u?.role === 'student') studentCount.set(m.class_id, (studentCount.get(m.class_id) ?? 0) + 1)
    }

    res.json({
      classes: classes.map((c) => ({
        id: c.id, name: c.name, slug: c.slug, url_code: c.url_code,
        gradeLabel: (withGrade ? c.grade_label : null) ?? c.name,
        gradeLevel: isValidGradeLevel(c.grade_level) ? c.grade_level : null,
        effectsLevel: effectLevelOf((c as { effects_level?: string | null }).effects_level),
        teachers: teacherMap.get(c.id) ?? [],
        studentCount: studentCount.get(c.id) ?? 0,
        is_active: c.is_active !== false,
        is_fictitious: c.is_fictitious === true,
        ...link,
      })),
    })
  } catch (err) {
    next(err)
  }
})

/* יצירת url_code ייחודי {schoolSlug}-{classSlug} */
async function uniqueUrlCode(schoolSlug: string, classSlug: string): Promise<string> {
  const base = `${schoolSlug}-${classSlug}`
  for (let i = 0; i < 50; i++) {
    const candidate = i === 0 ? base : `${base}-${i + 1}`
    const { data } = await supabaseAdmin.from('classes').select('id').eq('url_code', candidate).maybeSingle()
    if (!data) return candidate
  }
  return `${base}-${Date.now()}`
}

/* slug/url_code יציבים לאורך שנים; grade_label היא השכבה הנוכחית. ללא teacher_id (שיוך נפרד) */
const createClassSchema = z.object({
  name: z.string().min(1),
  slug: z.string().min(1).regex(/^[a-z0-9-]+$/),
  gradeLabel: z.string().optional(),
  /* שכבה כמספר 1–12 (א׳–י״ב); אופציונלי — אם חסר, נגזר מהתווית כשאפשר */
  gradeLevel: z.number().int().min(1).max(12).nullable().optional(),
})

staffRouter.post('/classes', async (req, res, next) => {
  try {
    const parsed = createClassSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'בקשה לא תקינה: ' + parsed.error.message)
    const { name, slug } = parsed.data
    const schoolId = req.staff!.schoolId
    if (!schoolId) throw new AppError(400, 'אין שיוך לבית ספר')

    const { data: school } = await supabaseAdmin.from('schools').select('slug').eq('id', schoolId).single()
    const url_code = await uniqueUrlCode(school?.slug ?? 'school', slug)
    const withActive = await hasIsActive('classes')
    const withGrade = await hasGradeLabel()
    const withCT = await hasClassTeachers()
    const gradeLabel = parsed.data.gradeLabel?.trim() || name

    const payload: Record<string, unknown> = { name, slug, school_id: schoolId, url_code }
    if (withActive) payload.is_active = true
    if (withGrade) payload.grade_label = gradeLabel
    if (await hasGradeLevel()) {
      const lvl = parsed.data.gradeLevel ?? gradeLevelFromLabel(gradeLabel)
      if (lvl !== null && lvl !== undefined) payload.grade_level = lvl
    }
    /* לפני המיגרציה teacher_id עדיין קיים (אולי NOT NULL) — משבצים את היוצר כברירת מחדל */
    if (!withCT) payload.teacher_id = req.staff!.userId

    const { data: cls, error } = await supabaseAdmin.from('classes').insert(payload).select('*').single()
    if (error || !cls) throw new AppError(500, 'יצירת הכיתה נכשלה: ' + (error?.message ?? ''))

    /* מודל חדש — היוצר (אם מורה) משויך דרך class_teachers */
    if (withCT && !isAdmin(req)) {
      /* היוצר מחנך הכיתה (is_homeroom=true, בלי מקצוע) — אחרת היה מאבד גישה לכיתה של עצמו.
         חל גם על מורה שנרשם לבד בלי מנהל. אם השיוך נכשל — מבטלים את הכיתה (לא משאירים כיתה יתומה). */
      const { error: linkErr } = await supabaseAdmin.from('class_teachers').insert({
        class_id: (cls as ClassRow).id, teacher_id: req.staff!.userId, subject: '', is_homeroom: true,
      })
      if (linkErr) {
        await supabaseAdmin.from('classes').delete().eq('id', (cls as ClassRow).id)
        throw new AppError(500, 'שיוך המורה לכיתה נכשל: ' + linkErr.message)
      }
    }
    res.status(201).json({ ok: true, class: { id: (cls as ClassRow).id, name: (cls as ClassRow).name, slug: (cls as ClassRow).slug, url_code: (cls as ClassRow).url_code } })
  } catch (err) {
    next(err)
  }
})

const patchClassSchema = z.object({
  name: z.string().min(1).optional(),
  gradeLabel: z.string().min(1).optional(),
  gradeLevel: z.number().int().min(1).max(12).nullable().optional(),
  /* עוצמת האפקטים בשיעורים של הכיתה */
  effectsLevel: z.enum(EFFECT_LEVELS).optional(),
})

staffRouter.patch('/classes/:id', async (req, res, next) => {
  try {
    await loadClassForAccess(req, req.params.id)
    const parsed = patchClassSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'בקשה לא תקינה')
    const patch: Record<string, unknown> = {}
    if (parsed.data.name !== undefined) patch.name = parsed.data.name
    if (parsed.data.gradeLabel !== undefined) {
      if (!(await hasGradeLabel())) throw new AppError(400, 'עדכון שכבה דורש את עמודת grade_label — הרץ את server/schema.sql')
      patch.grade_label = parsed.data.gradeLabel
    }
    if (parsed.data.gradeLevel !== undefined) {
      if (!(await hasGradeLevel())) throw new AppError(503, 'שדה השכבה דורש את migrations/analytics_capture.sql')
      patch.grade_level = parsed.data.gradeLevel
    }
    if (parsed.data.effectsLevel !== undefined) {
      if (!(await hasClassEffects())) throw new AppError(503, 'עוצמת האפקטים דורשת את migrations/game_feel.sql')
      patch.effects_level = parsed.data.effectsLevel
    }
    if (Object.keys(patch).length === 0) throw new AppError(400, 'אין שדות לעדכון')
    const { error } = await supabaseAdmin.from('classes').update(patch).eq('id', req.params.id)
    if (error) throw new AppError(500, 'שגיאה בעדכון הכיתה: ' + error.message)
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
})

/* POST /api/staff/classes/:id/promote — קידום שכבה בתחילת שנה (עדכון grade_label בלבד) */
/* קידום שכבה בתחילת שנה: בלי גוף → +1 (תקרה י״ב). אפשר לציין gradeLevel/gradeLabel מפורשים. */
const promoteSchema = z.object({ gradeLabel: z.string().min(1).optional(), gradeLevel: z.number().int().min(1).max(12).optional() })
staffRouter.post('/classes/:id/promote', async (req, res, next) => {
  try {
    const cls = await loadClassForAccess(req, req.params.id)
    const parsed = promoteSchema.safeParse(req.body ?? {})
    if (!parsed.success) throw new AppError(400, 'בקשה לא תקינה')
    const withLevel = await hasGradeLevel()
    const withLabel = await hasGradeLabel()
    if (!withLevel && !withLabel) throw new AppError(503, 'קידום שכבה דורש את migrations/analytics_capture.sql')

    const row = cls as unknown as { name: string; grade_label?: string | null; grade_level?: number | null }
    const currentLabel = (withLabel ? row.grade_label : null) ?? row.name
    const currentLevel = isValidGradeLevel(row.grade_level) ? row.grade_level : gradeLevelFromLabel(currentLabel)

    let newLevel: number | null
    let newLabel: string | undefined = parsed.data.gradeLabel
    if (parsed.data.gradeLevel !== undefined) {
      newLevel = parsed.data.gradeLevel
    } else if (newLabel) {
      newLevel = gradeLevelFromLabel(newLabel) ?? currentLevel
    } else {
      if (currentLevel === null) throw new AppError(400, 'לא הוגדרה שכבה לכיתה — הגדירו שכבה לפני קידום')
      newLevel = nextGradeLevel(currentLevel)
      if (newLevel === null) throw new AppError(400, 'הכיתה כבר בשכבת י״ב — אין לאן לקדם (אפשר להשבית את הכיתה)')
    }
    if (!newLabel && newLevel !== null) newLabel = labelWithLevel(currentLabel, newLevel)

    const patch: Record<string, unknown> = {}
    if (withLevel && newLevel !== null) patch.grade_level = newLevel
    if (withLabel && newLabel) patch.grade_label = newLabel
    if (Object.keys(patch).length === 0) throw new AppError(400, 'אין מה לעדכן')
    const { error } = await supabaseAdmin.from('classes').update(patch).eq('id', req.params.id)
    if (error) throw new AppError(500, 'שגיאה בקידום השכבה: ' + error.message)
    res.json({ ok: true, gradeLevel: newLevel, gradeLabel: newLabel ?? currentLabel })
  } catch (err) {
    next(err)
  }
})

/* ── שיוך מורים לכיתה (רבים-לרבים) ── */
const addClassTeacherSchema = z.object({
  teacherId: z.string().uuid(),
  /* מקצוע מהרשימה המשותפת (dropdown). subject טקסטואלי חופשי — legacy, מתקבל רק כשאין subjectCode. */
  subjectCode: z.string().optional(),
  subject: z.string().optional(),
  isHomeroom: z.boolean().optional(),
})

/* מי מנהל שיוך מורים בכיתה: מנהל/מנהל-על, או מחנך הכיתה. מורה מקצועי לא יכול להעניק לעצמו גישה. */
async function requireClassStaffManager(req: Request, classId: string): Promise<void> {
  if (isAdmin(req) || req.staff!.role === 'super_admin') return
  const viewer = await loadViewer(req)
  if (viewer.grants.get(classId)?.homeroom) return
  throw new AppError(403, 'שיוך מורים לכיתה זמין למחנך הכיתה או למנהל בלבד')
}

staffRouter.post('/classes/:id/teachers', async (req, res, next) => {
  try {
    const cls = await loadClassForAccess(req, req.params.id)
    const parsed = addClassTeacherSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'בקשה לא תקינה')
    if (!(await hasClassTeachers())) throw new AppError(400, 'שיוך מורים מרובים דורש את טבלת class_teachers — הרץ את migrations/analytics_foundations.sql')
    await requireClassStaffManager(req, cls.id)
    /* דגל מחנך מעניק גישה לכל המקצועות — רק מנהל יכול לסמן */
    if (parsed.data.isHomeroom && !isAdmin(req) && req.staff!.role !== 'super_admin') {
      throw new AppError(403, 'סימון מחנך/ת זמין למנהל בלבד')
    }
    if (parsed.data.subjectCode !== undefined && parsed.data.subjectCode !== '' && !isSubjectCode(parsed.data.subjectCode)) {
      throw new AppError(400, 'מקצוע לא מוכר')
    }
    /* המורה חייב להיות בבית הספר של הכיתה */
    const { data: t } = await supabaseAdmin.from('users').select('id, school_id, role').eq('id', parsed.data.teacherId).single()
    if (!t || (t as { role: string }).role !== 'teacher' || (t as { school_id: string | null }).school_id !== cls.school_id) {
      throw new AppError(400, 'המורה אינו שייך לבית הספר של הכיתה')
    }
    const code = parsed.data.subjectCode || null
    const subjRow = code ? await subjectByCode(code) : null
    const row: Record<string, unknown> = {
      class_id: cls.id,
      teacher_id: parsed.data.teacherId,
      /* עמודת הטקסט נשמרת מסונכרנת עם שם המקצוע (תאימות לקוד/דוחות ישנים) */
      subject: code ? (subjRow?.nameHe ?? subjectNameOf(code)) : (parsed.data.subject?.trim() ?? ''),
    }
    if (subjRow && (await hasClassTeacherSubjectId())) row.subject_id = subjRow.id
    if (parsed.data.isHomeroom && (await hasHomeroom())) row.is_homeroom = true
    const { error } = await supabaseAdmin.from('class_teachers').insert(row)
    if (error && !/duplicate key/i.test(error.message)) throw new AppError(500, 'שיוך המורה נכשל: ' + error.message)
    res.status(201).json({ ok: true })
  } catch (err) {
    next(err)
  }
})

staffRouter.delete('/classes/:id/teachers/:teacherId', async (req, res, next) => {
  try {
    const cls = await loadClassForAccess(req, req.params.id)
    if (!(await hasClassTeachers())) throw new AppError(400, 'דורש את טבלת class_teachers — הרץ את migrations/analytics_foundations.sql')
    await requireClassStaffManager(req, cls.id)
    const { error } = await supabaseAdmin.from('class_teachers').delete().eq('class_id', cls.id).eq('teacher_id', req.params.teacherId)
    if (error) throw new AppError(500, 'הסרת השיוך נכשלה: ' + error.message)
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
})

async function setClassActive(req: Request, classId: string, active: boolean, res: import('express').Response) {
  await loadClassForAccess(req, classId)
  if (!(await hasIsActive('classes'))) requireMigration()
  const { error } = await supabaseAdmin.from('classes').update({ is_active: active }).eq('id', classId)
  if (error) throw new AppError(500, 'שגיאה בעדכון הכיתה: ' + error.message)
  res.json({ ok: true })
}
staffRouter.post('/classes/:id/deactivate', async (req, res, next) => {
  try { await setClassActive(req, req.params.id, false, res) } catch (e) { next(e) }
})
staffRouter.post('/classes/:id/reactivate', async (req, res, next) => {
  try { await setClassActive(req, req.params.id, true, res) } catch (e) { next(e) }
})

/* ── תלמידים ── */

/* GET /api/staff/students — כל התלמידים בכיתות הנגישות (דף "תלמידים" השטוח).
   מנהל → בית ספרו; מורה → כיתותיו. כולל קוד כיתה (url_code), PIN, מגדר ופעילות אחרונה. */
staffRouter.get('/students', async (req, res, next) => {
  try {
    /* האם קיים עמוד תלמיד/ה באנליטיקה לתלמידים האלה (v2Linked + הסיבה): ארגון הדגמה מקבל תלמידי DB פיקטיביים שאינם בעולם ההדגמה — בלי קישור, כדי שלא ינווט ל-404 */
    const link = await v2LinkFor(req)
    /* מצב הדגמה — תלמידי עולם ההדגמה של האנליטיקה (אותם מזהים, כדי שהמעבר לעמוד התלמיד/ה לא יחזיר 404) */
    if (isDemoGuest(req)) { res.json({ ...demoRosterV2(new Date()), ...link }); return }
    const withGrade = await hasGradeLabel()
    const withActive = await hasIsActive('users')

    /* כיתות נגישות */
    let cq = supabaseAdmin.from('classes').select('*')
    if (isAdmin(req)) {
      if (req.staff!.role !== 'super_admin' && !req.staff!.schoolId) {
        res.json({ students: [], ...link })
        return
      }
      if (req.staff!.schoolId) cq = cq.eq('school_id', req.staff!.schoolId)
    } else {
      const ids = await teacherClassIds(req.staff!.userId)
      cq = cq.in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000'])
    }
    const { data: clsData, error: clsErr } = await cq
    if (clsErr) throw new AppError(500, 'שגיאה בשליפת כיתות: ' + clsErr.message)
    const classes = (clsData ?? []) as unknown as { id: string; name: string; grade_label?: string | null; url_code: string }[]
    const classById = new Map(classes.map((c) => [c.id, c]))
    const classIds = classes.map((c) => c.id)
    if (classIds.length === 0) { res.json({ students: [], ...link }); return }

    /* תלמידי הכיתות */
    const sCols = ['id', 'name', 'role', 'pin']
    if (withActive) sCols.push('is_active')
    if (await hasFictitious()) sCols.push('is_fictitious')
    const sel: string = `class_id, users(${sCols.join(', ')})`
    const { data: membersRaw, error: mErr } = await supabaseAdmin.from('class_members').select(sel).in('class_id', classIds)
    if (mErr) throw new AppError(500, 'שגיאה בשליפת תלמידים: ' + mErr.message)
    type SUser = { id: string; name: string; role: string; pin?: string | null; is_active?: boolean; is_fictitious?: boolean }
    const members = (membersRaw ?? []) as unknown as { class_id: string; users: SUser | SUser[] | null }[]

    const students = members
      .map((m) => ({ classId: m.class_id, u: Array.isArray(m.users) ? m.users[0] : m.users }))
      .filter((x): x is { classId: string; u: SUser } => !!x.u && x.u.role === 'student')
      .map(({ classId, u }) => {
        const c = classById.get(classId)
        return {
          id: u.id, name: u.name,
          classId: classId,
          class: (withGrade ? c?.grade_label : null) ?? c?.name ?? '',
          classCode: c?.url_code ?? '',
          /* לעולם לא חושפים hash גולמי לממשק; PIN גלוי ישן עדיין מוצג עד שישודרג, ואיפוס מחזיר PIN חדש חד-פעמית */
          secret: u.pin && !isHashedPin(u.pin) ? u.pin : null,
          isActive: u.is_active !== false,
          isFictitious: u.is_fictitious === true,
          lastActive: null as string | null,
        }
      })

    /* פעילות אחרונה — started_at האחרון לכל תלמיד */
    const userIds = [...new Set(students.map((s) => s.id))]
    if (userIds.length) {
      const { data: sess } = await supabaseAdmin
        .from('sessions')
        .select('user_id, started_at')
        .in('user_id', userIds)
        .order('started_at', { ascending: false })
      const last = new Map<string, string>()
      for (const r of (sess ?? []) as { user_id: string; started_at: string }[]) {
        if (!last.has(r.user_id)) last.set(r.user_id, r.started_at)
      }
      students.forEach((s) => { s.lastActive = last.get(s.id) ?? null })
    }

    res.json({ students, ...link })
  } catch (err) {
    next(err)
  }
})

staffRouter.get('/classes/:id/students', async (req, res, next) => {
  try {
    await loadClassForAccess(req, req.params.id)
    const withActive = await hasIsActive('users')
    const cols = ['id', 'name', 'role']
    if (withActive) cols.push('is_active')
    if (await hasFictitious()) cols.push('is_fictitious')
    const sel: string = `users(${cols.join(', ')})`
    const { data: membersRaw, error } = await supabaseAdmin
      .from('class_members')
      .select(sel)
      .eq('class_id', req.params.id)
    if (error) throw new AppError(500, 'שגיאה בשליפת תלמידים: ' + error.message)
    type UserRow = { id: string; name: string; role: string; is_active?: boolean; is_fictitious?: boolean }
    const members = (membersRaw ?? []) as unknown as { users: UserRow | UserRow[] }[]
    const students = members
      .map((m) => (Array.isArray(m.users) ? m.users[0] : m.users))
      .filter(Boolean)
      .filter((u: { role: string }) => u.role === 'student')
      .map((u: UserRow) => ({ id: u.id, name: u.name, is_active: u.is_active !== false, is_fictitious: u.is_fictitious === true }))
    res.json({ students })
  } catch (err) {
    next(err)
  }
})

/* יצירת תלמיד בודד ברשומת users + class_members; שומר PIN מגובב ב-DB ומחזיר PIN גלוי פעם אחת למורה */
async function createStudent(name: string, schoolId: string | null, classId: string): Promise<{ id: string; name: string; pin: string }> {
  const pin = rndPin()
  const withActive = await hasIsActive('users')
  const payload: Record<string, unknown> = { name, role: 'student', pin: hashPin(pin), school_id: schoolId }
  if (withActive) payload.is_active = true
  const { data: student, error } = await supabaseAdmin.from('users').insert(payload).select('id, name').single()
  if (error || !student) throw new AppError(500, 'יצירת התלמיד נכשלה: ' + (error?.message ?? ''))
  const { error: mErr } = await supabaseAdmin.from('class_members').insert({ class_id: classId, user_id: student.id })
  if (mErr) {
    await supabaseAdmin.from('users').delete().eq('id', student.id)
    throw new AppError(500, 'שיוך התלמיד לכיתה נכשל: ' + mErr.message)
  }
  return { id: student.id, name: student.name, pin }
}

/* מגדר התלמיד לא נאסף יותר (לשון רבים אחידה) — שדה gender מקליינט ישן מתעלמים ממנו */
const addStudentSchema = z.object({ name: z.string().min(1) })

staffRouter.post('/classes/:id/students', async (req, res, next) => {
  try {
    const cls = await loadClassForAccess(req, req.params.id)
    const parsed = addStudentSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'חסר שם תלמיד')
    const created = await createStudent(parsed.data.name.trim(), cls.school_id, cls.id)
    res.status(201).json({ ok: true, student: created })
  } catch (err) {
    next(err)
  }
})

const bulkSchema = z.object({ classId: z.string().uuid(), names: z.array(z.string()) })

staffRouter.post('/students/bulk', async (req, res, next) => {
  try {
    const parsed = bulkSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'בקשה לא תקינה')
    const cls = await loadClassForAccess(req, parsed.data.classId)
    const names = parsed.data.names.map((n) => n.trim()).filter(Boolean)
    if (names.length === 0) throw new AppError(400, 'הרשימה ריקה')
    if (names.length > 100) throw new AppError(400, 'מקסימום 100 תלמידים בבת אחת')
    const created: { id: string; name: string; pin: string }[] = []
    for (const name of names) created.push(await createStudent(name, cls.school_id, cls.id))
    res.status(201).json({ ok: true, students: created })
  } catch (err) {
    next(err)
  }
})

/* גישת צוות לתלמיד — דרך כיתה כלשהי שלו (מורה: כיתה שלו; מנהל: בית ספרו) */
async function assertStudentAccess(req: Request, studentId: string) {
  const student = await loadSchoolUser(req, studentId, 'student')
  const { data: memberships } = await supabaseAdmin.from('class_members').select('class_id').eq('user_id', studentId)
  const classIds = (memberships ?? []).map((m) => m.class_id)
  if (req.staff!.role === 'super_admin') return student
  if (isAdmin(req)) {
    if (student.school_id !== req.staff!.schoolId) throw new AppError(403, 'התלמיד אינו בבית ספרך')
    return student
  }
  /* מורה — חייב שהתלמיד יהיה באחת מכיתותיו (class_teachers / teacher_id) */
  if (classIds.length === 0) throw new AppError(403, 'אין לך גישה לתלמיד זה')
  const ownIds = new Set(await teacherClassIds(req.staff!.userId))
  if (!classIds.some((id) => ownIds.has(id))) throw new AppError(403, 'אין לך גישה לתלמיד זה')
  return student
}

staffRouter.post('/students/:id/reset-pin', async (req, res, next) => {
  try {
    await assertStudentAccess(req, req.params.id)
    const pin = rndPin()
    const { error } = await supabaseAdmin.from('users').update({ pin: hashPin(pin) }).eq('id', req.params.id)
    if (error) throw new AppError(500, 'שגיאה באיפוס PIN: ' + error.message)
    res.json({ ok: true, pin })
  } catch (err) {
    next(err)
  }
})

staffRouter.post('/students/:id/deactivate', async (req, res, next) => {
  try { await assertStudentAccess(req, req.params.id); await setUserActive(req, req.params.id, 'student', false, res) } catch (e) { next(e) }
})
staffRouter.post('/students/:id/reactivate', async (req, res, next) => {
  try { await assertStudentAccess(req, req.params.id); await setUserActive(req, req.params.id, 'student', true, res) } catch (e) { next(e) }
})

const patchStudentSchema = z.object({
  name: z.string().min(1).optional(),
  moveToClassId: z.string().uuid().optional(),
})

staffRouter.patch('/students/:id', async (req, res, next) => {
  try {
    await assertStudentAccess(req, req.params.id)
    const parsed = patchStudentSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, 'בקשה לא תקינה')
    if (parsed.data.name !== undefined) {
      const { error } = await supabaseAdmin.from('users').update({ name: parsed.data.name }).eq('id', req.params.id)
      if (error) throw new AppError(500, 'שגיאה בעדכון השם: ' + error.message)
    }
    if (parsed.data.moveToClassId) {
      await loadClassForAccess(req, parsed.data.moveToClassId) /* ודא גישה ליעד */
      await supabaseAdmin.from('class_members').delete().eq('user_id', req.params.id)
      const { error } = await supabaseAdmin.from('class_members').insert({ class_id: parsed.data.moveToClassId, user_id: req.params.id })
      if (error) throw new AppError(500, 'שגיאה בהעברת התלמיד: ' + error.message)
    }
    res.json({ ok: true })
  } catch (err) {
    next(err)
  }
})
