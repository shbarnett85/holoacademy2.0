/* "שפר עם AI" (POST /api/ai/enhance-content): כל קריאה היא קריאה למודל, והנתיב היה פתוח בלי שום מגבלה.
   · מבקר בלי חשבון עדיין יכול להשתמש בו (כמו ביצירה עצמה), והפעולה נרשמת ביומן.
   · טקסט ארוך מדי נדחה לפני הקריאה למודל.
   · התקרה היומית והגבלת הקצב נספרות לפי כתובת הרשת שהפרוקסי דיווח עליה (הערך האחרון ב-X-Forwarded-For),
     ולא לפי הערך הראשון, שהלקוח שולח בעצמו.
   אין קריאה למודל ואין מסד: שניהם מוחלפים. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  const state = { ledger: [] as Record<string, unknown>[] }
  const client = {
    from: (table: string) => ({
      insert: async (row: Record<string, unknown>) => { if (table === 'gen_log') state.ledger.push(row); return { error: null } },
    }),
  }
  const create = vi.fn(async () => ({ content: [{ type: 'text', text: 'מילה, מילה\n\nפסקה מורחבת.' }] }))
  return { state, client, create }
})

vi.mock('../lib/supabase.js', () => ({ supabaseAdmin: h.client, supabaseAnon: {} }))
vi.mock('../lib/claude.js', () => ({ claude: { messages: { create: h.create } } }))
vi.mock('../lib/gemini.js', () => ({ useGeminiForFacts: () => false, callGeminiText: vi.fn(), callGeminiJSON: vi.fn() }))

import { startApp } from '../test-utils/httpHarness.js'
import { aiRouter } from './ai.js'
import { PAID_COST, resetPaidBudgetForTests } from '../lib/paidBudget.js'
import { RATE_LIMIT_MESSAGE } from '../middleware/rateLimit.js'
import { CONTENT_TOO_LONG, LESSON_CONTENT_MAX } from '../../../src/shared/lib/lessonLimits.js'

let base = ''
let close: () => Promise<void> = async () => {}
beforeAll(async () => {
  /* כמו בפרודקשן: פרוקסי אחד לפני השרת, והכתובת האמיתית היא הערך האחרון שהוא הוסיף לכותרת */
  const app = await startApp((a) => { a.set('trust proxy', 1); a.use('/api/ai', aiRouter) })
  base = app.base
  close = app.close
})
afterAll(async () => { await close() })
afterEach(() => { delete process.env.BUDGET_VISITOR_DAILY_AGOROT })
beforeEach(() => {
  resetPaidBudgetForTests()
  h.state.ledger = []
  h.create.mockClear()
})

/* forwarded: מה שהגיע לשרת בכותרת X-Forwarded-For (הערך האחרון נוסף על ידי הפרוקסי) */
const enhance = async (forwarded: string, body: unknown = { title: 'מחזור המים', content: 'אידוי ועיבוי' }): Promise<{ status: number; json: Record<string, unknown> }> => {
  const r = await fetch(`${base}/api/ai/enhance-content`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': forwarded },
    body: JSON.stringify(body),
  })
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> }
}

describe('POST /api/ai/enhance-content', () => {
  it('מבקר בלי חשבון מקבל טקסט משופר, והפעולה נרשמת ביומן עם העלות המשוערת', async () => {
    const r = await enhance('20.0.0.1')
    expect(r.status).toBe(200)
    expect(r.json.enhanced).toContain('פסקה מורחבת')
    await vi.waitFor(() => expect(h.state.ledger).toHaveLength(1))
    expect(h.state.ledger[0]).toMatchObject({ event: 'enhance', actor_type: 'anon', est_cost_agorot: PAID_COST.enhance })
    expect(typeof h.state.ledger[0].ip_hash).toBe('string')
  })

  it('חומר לימוד ארוך מדי → 400 עם הסבר, בלי קריאה למודל ובלי חיוב', async () => {
    const r = await enhance('20.0.0.2', { title: 'x', content: 'א'.repeat(LESSON_CONTENT_MAX + 1) })
    expect(r.status).toBe(400)
    expect(r.json.error).toBe(CONTENT_TOO_LONG)
    expect(h.create).not.toHaveBeenCalled()
    expect(h.state.ledger).toHaveLength(0)
  })

  it('התקרה היומית של כתובת רשת: הבקשה שמעבר לה נדחית ב-429 (DAILY_LIMIT) ולא מגיעה למודל', async () => {
    process.env.BUDGET_VISITOR_DAILY_AGOROT = String(PAID_COST.enhance)
    expect((await enhance('20.0.0.3')).status).toBe(200)
    const r = await enhance('20.0.0.3')
    expect(r.status).toBe(429)
    expect(r.json.code).toBe('DAILY_LIMIT')
    expect(h.create).toHaveBeenCalledTimes(1)
    /* כתובת אחרת לא מושפעת */
    expect((await enhance('20.0.0.4')).status).toBe(200)
  })

  it('ערך ראשון מזויף ב-X-Forwarded-For לא פותח תקרה חדשה: נספרת הכתובת שהפרוקסי הוסיף', async () => {
    process.env.BUDGET_VISITOR_DAILY_AGOROT = String(PAID_COST.enhance)
    expect((await enhance('1.1.1.1, 20.0.0.5')).status).toBe(200)
    const r = await enhance('2.2.2.2, 20.0.0.5')
    expect(r.status).toBe(429)
    expect(r.json.code).toBe('DAILY_LIMIT')
    expect(h.create).toHaveBeenCalledTimes(1)
  })

  it('הגבלת קצב: יותר מ-10 בקשות בדקה מאותה כתובת → 429', async () => {
    for (let i = 0; i < 10; i++) expect((await enhance('20.0.0.6')).status).toBe(200)
    const r = await enhance('20.0.0.6')
    expect(r.status).toBe(429)
    expect(r.json.error).toBe(RATE_LIMIT_MESSAGE)
    expect(h.create).toHaveBeenCalledTimes(10)
  })
})
