import type { Request, Response, NextFunction } from 'express'
import { AppError } from '../middleware/errors.js'
import { supabaseAdmin } from './supabase.js'
import { clientIp, ipHash, logGeneration, notifyCost } from './genGuard.js'
import { warn } from './log.js'
import { israelDay, israelLocalToUtc } from '../../../src/shared/lib/lessonState.js'

/* ── תקרה יומית לפעולות בתשלום ──────────────────────────────────────────────
   כל נתיב שקורא למודל שפה או יוצר תמונה "מחייב" את התקציב לפני שהוא מתחיל (chargePaid).
   התקציב נמדד באגורות ליום (יום ישראלי), לפי הערכת עלות לכל פעולה (PAID_COST).

   ארבע תקרות:
   · מורה רשום: לכל חשבון.
   · מבקר בלי חשבון ומורה אורח: לכל כתובת רשת (חשבון האורח משותף לכולם, ועוגיית המבקר
     נמחקת בלחיצה, ולכן רק הכתובת מזהה).
   · כל המבקרים יחד: מה שמוכנים להפסיד ביום על שימוש בלי הרשמה. כשהיא מתמלאת, מורים
     רשומים ממשיכים לעבוד כרגיל.
   · כל המערכת: מפסק אחרון.
   מנהל-על לא נחסם (נספר בסך הכול).

   המונים בזיכרון. כדי שלא יתאפסו בכל הפעלה מחדש של השרת, ההוצאה של היום נטענת פעם
   אחת מיומן הפעולות (gen_log), שכל חיוב נכתב אליו. טעינה שנכשלה לא עוצרת את השרת:
   ממשיכים עם מה שנספר מאז ההפעלה, ומנסים שוב אחרי כמה דקות.

   כיבוי: PAID_BUDGET=0 (סופרים ורושמים, לא חוסמים). */

export type PaidOp = 'lesson' | 'image' | 'imageEdit' | 'audio' | 'variant' | 'refine' | 'enhance' | 'shorten' | 'objectives' | 'analysis'

/* הערכת עלות לפעולה אחת, באגורות. אלה הערכות ולא מדידה: שיעור = הטקסט בלבד (היצירה,
   הבטיחות, העובדות והניסוח); תמונה = יצירה ובקרת ראייה; imageEdit = עריכת תמונה ב-Gemini Hero (~$0.067 ≈ 25 אג׳).
   variant = יחידה אחת של גרסה אישית (ראו VARIANT_UNITS): מחויב רק מה שנכתב בפועל. */
export const PAID_COST: Record<PaidOp, number> = {
  lesson: 80,
  image: 6, // Runware Qwen-Image (20 steps) + review, estimated in agorot
  imageEdit: 25,
  audio: 1,
  variant: 5,
  refine: 15,
  enhance: 8,
  shorten: 3,
  objectives: 2,
  analysis: 5,
}

/* גרסה אישית מורכבת מחלקים שנכתבים פעם אחת לכל רמה ומשותפים בין התלמידים (lib/variantShare.ts).
   טקסט הסיפור לרמת טקסט אחת = 3 יחידות (כתיבה והגהה, שתיהן ב-Sonnet);
   קריאה שכותבת אתגרים = יחידה (החלק הקבוע של הכתיבה ושל הבדיקה), ועוד יחידה לכל אתגר.
   תלמיד שכל החלקים שלו כבר נכתבו לתלמיד אחר: 0 יחידות, בלי קריאה למודל ובלי חיוב. */
export const VARIANT_UNITS = { text: 3, puzzleCall: 1, puzzle: 1 } as const
export function variantUnits(toMake: { text: boolean; puzzles: number }): number {
  return (toMake.text ? VARIANT_UNITS.text : 0) + (toMake.puzzles > 0 ? VARIANT_UNITS.puzzleCall + toMake.puzzles * VARIANT_UNITS.puzzle : 0)
}

