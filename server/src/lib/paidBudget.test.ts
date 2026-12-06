/* התקרה היומית לפעולות בתשלום: הליבה (מונים, תקרות, יום ישראלי), השירות (טעינה מהיומן, כיבוי, התראות)
   וזיהוי המשלם מהבקשה. בלי מסד ובלי רשת: השעון, התקרות והיומן מוזרקים. */
import { describe, expect, it, vi } from 'vitest'

vi.mock('./supabase.js', () => ({ supabaseAdmin: {}, supabaseAnon: {} }))

import type { Request } from 'express'
import { AppError } from '../middleware/errors.js'
import {
  BUDGET_CODE, BUDGET_MESSAGE, DEFAULT_LIMITS, PAID_COST, POOL_TOTAL, POOL_VISITORS,
  actorOfLedgerRow, budgetActorOf, createBudgetCore, createPaidBudget, limitsFromEnv,
  type BudgetActor, type BudgetLedger, type BudgetLimits, type LedgerRow,
} from './paidBudget.js'

const NOON = Date.parse('2026-12-06T10:00:00Z') /* 12:00 בישראל */
const LIMITS: BudgetLimits = { staff: 100, visitor: 40, visitorsTotal: 60, total: 150 }

const teacher = (id = 't1'): BudgetActor => ({ kind: 'staff', key: 'u:' + id })
const visitor = (ip = 'a'): BudgetActor => ({ kind: 'visitor', key: 'ip:' + ip })
const owner: BudgetActor = { kind: 'exempt', key: 'u:owner' }

function core(limits: BudgetLimits = LIMITS) {
  const clock = { t: NOON }
  return { clock, c: createBudgetCore({ now: () => clock.t, limits: () => limits }) }
}

describe('הליבה: תקרות', () => {
  it('מורה רשום: מחויב עד התקרה שלו ולא מעבר לה; מורה אחר לא מושפע', () => {
    const { c } = core()
    expect(c.charge(teacher(), 60)).toBeNull()
    expect(c.charge(teacher(), 40)).toBeNull()
    expect(c.charge(teacher(), 1)).toBe('actor')
    expect(c.spentOf('u:t1')).toBe(100)
    expect(c.charge(teacher('t2'), 30)).toBeNull()
  })

  it('חיוב שנדחה לא נספר בשום מונה', () => {
    const { c } = core()
    c.charge(teacher(), 90)
    expect(c.charge(teacher(), 20)).toBe('actor')
    expect(c.spentOf('u:t1')).toBe(90)
    expect(c.spentOf(POOL_TOTAL)).toBe(90)
  })

  it('מבקר: תקרה לכתובת רשת, ותקרה לכל המבקרים יחד', () => {
    const { c } = core()
    expect(c.charge(visitor('a'), 40)).toBeNull()
    expect(c.charge(visitor('a'), 1)).toBe('actor')
    expect(c.charge(visitor('b'), 20)).toBeNull()
    /* נשארה אגורה אחת פחות ממה שצריך בתקרת המבקרים (60): כתובת חדשה נדחית */
    expect(c.charge(visitor('c'), 1)).toBe('visitors')
    expect(c.spentOf(POOL_VISITORS)).toBe(60)
  })

  it('תקרת המבקרים מלאה: מורה רשום ממשיך לעבוד', () => {
    const { c } = core()
    c.charge(visitor('a'), 40)
    c.charge(visitor('b'), 20)
    expect(c.charge(visitor('c'), 5)).toBe('visitors')
    expect(c.charge(teacher(), 50)).toBeNull()
  })

  it('תקרת המערכת חוסמת גם מורה רשום, ומנהל-על לא נחסם אבל נספר', () => {
    const { c } = core()
    c.charge(teacher('t1'), 100)
    expect(c.charge(teacher('t2'), 60)).toBe('total')
    expect(c.charge(owner, 500)).toBeNull()
    expect(c.spentOf(POOL_TOTAL)).toBe(600)
  })

  it('מקום שמור: שיעור דורש מקום גם לתמונות שלו, ומחויב רק על עצמו', () => {
    const { c } = core()
    expect(c.charge(teacher(), 80, 30)).toBe('actor') /* 80 + 30 > 100 */
    expect(c.charge(teacher(), 80, 20)).toBeNull()
    expect(c.spentOf('u:t1')).toBe(80)
    expect(c.charge(teacher(), 20)).toBeNull() /* התמונות נכנסות במקום שנשמר */
  })

  it('תקרה של 0 סוגרת את הפעולה לגמרי', () => {
    const { c } = core({ ...LIMITS, visitorsTotal: 0 })
    expect(c.charge(visitor(), 2)).toBe('visitors')
    expect(c.charge(teacher(), 2)).toBeNull()
  })
})

