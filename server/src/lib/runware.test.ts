import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { editImageInHebrew, generateSceneImage, getActiveImageProvider } from './geminiImage.js'
import { logAiUsage } from './usageTracker.js'
import { HISTORICAL_NEGATIVE } from './runware.js'

const gemini = vi.hoisted(() => vi.fn())
vi.mock('./gemini.js', () => ({ getGeminiClient: () => ({ models: { generateContent: gemini } }) }))
vi.mock('./usageTracker.js', () => ({ logAiUsage: vi.fn() }))

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const scene = { prompt: 'Temple, pixar 3D style', aspectRatio: '16:9', hasDrHolo: false, usage: { questId: 'q1' } } as const
const request = vi.fn<typeof fetch>()

beforeEach(() => {
  vi.stubEnv('IMAGE_PROVIDER', '')
  vi.stubEnv('RUNWARE_API_KEY', ' mock-only ')
  vi.stubGlobal('fetch', request)
})

afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('Runware lesson images', () => {
  it.each([
    ['16:9', 1280, 720, 0.0098, 0.0098],
    ['1:1', 512, 512, undefined, 0.0045],
    ['16:9', 1280, 720, 0, 0],
  ] as const)('routes %s illustrations and accounts for provider cost (%s × %s, %s)', async (aspectRatio, width, height, cost, expected) => {
    request.mockImplementationOnce(async (_, init) => {
      const [{ taskUUID }] = JSON.parse(String(init?.body))
      return Response.json({ data: [{ taskUUID, imageBase64Data: png, cost }] })
    })
    const result = await generateSceneImage({ ...scene, aspectRatio, artStyle: 'comic', extraNegative: HISTORICAL_NEGATIVE })
    expect(result).toEqual({ provider: 'runware', model: 'runware:108@1', mimeType: 'image/png', b64: png })
    const [url, init] = request.mock.calls[0]
    expect(url).toBe('https://api.runware.ai/v1')
    expect(init?.method).toBe('POST')
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer mock-only' })
    const payload = JSON.parse(String(init?.body))
    expect(payload).toEqual([expect.objectContaining({
      width, height, model: 'runware:108@1', taskType: 'imageInference',
      taskUUID: expect.stringMatching(/^[0-9a-f-]{36}$/),
      numberResults: 1, steps: 20, outputType: 'base64Data', outputFormat: 'PNG', includeCost: true,
      positivePrompt: expect.stringContaining('comic book style'),
      negativePrompt: expect.stringContaining(HISTORICAL_NEGATIVE),
    })])
    expect(payload[0].positivePrompt).not.toMatch(/pixar/i)
    expect(logAiUsage).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'runware', feature: 'image_gen', questId: 'q1', costUsd: expected,
    }))
  })

  it.each([
    [200, 'insufficientBalance', 'IMAGE_BALANCE'],
    [200, 'quota', 'IMAGE_BALANCE'],
    [200, 'safety', 'IMAGE_SAFETY'],
    [401, 'invalidApiKey', 'IMAGE_AUTH'],
    [429, 'rateLimit', 'IMAGE_RATE_LIMIT'],
    [500, 'serverError', 'IMAGE_PROVIDER'],
  ] as const)('maps %s %s without exposing details or triggering another paid request', async (status, code, expected) => {
    request.mockResolvedValueOnce(Response.json({ errors: [{ code, message: 'mock-only' }] }, { status }))
    await expect(generateSceneImage(scene)).rejects.toMatchObject({ code: expected, message: expect.not.stringContaining('mock-only') })
    expect(request).toHaveBeenCalledTimes(1)
    expect(gemini).not.toHaveBeenCalled()
    expect(logAiUsage).not.toHaveBeenCalled()
  })

  it('rejects mismatched tasks and invalid image payloads', async () => {
    request.mockResolvedValueOnce(Response.json({ data: [{ taskUUID: 'unrelated', imageBase64Data: png }] }))
    request.mockImplementationOnce(async (_, init) => {
      const [{ taskUUID }] = JSON.parse(String(init?.body))
      return Response.json({ data: [{ taskUUID, imageBase64Data: 'broken' }] })
    })
    await expect(generateSceneImage(scene)).rejects.toMatchObject({ code: 'IMAGE_INVALID' })
    await expect(generateSceneImage(scene)).rejects.toMatchObject({ code: 'IMAGE_INVALID' })
    expect(logAiUsage).not.toHaveBeenCalled()
  })

  it('does not resubmit a job with unknown billing status', async () => {
    request.mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'))
    await expect(generateSceneImage(scene)).rejects.toMatchObject({ code: 'IMAGE_TIMEOUT' })
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('ignores stale Together settings and never silently pays for Gemini', async () => {
    vi.stubEnv('IMAGE_PROVIDER', 'together')
    vi.stubEnv('RUNWARE_API_KEY', '')
    vi.stubEnv('GEMINI_API_KEY', 'mock-only')
    await expect(generateSceneImage(scene)).rejects.toMatchObject({ code: 'IMAGE_CONFIG' })
    expect(request).not.toHaveBeenCalled()
    expect(gemini).not.toHaveBeenCalled()
    vi.stubEnv('IMAGE_PROVIDER', 'gemini')
    expect(getActiveImageProvider()).toBe('gemini')
  })

  it('keeps Hebrew in-place edits on Gemini', async () => {
    gemini.mockResolvedValueOnce({ candidates: [{ content: { parts: [{ inlineData: { data: png } }] } }] })
    const result = await editImageInHebrew({ instruction: 'הוסף עץ', sourceImage: { data: png, mimeType: 'image/png' } })
    expect(result.provider).toBe('gemini')
    expect(request).not.toHaveBeenCalled()
  })
})