/* שם האירוע ביומן. 'generate' נשאר לשיעור חדש, כדי שהספירה של מסך מנהל-העל לא תשתנה */
const LEDGER_EVENT: Record<PaidOp, string> = {
  lesson: 'generate', image: 'image', imageEdit: 'image_edit', audio: 'audio', variant: 'variant', refine: 'refine', enhance: 'enhance', shorten: 'shorten', objectives: 'objectives', analysis: 'analysis',
}

export interface BudgetLimits {
  staff: number          /* מורה רשום, ליום */
  visitor: number        /* כתובת רשת אחת של מבקר או מורה אורח, ליום */
  visitorsTotal: number  /* כל המבקרים והאורחים יחד, ליום */
  total: number          /* כל המערכת, ליום */
}

/* תקרות יומיות מותאמות לכלכלת יחידה (₪15/יום למורה, ₪3/יום למבקר, ₪15/יום לכל המבקרים, ₪150/יום מערכת) */
export const DEFAULT_LIMITS: BudgetLimits = { staff: 1500, visitor: 300, visitorsTotal: 1500, total: 15000 }
/* תקרה חודשית למורה רשום (₪20/חודש — שומר על רווחיות גולמית מול מנוי ₪29–₪39) */
export const DEFAULT_STAFF_MONTHLY_AGOROT = 2000

export function staffMonthlyLimitFromEnv(env: Record<string, string | undefined> = process.env): number {
  const raw = env.BUDGET_STAFF_MONTHLY_AGOROT?.trim()
  if (!raw) return DEFAULT_STAFF_MONTHLY_AGOROT
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : DEFAULT_STAFF_MONTHLY_AGOROT
}

const LIMIT_ENV: Record<keyof BudgetLimits, string> = {
  staff: 'BUDGET_STAFF_DAILY_AGOROT',
  visitor: 'BUDGET_VISITOR_DAILY_AGOROT',
  visitorsTotal: 'BUDGET_VISITORS_TOTAL_DAILY_AGOROT',
  total: 'BUDGET_TOTAL_DAILY_AGOROT',
}

/* ערך ריק, שלילי או לא מספרי: ברירת המחדל. 0 סוגר את התקרה הזאת לגמרי. */
export function limitsFromEnv(env: Record<string, string | undefined> = process.env): BudgetLimits {
  const out = { ...DEFAULT_LIMITS }
  for (const k of Object.keys(LIMIT_ENV) as (keyof BudgetLimits)[]) {
    const raw = env[LIMIT_ENV[k]]?.trim()
    if (!raw) continue
    const n = Number(raw)
    if (Number.isFinite(n) && n >= 0) out[k] = Math.floor(n)
  }
  return out
}

export type ActorKind = 'staff' | 'visitor' | 'exempt'
export interface BudgetActor { kind: ActorKind; key: string }
export type BlockReason = 'actor' | 'visitors' | 'total'

export const POOL_VISITORS = '#visitors'
export const POOL_TOTAL = '#total'

const poolsOf = (a: BudgetActor): string[] => (a.kind === 'visitor' ? [a.key, POOL_VISITORS, POOL_TOTAL] : [a.key, POOL_TOTAL])

