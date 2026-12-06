/* יצירת תמונות למבקר בלי חשבון: שיעור שנוצר בדפדפן הזה (anon_id תואם לעוגייה) עובר את בדיקת הגישה,
   ושיעור של דפדפן אחר או של מורה נדחה ב-403.
   · ה-Supabase המדומה מחזיר רק את העמודות שהנתיב ביקש ב-select, כמו המסד האמיתי: נתיב שלא שולף את anon_id
     לא רואה אותו, והמבקר נדחה תמיד (זה הבאג שהבדיקה נועלת).
   · אין קריאה בתשלום: ביצירה מחדש נבחרת סצנת סיום (נדחית ב-400 אחרי בדיקת הגישה), וביצירת כל התמונות שיעור בלי סצנות.
   · ההרשאה (creatorAccess) אמיתית; רק המסד מוחלף. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  const state = { quest: null as Record<string, unknown> | null, selected: [] as string[] }
  const client = {
    from: (table: string) => ({
      select: (cols: string) => ({
        eq: () => ({
          single: async () => {
            state.selected.push(cols)
            if (table !== 'quests' || !state.quest) return { data: null, error: { message: 'x' } }
            const row: Record<string, unknown> = {}
            for (const c of cols.split(',').map((x) => x.trim())) row[c] = state.quest[c]
            return { data: row, error: null }
          },
        }),
      }),
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
  }
  return { state, client }
})

vi.mock('../lib/supabase.js', () => ({ supabaseAdmin: h.client, supabaseAnon: {} }))

import { startApp } from '../test-utils/httpHarness.js'
import { imagesRouter } from './images.js'

const ANON_A = '11111111-1111-4111-8111-111111111111'
const ANON_B = '22222222-2222-4222-8222-222222222222'

let base = ''
let close: () => Promise<void> = async () => {}
beforeAll(async () => {
  const app = await startApp((a) => a.use('/api/quests', imagesRouter))
  base = app.base
  close = app.close
})
afterAll(async () => { await close() })
beforeEach(() => {
  h.state.selected = []
  h.state.quest = { id: 'q-1', title: 'שיעור', art_style: 'comic', created_by: null, anon_id: ANON_A, game_data: { entrySceneId: 's1', scenes: [] } }
})

const post = async (path: string, anonId: string | null, body: unknown = {}): Promise<{ status: number; text: string }> => {
  const r = await fetch(`${base}/api/quests/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(anonId ? { Cookie: `holo_anon=${anonId}` } : {}) },
    body: JSON.stringify(body),
  })
  return { status: r.status, text: await r.text() }
}

describe('יצירת תמונות למבקר בלי חשבון', () => {
  it('regenerate-image: שיעור של הדפדפן הזה עובר את בדיקת הגישה (ונעצר רק בכלל המעבדה הקבועה)', async () => {
    const r = await post('q-1/regenerate-image', ANON_A, { sceneId: '__endingGood__' })
    expect(r.status).toBe(400)
    expect(r.text).toContain('מעבדה')
    expect(h.state.selected[0]).toContain('anon_id')
  })

  it('regenerate-image: שיעור של דפדפן אחר, או של מורה, נדחה ב-403', async () => {
    expect((await post('q-1/regenerate-image', ANON_B, { sceneId: '__endingGood__' })).status).toBe(403)
    h.state.quest = { ...h.state.quest!, created_by: 'u-1', anon_id: null }
    expect((await post('q-1/regenerate-image', ANON_A, { sceneId: '__endingGood__' })).status).toBe(403)
  })

  it('generate-images: שיעור של הדפדפן הזה נפתח (כאן בלי תמונות ליצירה), ושל דפדפן אחר נדחה ב-403', async () => {
    const ok = await post('q-1/generate-images', ANON_A)
    expect(ok.status).toBe(200)
    expect(ok.text).toContain('"done":true')
    expect(h.state.selected[0]).toContain('anon_id')
    expect((await post('q-1/generate-images', ANON_B)).status).toBe(403)
  })
})
