/* הקריאה המשותפת ל-Sonnet (lib/claudeCalls.ts): המודל של יצירת שיעור, קריאת התשובה אחרי בלוק חשיבה, וסירוב.
   אין קריאה למודל: הלקוח מוחלף. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Reply = { content: { type: string; text?: string }[]; stop_reason: string; stop_details?: { category: string } }
const h = vi.hoisted(() => {
  const queue: Reply[] = []
  type Params = { model: string; max_tokens: number; output_config: { effort: string }; system?: unknown; messages: unknown[] }
  const stream = vi.fn<(params: Params) => { finalMessage: () => Promise<unknown> }>(() => ({
    finalMessage: async () => ({ usage: { input_tokens: 1, output_tokens: 1 }, ...(queue.shift() ?? { content: [{ type: 'text', text: '{}' }], stop_reason: 'end_turn' }) }),
  }))
  return { queue, stream }
})
vi.mock('./claude.js', () => ({ claude: { messages: { stream: h.stream, create: vi.fn() } } }))

import Anthropic from '@anthropic-ai/sdk'
import { callClaude, generationModel } from './claudeCalls.js'

const ask = [{ role: 'user' as const, content: 'שאלה' }]
const modelOf = (n: number): string => h.stream.mock.calls[n][0].model

beforeEach(() => { h.stream.mockClear(); h.queue.length = 0 })
afterEach(() => { delete process.env.GENERATION_MODEL })

describe('generationModel', () => {
  it('יצירת שיעור רצה על Claude Sonnet 5.5; GENERATION_MODEL מחליף בלי דיפלוי', () => {
    expect(generationModel()).toBe('claude-sonnet-5-5')
    process.env.GENERATION_MODEL = ' claude-sonnet-4-6 '
    expect(generationModel()).toBe('claude-sonnet-4-6')
  })
})

describe('callClaude', () => {
  it('בלי מודל מפורש: Sonnet 4.6 (חלקי הגרסאות האישיות וההגהה לא זזו); עם מודל: המודל שהתבקש', async () => {
    await callClaude(ask)
    await callClaude(ask, 'system', { model: generationModel() })
    expect(modelOf(0)).toBe('claude-sonnet-4-6')
    expect(modelOf(1)).toBe('claude-sonnet-5-5')
    const params = h.stream.mock.calls[1][0]
    expect(params.output_config).toEqual({ effort: 'low' })
    expect(params.max_tokens).toBe(32000)
    expect(params.system).toEqual([{ type: 'text', text: 'system', cache_control: { type: 'ephemeral' } }])
  })

  it('תשובה שמתחילה בבלוק חשיבה: מוחזר בלוק הטקסט', async () => {
    h.queue.push({ content: [{ type: 'thinking' }, { type: 'text', text: '{"scenes":[]}' }], stop_reason: 'end_turn' })
    expect(await callClaude(ask, undefined, { model: 'claude-sonnet-5-5' })).toBe('{"scenes":[]}')
  })

  it('סירוב של המודל החדש: ניסיון אחד על Sonnet 4.6, עם אותה בקשה', async () => {
    h.queue.push({ content: [], stop_reason: 'refusal', stop_details: { category: 'bio' } })
    h.queue.push({ content: [{ type: 'text', text: 'תשובה' }], stop_reason: 'end_turn' })
    expect(await callClaude(ask, 'system', { model: 'claude-sonnet-5-5' })).toBe('תשובה')
    expect(h.stream).toHaveBeenCalledTimes(2)
    expect(modelOf(1)).toBe('claude-sonnet-4-6')
    expect(h.stream.mock.calls[1][0].messages).toEqual(ask)
  })

  it('המפתח לא מורשה למודל החדש (404 / 403): היצירה רצה על Sonnet 4.6; שגיאה אחרת, או אותה שגיאה על Sonnet 4.6, נזרקת', async () => {
    const notFound = Object.assign(Object.create(Anthropic.NotFoundError.prototype) as Error, { message: 'model: claude-sonnet-5-5' })
    h.stream.mockImplementationOnce(() => ({ finalMessage: async () => { throw notFound } }))
    expect(await callClaude(ask, undefined, { model: 'claude-sonnet-5-5' })).toBe('{}')
    expect(h.stream).toHaveBeenCalledTimes(2)
    expect(modelOf(1)).toBe('claude-sonnet-4-6')

    h.stream.mockImplementationOnce(() => ({ finalMessage: async () => { throw new Error('overloaded') } }))
    await expect(callClaude(ask, undefined, { model: 'claude-sonnet-5-5' })).rejects.toThrow('overloaded')
    h.stream.mockImplementationOnce(() => ({ finalMessage: async () => { throw notFound } }))
    await expect(callClaude(ask)).rejects.toBe(notFound)
  })

  it('תשובה בלי טקסט (גם אחרי הניסיון החוזר): שגיאה, בלי לולאה', async () => {
    h.queue.push({ content: [], stop_reason: 'refusal' })
    h.queue.push({ content: [], stop_reason: 'refusal' })
    await expect(callClaude(ask, undefined, { model: 'claude-sonnet-5-5' })).rejects.toThrow('תשובה ריקה')
    expect(h.stream).toHaveBeenCalledTimes(2)
  })
})