/* ── הליבה: מונים ליום אחד. טהורה (בלי שעון ובלי רשת), נבדקת ישירות ── */
export function createBudgetCore(deps: { now: () => number; limits: () => BudgetLimits }) {
  let day = ''
  const spent = new Map<string, number>()
  const roll = (): void => {
    const d = israelDay(new Date(deps.now()))
    if (d !== day) { day = d; spent.clear() }
  }
  const get = (k: string): number => spent.get(k) ?? 0
  const add = (k: string, n: number): void => { spent.set(k, get(k) + n) }
  return {
    day(): string { roll(); return day },
    spentOf(key: string): number { roll(); return get(key) },
    /* בדיקה וחיוב בצעד סינכרוני אחד, כך ששתי בקשות במקביל לא עוברות יחד את התקרה.
       headroom: מקום שחייב להישאר אחרי הפעולה (לא מחויב). שיעור חדש דורש מקום גם לתמונות
       שלו, כדי שלא ייווצר שיעור שהתקציב נגמר לפני התמונות. */
    charge(actor: BudgetActor, cost: number, headroom = 0): BlockReason | null {
      roll()
      if (actor.kind !== 'exempt') {
        const lim = deps.limits()
        const need = cost + headroom
        if (get(actor.key) + need > (actor.kind === 'visitor' ? lim.visitor : lim.staff)) return 'actor'
        if (actor.kind === 'visitor' && get(POOL_VISITORS) + need > lim.visitorsTotal) return 'visitors'
        if (get(POOL_TOTAL) + need > lim.total) return 'total'
      }
      for (const k of poolsOf(actor)) add(k, cost)
      return null
    },
    /* הוספה בלי בדיקה: ההוצאה של היום שנטענה מהיומן, או ספירה כשהתקרה כבויה */
    restore(actor: BudgetActor, cost: number): void {
      roll()
      for (const k of poolsOf(actor)) add(k, cost)
    },
    reset(): void { day = ''; spent.clear() },
  }
}

/* ── היומן: ההוצאה של היום, כדי שהמונים ישרדו הפעלה מחדש ── */
export interface LedgerRow { event: string; actorType: string; actorId: string; ipHash: string | null; cost: number }
export interface BudgetLedger {
  /* כל השורות מ-sinceIso (כולל) ועד beforeIso (לא כולל) */
  load(sinceIso: string, beforeIso: string): Promise<LedgerRow[]>
}

const LEDGER_PAGE = 1000 /* PostgREST מחזיר עד 1000 שורות לבקשה */
const LEDGER_MAX_PAGES = 20

export const genLogLedger: BudgetLedger = {
  async load(sinceIso, beforeIso) {
    const out: LedgerRow[] = []
    for (let page = 0; page < LEDGER_MAX_PAGES; page++) {
      const { data, error } = await supabaseAdmin
        .from('gen_log')
        .select('event, actor_type, actor_id, ip_hash, est_cost_agorot')
        .gte('created_at', sinceIso)
        .lt('created_at', beforeIso)
        .order('id', { ascending: true })
        .range(page * LEDGER_PAGE, page * LEDGER_PAGE + LEDGER_PAGE - 1)
      if (error) throw new Error(error.message)
      const rows = (data ?? []) as { event: string; actor_type: string; actor_id: string; ip_hash: string | null; est_cost_agorot: number | null }[]
      for (const r of rows) out.push({ event: r.event, actorType: r.actor_type, actorId: r.actor_id, ipHash: r.ip_hash, cost: r.est_cost_agorot ?? 0 })
      if (rows.length < LEDGER_PAGE) break
    }
    return out
  },
}

/* שורה ביומן → מי חויב. מורה רשום לפי החשבון; כל השאר לפי כתובת הרשת */
export function actorOfLedgerRow(r: LedgerRow): BudgetActor {
  if (r.actorType === 'staff') return { kind: 'staff', key: 'u:' + r.actorId }
  return { kind: 'visitor', key: 'ip:' + (r.ipHash ?? 'unknown') }
}

export const BUDGET_CODE = 'DAILY_LIMIT'
export const BUDGET_MESSAGE = {
  staff: 'הגעתם למכסה היומית של יצירה בחשבון הזה. המכסה מתחדשת בחצות.',
  visitor: 'הגעתם למכסה היומית של יצירה בלי הרשמה. כדי להמשיך היום, הירשמו או היכנסו לחשבון.',
  visitors: 'היצירה בלי הרשמה הגיעה היום למכסה שלה. כדי להמשיך היום, הירשמו או היכנסו לחשבון.',
  total: 'המערכת הגיעה היום למכסת היצירה שלה. נסו שוב מחר.',
} as const

