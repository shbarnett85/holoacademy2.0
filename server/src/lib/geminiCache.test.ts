import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { callGeminiJSONCached } from './gemini.js'

const realFetch = globalThis.fetch
beforeEach(() => { process.env.GEMINI_API_KEY = 'test-key-cache' })
afterEach(() => { globalThis.fetch = realFetch; delete process.env.GEMINI_API_KEY; vi.restoreAllMocks() })

describe('callGeminiJSONCached — Explicit Context Caching', () => {
  it('שומר הקשר ארוך פעם אחת ב-cachedContents ומשתמש בו בקריאות עוקבות', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = []
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      const u = String(url)
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      calls.push({ url: u, body })
      if (u.includes('/cachedContents')) {
        return { ok: true, json: async () => ({ name: 'cachedContents/lesson-abc' }) } as Response
      }
      return {
        ok: true,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
          usageMetadata: { promptTokenCount: 1200, cachedContentTokenCount: 1000, candidatesTokenCount: 50 },
        }),
      } as Response
    }) as typeof fetch

    const bigSystem = 'כללי זהב לשיעור חינוכי בעברית '.repeat(130)
    expect(bigSystem.length).toBeGreaterThan(2500)

    expect(await callGeminiJSONCached(bigSystem, 'רמה 5', 1000)).toBe('{"ok":true}')
    expect(await callGeminiJSONCached(bigSystem, 'רמה 8', 1000)).toBe('{"ok":true}')

    const cacheCreations = calls.filter((c) => c.url.includes('/cachedContents'))
    const genCalls = calls.filter((c) => c.url.includes(':generateContent'))
    expect(cacheCreations).toHaveLength(1)
    expect(genCalls).toHaveLength(2)
    expect(genCalls[0].body.cachedContent).toBe('cachedContents/lesson-abc')
    expect(genCalls[0].body.systemInstruction).toBeUndefined()
    expect(genCalls[1].body.cachedContent).toBe('cachedContents/lesson-abc')
  })

  it('אם מטמון הקשר פג (404) — חוזר מיד ל-systemInstruction רגיל בלי להפיל את הקריאה', async () => {
    let genCount = 0
    const seenBodies: Record<string, unknown>[] = []
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      const u = String(url)
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      if (u.includes('/cachedContents')) {
        return { ok: true, json: async () => ({ name: 'cachedContents/expired-1' }) } as Response
      }
      seenBodies.push(body)
      genCount++
      if (genCount === 1) {
        return { ok: false, status: 404, text: async () => 'CachedContent not found' } as Response
      }
      return {
        ok: true,
        json: async () => ({ candidates: [{ content: { parts: [{ text: '{"recovered":true}' }] } }] }),
      } as Response
    }) as typeof fetch

    const bigSystem = 'תוכן שיעור ייחודי לבדיקת פקיעת מטמון '.repeat(120)
    expect(await callGeminiJSONCached(bigSystem, 'רמה 4', 1000)).toBe('{"recovered":true}')
    expect(seenBodies).toHaveLength(2)
    expect(seenBodies[0].cachedContent).toBe('cachedContents/expired-1')
    expect(seenBodies[1].cachedContent).toBeUndefined()
    expect(seenBodies[1].systemInstruction).toBeDefined()
  })
})