describe('הליבה: היום מתחלף בחצות שעון ישראל', () => {
  it('23:59 בישראל עדיין אותו יום; 00:00 יום חדש, והמונים מתאפסים', () => {
    const { c, clock } = core()
    clock.t = Date.parse('2026-12-06T21:59:00Z') /* 23:59 בישראל (חורף, UTC+2) */
    c.charge(teacher(), 100)
    expect(c.charge(teacher(), 1)).toBe('actor')
    expect(c.day()).toBe('2026-12-06')
    clock.t = Date.parse('2026-12-06T22:00:00Z') /* 00:00 בישראל */
    expect(c.day()).toBe('2026-12-07')
    expect(c.spentOf('u:t1')).toBe(0)
    expect(c.charge(teacher(), 100)).toBeNull()
  })

  it('בקיץ (UTC+3) היום מתחלף ב-21:00 UTC', () => {
    const { c, clock } = core()
    clock.t = Date.parse('2026-07-10T20:59:00Z')
    expect(c.day()).toBe('2026-07-10')
    clock.t = Date.parse('2026-07-10T21:00:00Z')
    expect(c.day()).toBe('2026-07-11')
  })
})

describe('התקרות ממשתני הסביבה', () => {
  it('בלי משתנים: ברירות המחדל', () => {
    expect(limitsFromEnv({})).toEqual(DEFAULT_LIMITS)
  })
  it('ערך תקין מחליף; ריק, שלילי או לא מספרי נשארים בברירת המחדל; 0 מותר', () => {
    const l = limitsFromEnv({
      BUDGET_STAFF_DAILY_AGOROT: '1234.9',
      BUDGET_VISITOR_DAILY_AGOROT: '',
      BUDGET_VISITORS_TOTAL_DAILY_AGOROT: '0',
      BUDGET_TOTAL_DAILY_AGOROT: 'הרבה',
    })
    expect(l).toEqual({ staff: 1234, visitor: DEFAULT_LIMITS.visitor, visitorsTotal: 0, total: DEFAULT_LIMITS.total })
    expect(limitsFromEnv({ BUDGET_TOTAL_DAILY_AGOROT: '-5' }).total).toBe(DEFAULT_LIMITS.total)
  })
  it('ברירות המחדל הגיוניות: כתובת אחת לא ממלאת לבד את תקרת המבקרים, ושיעור מלא נכנס בכל תקרה', () => {
    const fullLesson = PAID_COST.lesson + 16 * PAID_COST.image
    expect(DEFAULT_LIMITS.visitor).toBeLessThan(DEFAULT_LIMITS.visitorsTotal)
    expect(DEFAULT_LIMITS.visitorsTotal).toBeLessThan(DEFAULT_LIMITS.total)
    expect(DEFAULT_LIMITS.staff).toBeLessThan(DEFAULT_LIMITS.total)
    expect(fullLesson).toBeLessThan(DEFAULT_LIMITS.visitor)
  })
})