export function budgetMessage(actor: BudgetActor, reason: BlockReason): string {
  if (reason === 'visitors') return BUDGET_MESSAGE.visitors
  if (reason === 'total') return BUDGET_MESSAGE.total
  return actor.kind === 'visitor' ? BUDGET_MESSAGE.visitor : BUDGET_MESSAGE.staff
}

const SEED_WAIT_MS = 3000        /* כמה מחכה בקשה לטעינת היומן לפני שהיא ממשיכה בלעדיה */
const SEED_RETRY_MS = 5 * 60_000 /* אחרי טעינה שנכשלה */

const shekels = (agorot: number): string => '₪' + (agorot / 100).toFixed(2)

export interface PaidBudgetDeps {
  now?: () => number
  limits?: () => BudgetLimits
  enabled?: () => boolean
  ledger?: BudgetLedger | null
  seedWaitMs?: number
  /* סף התראה באגורות (0 = בלי התראה) והשולח שלה */
  alertThreshold?: () => number
  notify?: (msg: string) => void
  log?: (msg: string) => void
}

/* ── השירות: הליבה + טעינה מהיומן + התראות. נבנה פעם אחת (paidBudget), ובבדיקות עם תלויות מוזרקות ── */
export function createPaidBudget(deps: PaidBudgetDeps = {}) {
  const now = deps.now ?? Date.now
  const limits = deps.limits ?? (() => limitsFromEnv())
  const enabled = deps.enabled ?? (() => process.env.PAID_BUDGET !== '0')
  const ledger = deps.ledger ?? null
  const seedWaitMs = deps.seedWaitMs ?? SEED_WAIT_MS
  const alertThreshold = deps.alertThreshold ?? (() => Number(process.env.COST_ALERT_THRESHOLD_AGOROT ?? 0) || 0)
  const notify = deps.notify ?? notifyCost
  const log = deps.log ?? ((m: string) => warn(m))
  const core = createBudgetCore({ now, limits })

  /* מה שכבר דווח היום (חסימה ראשונה לכל מפתח, התראת הסף), כדי לא להציף את הלוג */
  let notedDay = ''
  const noted = new Set<string>()
  const firstToday = (tag: string): boolean => {
    const d = core.day()
    if (d !== notedDay) { notedDay = d; noted.clear() }
    if (noted.has(tag)) return false
    noted.add(tag)
    return true
  }

  /* טעינת ההוצאה של היום מהיומן: פעם אחת לתהליך. נקודת החיתוך קבועה (הרגע של הניסיון הראשון),
     כך שניסיון חוזר לא סופר שוב חיובים שכבר נספרו בזיכרון. */
  let seedCutoff = 0
  let seedDone = false
  let seedLastTry = 0
  let seedInflight: Promise<void> | null = null
  const seed = (): Promise<void> => {
    if (!ledger || seedDone) return Promise.resolve()
    if (seedInflight) return seedInflight
    const t = now()
    if (seedCutoff && t - seedLastTry < SEED_RETRY_MS) return Promise.resolve()
    if (!seedCutoff) seedCutoff = t
    seedLastTry = t
    const cutoffDay = israelDay(new Date(seedCutoff))
    if (core.day() !== cutoffDay) { seedDone = true; return Promise.resolve() } /* היום התחלף: אין מה לטעון */
    const [y, m, d] = cutoffDay.split('-').map(Number)
    const since = israelLocalToUtc(y, m, d, 0, 0).toISOString()
    seedInflight = ledger.load(since, new Date(seedCutoff).toISOString())
      .then((rows) => {
        seedDone = true
        if (core.day() !== cutoffDay) return
        for (const r of rows) {
          if (r.event === 'claim' || !(r.cost > 0)) continue
          core.restore(actorOfLedgerRow(r), r.cost)
        }
      })
      .catch((err: unknown) => { log(`[budget] טעינת ההוצאה של היום מהיומן נכשלה, ממשיכים בלעדיה: ${err instanceof Error ? err.message : String(err)}`) })
      .finally(() => { seedInflight = null })
    return seedInflight
  }
  const waitForSeed = async (): Promise<void> => {
    if (!ledger || seedDone) return
    const p = seed()
    if (seedDone) return
    let timer: NodeJS.Timeout | undefined
    await Promise.race([p, new Promise<void>((resolve) => { timer = setTimeout(resolve, seedWaitMs); timer.unref?.() })])
    if (timer) clearTimeout(timer)
  }

  const afterCharge = (): void => {
    const threshold = alertThreshold()
    if (!threshold) return
    const total = core.spentOf(POOL_TOTAL)
    if (total >= threshold && firstToday('alert:threshold')) {
      notify(`HoloAcademy: העלות המשוערת של היום חצתה את הסף: ${shekels(total)} (סף: ${shekels(threshold)})`)
    }
  }

  return {
    core,
    /* מחייב את התקציב לפני פעולה בתשלום. מחזיר את העלות שחויבה, או זורק 429 כשאחת התקרות מלאה. */
    async charge(actor: BudgetActor, op: PaidOp, opts: { units?: number; headroom?: number } = {}): Promise<number> {
      const units = Math.floor(opts.units ?? 1)
      if (!(units > 0)) return 0
      const cost = PAID_COST[op] * units
      await waitForSeed()
      if (!enabled()) { core.restore(actor, cost); afterCharge(); return cost }
      const blocked = core.charge(actor, cost, opts.headroom ?? 0)
      if (blocked) {
        if (blocked === 'actor') {
          if (firstToday('block:' + actor.key)) log(`[budget] תקרה יומית: ${actor.key} (${shekels(core.spentOf(actor.key))})`)
        } else if (firstToday('block:' + blocked)) {
          const lim = limits()
          const msg = blocked === 'visitors'
            ? `HoloAcademy: היצירה בלי הרשמה נחסמה עד חצות. התקרה היומית של כל המבקרים מלאה: ${shekels(core.spentOf(POOL_VISITORS))} מתוך ${shekels(lim.visitorsTotal)}`
            : `HoloAcademy: כל הפעולות בתשלום נחסמו עד חצות. התקרה היומית של המערכת מלאה: ${shekels(core.spentOf(POOL_TOTAL))} מתוך ${shekels(lim.total)}`
          log('[budget] ' + msg)
          notify(msg)
        }
        throw new AppError(429, budgetMessage(actor, blocked), BUDGET_CODE)
      }
      afterCharge()
      return cost
    },
    /* תמונת מצב למסך מנהל-העל */
    status() {
      return { day: core.day(), enabled: enabled(), limits: limits(), visitorsSpent: core.spentOf(POOL_VISITORS), totalSpent: core.spentOf(POOL_TOTAL) }
    },
  }
}

