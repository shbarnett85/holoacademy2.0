/* בקרת התמונות (lib/imageReview.ts): המודל, המקום לחשיבה, ופענוח התשובה. אין קריאה למודל: הלקוח מוחלף. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  create: vi.fn<(params: { model: string; max_tokens: number }) => Promise<{ content: { type: string; text?: string }[] }>>(async () => ({ content: [{ type: 'text', text: '{"seen":[],"problems":[]}' }] })),
}))
vi.mock('./claude.js', () => ({ claude: { messages: { create: h.create } } }))

import Anthropic from '@anthropic-ai/sdk'
import { firstJsonObject, reviewSceneImage } from './imageReview.js'

const reply = (...content: { type: string; text?: string }[]) => h.create.mockResolvedValueOnce({ content })
const review = () => reviewSceneImage('/9j/AAAA', { prompt: 'a valley', lessonTitle: 'שיעור' })

beforeEach(() => { h.create.mockClear() })
afterEach(() => { delete process.env.IMAGE_REVIEW_MODEL; delete process.env.IMAGE_REVIEW })

describe('reviewSceneImage', () => {
  it('רץ על Claude Haiku 5.5, עם מקום לחשיבה לפני התשובה', async () => {
    await review()
    const params = h.create.mock.calls[0][0]
    expect(params.model).toBe('claude-haiku-5-5')
    expect(params.max_tokens).toBeGreaterThanOrEqual(4000)
  })

  it('IMAGE_REVIEW_MODEL מחליף את המודל בלי דיפלוי; IMAGE_REVIEW=0 מכבה את הבקרה', async () => {
    process.env.IMAGE_REVIEW_MODEL = 'claude-sonnet-4-6'
    await review()
    expect(h.create.mock.calls[0][0].model).toBe('claude-sonnet-4-6')
    process.env.IMAGE_REVIEW = '0'
    h.create.mockClear()
    expect(await review()).toEqual({ ok: true, problems: [] })
    expect(h.create).not.toHaveBeenCalled()
  })

  it('תשובה שמתחילה בבלוק חשיבה: נקרא בלוק הטקסט', async () => {
    reply({ type: 'thinking' }, { type: 'text', text: '{"seen":["a pole"],"problems":["a modern pole in an ancient valley"]}' })
    expect(await review()).toEqual({ ok: false, problems: ['a modern pole in an ancient valley'] })
  })

  it('טקסט אחרי ה-JSON (גם עם סוגריים מסולסלים) לא הופך תמונה שגויה לתקינה', async () => {
    reply({ type: 'text', text: 'Here is my answer:\n{"seen":["two people"],"problems":["people in an establishing shot"]}\n\nNote: the rule {no people} applies here.' })
    expect(await review()).toEqual({ ok: false, problems: ['people in an establishing shot'] })
  })

  it('המפתח לא מורשה ל-Haiku 5.5: הבקרה רצה על Sonnet 4.6 ולא נכבית בשקט', async () => {
    h.create.mockRejectedValueOnce(Object.assign(Object.create(Anthropic.NotFoundError.prototype) as Error, { message: 'model: claude-haiku-5-5' }))
    reply({ type: 'text', text: '{"seen":[],"problems":["two Earths"]}' })
    expect(await review()).toEqual({ ok: false, problems: ['two Earths'] })
    expect(h.create.mock.calls.map((c) => c[0].model)).toEqual(['claude-haiku-5-5', 'claude-sonnet-4-6'])
  })

  it('תשובה בלי JSON, או קריאה שנכשלה: נכשל-פתוח (התמונה נשמרת בלי בקרה)', async () => {
    reply({ type: 'text', text: 'The image looks fine.' })
    expect(await review()).toEqual({ ok: true, problems: [] })
    h.create.mockRejectedValueOnce(new Error('model down'))
    expect(await review()).toEqual({ ok: true, problems: [] })
  })
})

describe('firstJsonObject', () => {
  it('מחזיר את האובייקט הראשון בלבד, גם כשיש סוגריים בתוך מחרוזת ואחרי האובייקט', () => {
    expect(firstJsonObject('x {"a":"}{","b":{"c":1}} y {"d":2}')).toBe('{"a":"}{","b":{"c":1}}')
    expect(firstJsonObject('{"a":"quote \\" and brace }"} tail')).toBe('{"a":"quote \\" and brace }"}')
    expect(firstJsonObject('no json')).toBeNull()
    expect(firstJsonObject('{"cut": ')).toBeNull()
  })
})