function service(opts: { limits?: BudgetLimits; ledger?: BudgetLedger | null; enabled?: boolean; threshold?: number; seedWaitMs?: number } = {}) {
  const clock = { t: NOON }
  const notes: string[] = []
  const logs: string[] = []
  const flags = { enabled: opts.enabled ?? true }
  const s = createPaidBudget({
    now: () => clock.t,
    limits: () => opts.limits ?? LIMITS,
    enabled: () => flags.enabled,
    ledger: opts.ledger ?? null,
    seedWaitMs: opts.seedWaitMs ?? 50,
    alertThreshold: () => opts.threshold ?? 0,
    notify: (m) => notes.push(m),
    log: (m) => logs.push(m),
  })
  return { s, clock, notes, logs, flags }
}

async function blocked(p: Promise<unknown>): Promise<AppError> {
  const err = await p.then(() => null, (e: unknown) => e)
  expect(err).toBeInstanceOf(AppError)
  return err as AppError
}

describe('השירות: חיוב', () => {
  it('מחזיר את העלות לפי הפעולה ומספר היחידות', async () => {
    const { s } = service({ limits: DEFAULT_LIMITS })
    expect(await s.charge(teacher(), 'lesson')).toBe(PAID_COST.lesson)
    expect(await s.charge(teacher(), 'image', { units: 7 })).toBe(7 * PAID_COST.image)
    expect(await s.charge(teacher(), 'image', { units: 0 })).toBe(0)
    expect(s.core.spentOf('u:t1')).toBe(PAID_COST.lesson + 7 * PAID_COST.image)
  })

  it('תקרה מלאה: 429 עם הקוד DAILY_LIMIT והודעה לפי מי שנחסם', async () => {
    const { s } = service({ limits: { staff: 10, visitor: 10, visitorsTotal: 15, total: 1000 } })
    await s.charge(teacher(), 'enhance')
    const t = await blocked(s.charge(teacher(), 'enhance'))
    expect([t.status, t.code, t.message]).toEqual([429, BUDGET_CODE, BUDGET_MESSAGE.staff])

    await s.charge(visitor('a'), 'enhance')
    expect((await blocked(s.charge(visitor('a'), 'enhance'))).message).toBe(BUDGET_MESSAGE.visitor)
    /* כתובת אחרת: התקרה שלה פנויה, אבל תקרת כל המבקרים (15) לא מספיקה לעוד 8 */
    expect((await blocked(s.charge(visitor('b'), 'enhance'))).message).toBe(BUDGET_MESSAGE.visitors)
  })

  it('תקרת המערכת: הודעה משלה', async () => {
    const { s } = service({ limits: { staff: 1000, visitor: 1000, visitorsTotal: 1000, total: 10 } })
    await s.charge(teacher('t1'), 'enhance')
    expect((await blocked(s.charge(teacher('t2'), 'enhance'))).message).toBe(BUDGET_MESSAGE.total)
  })

  it('כבוי (PAID_BUDGET=0): לא חוסם, וממשיך לספור', async () => {
    const { s, flags } = service({ limits: { ...LIMITS, staff: 5 }, enabled: false })
    expect(await s.charge(teacher(), 'lesson')).toBe(PAID_COST.lesson)
    expect(await s.charge(teacher(), 'lesson')).toBe(PAID_COST.lesson)
    expect(s.core.spentOf(POOL_TOTAL)).toBe(2 * PAID_COST.lesson)
    expect(s.status().enabled).toBe(false)
    flags.enabled = true
    await blocked(s.charge(teacher(), 'objectives'))
  })
})