const underTest = (): boolean => process.env.NODE_ENV === 'test' || !!process.env.VITEST

/* המופע של השרת. בבדיקות: בלי יומן (אין מסד), המונים בזיכרון בלבד */
let live = createPaidBudget({ ledger: underTest() ? null : genLogLedger })
export function resetPaidBudgetForTests(): void { live = createPaidBudget({ ledger: null }) }
export function paidBudgetStatus() { return live.status() }

/* מי משלם: מורה רשום לפי החשבון; מורה אורח ומבקר בלי חשבון לפי כתובת הרשת; מנהל-על פטור */
export function budgetActorOf(req: Request): BudgetActor {
  const s = req.staff
  if (s?.role === 'super_admin') return { kind: 'exempt', key: 'u:' + s.userId }
  if (s && !s.isGuest) return { kind: 'staff', key: 'u:' + s.userId }
  return { kind: 'visitor', key: 'ip:' + ipHash(clientIp(req)) }
}

export interface PaidCharge {
  cost: number
  /* רישום ביומן. נקרא פעם אחת; כשיש defer, אחרי שמזהה השיעור ידוע */
  record(questId?: string | null): void
}

/* תקרה חודשית פר-מורה רשום (נטענת מ-gen_log לחודש הישראלי הנוכחי ומקוששת ל-10 דקות) */
const monthlyCache = new Map<string, { month: string; spent: number; at: number }>()
const MONTHLY_CACHE_TTL_MS = 600_000
const MONTHLY_LIMIT_MSG = 'הגעתם לתקרת השימוש החודשית בחשבון. התקרה מתאפסת בתחילת החודש הבא — לתיאום הגדלה פנו לתמיכה.'

