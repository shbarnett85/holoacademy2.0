/* יצירת תמונות למבקר בלי חשבון: שיעור שנוצר בדפדפן הזה (anon_id תואם לעוגייה) עובר את בדיקת הגישה,
   ושיעור של דפדפן אחר או של מורה נדחה ב-403.
   · ה-Supabase המדומה מחזיר רק את העמודות שהנתיב ביקש ב-select, כמו המסד האמיתי: נתיב שלא שולף את anon_id
     לא רואה אותו, והמבקר נדחה תמיד (זה הבאג שהבדיקה נועלת).
   · הבדיקות משתמשות בהרשאות האמיתיות ומדמות את המסד ואת שירותי התמונות. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  const state = { quest: null as Record<string, unknown> | null, selected: [] as string[] }
  const client = {
    from: (table: string) => ({
      insert: async () => ({ error: null }),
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

vi.mock('../lib/storage.js', () => ({
  uploadBase64Image: async (_data: string, _folder: string, id: string) => `https://example.test/${id}.png`,
}))
vi.mock('../lib/lessonThumbStore.js', () => ({ refreshQuestThumb: vi.fn() }))
vi.mock('../lib/modelRouter.js', () => ({ engineFor: () => 'gemini' }))
vi.mock('../lib/gemini.js', () => ({ callGeminiText: async () => 'a forest', hasGeminiKey: () => false }))
vi.mock('../lib/imageReview.js', () => ({ reviewSceneImage: async () => ({ ok: true, problems: [] }) }))
vi.mock('../lib/usageTracker.js', () => ({ logAiUsage: vi.fn() }))
vi.mock('../lib/supabase.js', () => ({ supabaseAdmin: h.client, supabaseAnon: {} }))

import { startApp } from '../test-utils/httpHarness.js'
import { imagesRouter } from './images.js'
import { PAID_COST, resetPaidBudgetForTests } from '../lib/paidBudget.js'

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
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  delete process.env.BUDGET_VISITOR_DAILY_AGOROT
})
beforeEach(() => {
  vi.stubEnv('IMAGE_PROVIDER', 'runware')
  vi.stubEnv('RUNWARE_API_KEY', 'mock-key')
  resetPaidBudgetForTests()
  h.state.selected = []
  h.state.quest = { id: 'q-1', title: 'שיעור', art_style: 'comic', created_by: null, anon_id: ANON_A, game_data: { entrySceneId: 's1', scenes: [] } }
})

const localFetch = fetch
const post = async (path: string, anonId: string | null, body: unknown = {}): Promise<{ status: number; text: string }> => {
  const r = await localFetch(`${base}/api/quests/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(anonId ? { Cookie: `holo_anon=${anonId}` } : {}) },
    body: JSON.stringify(body),
  })
  return { status: r.status, text: await r.text() }
}

/* שיעור עם שתי סצנות שחסרה להן תמונה (סצנת הכניסה במעבדה הקבועה, בלי תמונה) ובלי עטיפה: שלוש תמונות ליצירה */
const NEEDS_IMAGES = {
  entrySceneId: 's1',
  scenes: [
    { id: 's1', title: 'פתיחה', imagePrompt: 'lab', nextSceneId: 's2' },
    { id: 's2', title: 'יער', imagePrompt: 'a forest', nextSceneId: 's3' },
    { id: 's3', title: 'נהר', imagePrompt: 'a river' },
  ],
}

describe('התקרה היומית ביצירת תמונות', () => {
  it('checks configuration after access checks but before charging, opening SSE or enhancing a prompt', async () => {
    vi.stubEnv('RUNWARE_API_KEY', ' ')
    h.state.quest = { ...h.state.quest!, game_data: NEEDS_IMAGES }
    process.env.BUDGET_VISITOR_DAILY_AGOROT = '0'
    expect((await post('q-1/generate-images', ANON_B)).status).toBe(403)
    for (const route of ['generate-images', 'regenerate-image']) {
      const r = await post(`q-1/${route}`, ANON_A, { sceneId: 's2' })
      expect(r.status).toBe(503)
      expect(JSON.parse(r.text).code).toBe('IMAGE_CONFIG')
    }
  })

  it('generate-images: כשאין מקום לכל התמונות של הבקשה, 429 לפני שה-SSE נפתח ושום תמונה לא נוצרת', async () => {
    h.state.quest = { ...h.state.quest!, game_data: NEEDS_IMAGES }
    process.env.BUDGET_VISITOR_DAILY_AGOROT = String(3 * PAID_COST.image - 1)
    const r = await post('q-1/generate-images', ANON_A)
    expect(r.status).toBe(429)
    const body = JSON.parse(r.text) as { code?: string; error?: string }
    expect(body.code).toBe('DAILY_LIMIT')
    expect(body.error).toContain('בלי הרשמה')
  })

  it('regenerate-image: תקרה סגורה → 429, אחרי בדיקת הגישה ולפני הקריאה בתשלום', async () => {
    h.state.quest = { ...h.state.quest!, game_data: NEEDS_IMAGES }
    process.env.BUDGET_VISITOR_DAILY_AGOROT = '0'
    expect((await post('q-1/regenerate-image', ANON_B, { sceneId: 's2' })).status).toBe(403)
    const r = await post('q-1/regenerate-image', ANON_A, { sceneId: 's2' })
    expect(r.status).toBe(429)
    expect((JSON.parse(r.text) as { code?: string }).code).toBe('DAILY_LIMIT')
  })
})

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

it('fills only missing images for a seven-scene lesson, then makes no requests on resume', async () => {
  const scenes = Array.from({ length: 7 }, (_, index) => ({
    id: `s${index + 1}`,
    imagePrompt: index === 3 ? '{DR_HOLO} in a forest' : 'a forest',
    nextSceneId: index < 6 ? `s${index + 2}` : undefined,
    imageUrl: undefined as string | undefined,
  }))
  const game = { entrySceneId: 's1', scenes, cover: { imagePrompt: 'a clock', imageUrl: undefined as string | undefined } }
  h.state.quest = { ...h.state.quest!, game_data: game }
  const upstream = vi.fn(async (_url: string, init: RequestInit) => {
    const [{ taskUUID }] = JSON.parse(String(init.body))
    const imageBase64Data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    return Response.json({ data: [{ taskUUID, imageBase64Data }] })
  })
  vi.stubGlobal('fetch', upstream)
  const result = await post('q-1/generate-images', ANON_A)
  expect(result.status).toBe(200)
  const events = result.text.trim().split('\n\n').map((line) => JSON.parse(line.slice(6)))
  expect(events.at(-1)).toMatchObject({ done: true, completed: 7, total: 7, warnings: [] })
  expect(game.cover.imageUrl).toBe('https://example.test/cover.png')
  expect(scenes[0].imageUrl).toBeUndefined()
  for (const scene of scenes.slice(1)) expect(scene.imageUrl).toBe(`https://example.test/scene_${scene.id}.png`)
  expect((await post('q-1/generate-images', ANON_A)).text).toContain('"total":0')
  expect(upstream).toHaveBeenCalledTimes(7)
  expect(upstream.mock.calls.every(([url]) => url === 'https://api.runware.ai/v1')).toBe(true)
})