describe('השירות: התראות', () => {
  it('תקרת המבקרים התמלאה: התראה אחת ביום, לא בכל בקשה שנדחית', async () => {
    const { s, notes, clock } = service({ limits: { staff: 100, visitor: 100, visitorsTotal: 10, total: 1000 } })
    await s.charge(visitor('a'), 'enhance')
    await blocked(s.charge(visitor('b'), 'enhance'))
    await blocked(s.charge(visitor('c'), 'enhance'))
    expect(notes).toHaveLength(1)
    expect(notes[0]).toContain('בלי הרשמה')
    clock.t += 24 * 3600_000
    await s.charge(visitor('a'), 'enhance')
    await blocked(s.charge(visitor('b'), 'enhance'))
    expect(notes).toHaveLength(2)
  })

  it('מורה שהגיע לתקרה שלו: שורה אחת בלוג, בלי התראה', async () => {
    const { s, notes, logs } = service({ limits: { ...LIMITS, staff: 8 } })
    await s.charge(teacher(), 'enhance')
    await blocked(s.charge(teacher(), 'enhance'))
    await blocked(s.charge(teacher(), 'enhance'))
    expect(notes).toHaveLength(0)
    expect(logs.filter((l) => l.includes('u:t1'))).toHaveLength(1)
  })

  it('סף ההתראה (COST_ALERT_THRESHOLD_AGOROT): פעם אחת ביום, כשהסכום של כל הפעולות חוצה אותו', async () => {
    /* הסף: בדיוק בין שיעור אחד לבין שיעור ועוד שלוש תמונות */
    const afterImages = PAID_COST.lesson + 3 * PAID_COST.image
    const { s, notes } = service({ limits: DEFAULT_LIMITS, threshold: afterImages - 1 })
    await s.charge(teacher(), 'lesson')
    expect(notes).toHaveLength(0)
    await s.charge(visitor(), 'image', { units: 3 })
    await s.charge(teacher(), 'lesson')
    expect(notes).toHaveLength(1)
    expect(notes[0]).toContain('₪' + (afterImages / 100).toFixed(2))
  })
})

const row = (r: Partial<LedgerRow>): LedgerRow => ({ event: 'generate', actorType: 'staff', actorId: 't1', ipHash: null, cost: 0, ...r })

describe('השירות: ההוצאה של היום נטענת מהיומן', () => {
  it('נטענת פעם אחת, מתחילת היום הישראלי ועד רגע הטעינה, וממופה למשלם הנכון', async () => {
    const calls: [string, string][] = []
    const ledger: BudgetLedger = {
      load: async (since, before) => {
        calls.push([since, before])
        return [
          row({ actorType: 'staff', actorId: 't1', cost: 95 }),
          row({ event: 'image', actorType: 'anon', actorId: 'cookie-1', ipHash: 'a', cost: 30 }),
          row({ event: 'enhance', actorType: 'guest', actorId: 'demo', ipHash: 'a', cost: 8 }),
          row({ event: 'claim', actorType: 'anon', actorId: 'cookie-1', ipHash: 'a', cost: 0 }),
        ]
      },
    }
    const { s } = service({ ledger })
    /* המורה כבר הוציא 95 לפני ההפעלה מחדש: 8 נוספות לא נכנסות בתקרה של 100 */
    await blocked(s.charge(teacher(), 'enhance'))
    expect(await s.charge(teacher(), 'objectives')).toBe(PAID_COST.objectives)
    /* מבקר ומורה אורח מאותה כתובת חולקים מונה אחד */
    expect(s.core.spentOf('ip:a')).toBe(38)
    expect(s.core.spentOf(POOL_VISITORS)).toBe(38)
    expect(s.core.spentOf(POOL_TOTAL)).toBe(95 + 38 + PAID_COST.objectives)
    expect(calls).toEqual([['2026-12-05T22:00:00.000Z', new Date(NOON).toISOString()]])
  })

  it('טעינה שנכשלה לא חוסמת ולא מפילה; ניסיון חוזר רק אחרי כמה דקות, עם אותה נקודת חיתוך', async () => {
    const calls: [string, string][] = []
    let fail = true
    const ledger: BudgetLedger = {
      load: async (since, before) => {
        calls.push([since, before])
        if (fail) throw new Error('db down')
        return [row({ cost: 50 })]
      },
    }
    const { s, clock, logs } = service({ ledger })
    expect(await s.charge(teacher(), 'lesson')).toBe(PAID_COST.lesson)
    expect(logs.some((l) => l.includes('db down'))).toBe(true)
    await s.charge(teacher(), 'objectives')
    expect(calls).toHaveLength(1) /* לא מנסים שוב בכל בקשה */

    fail = false
    clock.t += 6 * 60_000
    /* 82 בזיכרון + 50 מהיומן = 132 > 100 */
    await blocked(s.charge(teacher(), 'objectives'))
    expect(calls).toHaveLength(2)
    expect(calls[1]).toEqual(calls[0]) /* מה שחויב אחרי ההפעלה נמצא בזיכרון, ולא נטען שוב מהיומן */
    await blocked(s.charge(teacher(), 'objectives'))
    expect(calls).toHaveLength(2)
  })

  it('יומן איטי: הבקשה לא מחכה לו יותר מהזמן שנקבע, ומה שנטען מאוחר עדיין נספר', async () => {
    let release: (rows: LedgerRow[]) => void = () => {}
    const ledger: BudgetLedger = { load: () => new Promise<LedgerRow[]>((resolve) => { release = resolve }) }
    const { s } = service({ ledger, seedWaitMs: 5 })
    expect(await s.charge(teacher(), 'lesson')).toBe(PAID_COST.lesson)
    release([row({ cost: 15 })])
    await new Promise((r) => setTimeout(r, 0))
    expect(s.core.spentOf('u:t1')).toBe(PAID_COST.lesson + 15)
  })

  it('שורה ביומן → משלם', () => {
    expect(actorOfLedgerRow(row({ actorType: 'staff', actorId: 'x' }))).toEqual({ kind: 'staff', key: 'u:x' })
    expect(actorOfLedgerRow(row({ actorType: 'anon', actorId: 'c', ipHash: 'h' }))).toEqual({ kind: 'visitor', key: 'ip:h' })
    expect(actorOfLedgerRow(row({ actorType: 'guest', actorId: 'demo', ipHash: null }))).toEqual({ kind: 'visitor', key: 'ip:unknown' })
  })
})