async function checkStaffMonthlyBudget(userId: string, cost: number): Promise<void> {
  if (underTest() || process.env.PAID_BUDGET === '0' || cost <= 0) return
  const limit = staffMonthlyLimitFromEnv()
  if (limit === 0) throw new AppError(429, MONTHLY_LIMIT_MSG, BUDGET_CODE)
  const month = israelDay(new Date()).slice(0, 7)
  const hit = monthlyCache.get(userId)
  let spent = 0
  if (hit && hit.month === month && Date.now() - hit.at < MONTHLY_CACHE_TTL_MS) {
    spent = hit.spent
  } else {
    try {
      const [yy, mm] = month.split('-').map(Number)
      const monthStartIso = israelLocalToUtc(yy, mm, 1, 0, 0).toISOString()
      const { data, error } = await supabaseAdmin
        .from('gen_log')
        .select('est_cost_agorot')
        .eq('actor_type', 'staff')
        .eq('actor_id', userId)
        .gte('created_at', monthStartIso)
        .limit(5000)
      if (!error && Array.isArray(data)) {
        spent = data.reduce((sum, r) => sum + (Number((r as { est_cost_agorot?: number | null }).est_cost_agorot) || 0), 0)
      }
      monthlyCache.set(userId, { month, spent, at: Date.now() })
    } catch { /* fail-open if ledger temporarily unavailable; daily cap still enforces */ }
  }
  if (spent + cost > limit) {
    throw new AppError(429, MONTHLY_LIMIT_MSG, BUDGET_CODE)
  }
  monthlyCache.set(userId, { month, spent: spent + cost, at: Date.now() })
}

/* חיוב לפני פעולה בתשלום בנתיב. זורק 429 (code: DAILY_LIMIT) כשהתקרה מלאה, ואז שום קריאה בתשלום לא יוצאת.
   בלי defer החיוב נרשם ביומן מיד; עם defer הנתיב קורא ל-record כשמזהה השיעור ידוע. */
export async function chargePaid(
  req: Request,
  op: PaidOp,
  opts: { units?: number; headroom?: number; questId?: string | null; defer?: boolean } = {},
): Promise<PaidCharge> {
  const actor = budgetActorOf(req)
  const units = Math.floor(opts.units ?? 1)
  if (actor.kind === 'staff' && req.staff?.userId && units > 0) {
    await checkStaffMonthlyBudget(req.staff.userId, PAID_COST[op] * units)
  }
  const cost = await live.charge(actor, op, opts)
  let recorded = false
  const record = (questId?: string | null): void => {
    if (recorded || cost <= 0) return
    recorded = true
    void logGeneration({
      event: LEDGER_EVENT[op],
      actorType: req.staff ? (req.staff.isGuest ? 'guest' : 'staff') : 'anon',
      actorId: req.staff?.userId ?? req.anonId ?? 'anon',
      ip: clientIp(req),
      questId: questId ?? opts.questId ?? null,
      costAgorot: cost,
    })
  }
  if (!opts.defer) record()
  return { cost, record }
}

/* middleware לנתיב שכל קריאה אליו היא פעולה אחת בתשלום */
export function paidOp(op: PaidOp) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    chargePaid(req, op).then(() => next(), next)
  }
}