describe('מי משלם', () => {
  const req = (over: Record<string, unknown>): Request => ({ ip: '10.0.0.1', socket: {}, headers: {}, ...over }) as unknown as Request

  it('מורה רשום לפי החשבון, בלי קשר לכתובת', () => {
    const a = budgetActorOf(req({ staff: { userId: 'u1', role: 'teacher' } }))
    const b = budgetActorOf(req({ staff: { userId: 'u1', role: 'teacher' }, ip: '10.0.0.2' }))
    expect(a).toEqual({ kind: 'staff', key: 'u:u1' })
    expect(b).toEqual(a)
  })

  it('מורה אורח ומבקר בלי חשבון: לפי כתובת הרשת, ולא לפי העוגייה או החשבון המשותף', () => {
    const guest = budgetActorOf(req({ staff: { userId: 'demo', role: 'teacher', isGuest: true } }))
    const anon1 = budgetActorOf(req({ anonId: 'cookie-1' }))
    const anon2 = budgetActorOf(req({ anonId: 'cookie-2' }))
    expect(guest.kind).toBe('visitor')
    expect(anon1).toEqual(guest)
    expect(anon2).toEqual(guest)
    expect(budgetActorOf(req({ anonId: 'cookie-1', ip: '10.0.0.9' }))).not.toEqual(guest)
  })

  it('הכותרת X-Forwarded-For לא נקראת ישירות: ערך שהלקוח שלח לא משנה את המפתח', () => {
    const plain = budgetActorOf(req({}))
    const spoofed = budgetActorOf(req({ headers: { 'x-forwarded-for': '1.2.3.4' } }))
    expect(spoofed).toEqual(plain)
  })

  it('מנהל-על פטור', () => {
    expect(budgetActorOf(req({ staff: { userId: 'root', role: 'super_admin' } })).kind).toBe('exempt')
  })
})
