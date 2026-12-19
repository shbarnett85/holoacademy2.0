/* הגשת הקליינט הבנוי: קבצים עם hash תחת /assets נשמרים בדפדפן שנה (immutable),
   וכל השאר (index.html, קבצי public בלי hash) נבדק מול השרת בכל ביקור. שרת HTTP אמיתי על תיקייה זמנית. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import { ASSETS_MAX_AGE_SEC, MEDIA_MAX_AGE_SEC, serveClient } from './staticFiles.js'

let server: Server
let base = ''
let dir = ''

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'holo-static-'))
  await fs.mkdir(path.join(dir, 'assets'))
  await fs.mkdir(path.join(dir, 'sounds'))
  await fs.writeFile(path.join(dir, 'index.html'), '<!doctype html><title>x</title>')
  await fs.writeFile(path.join(dir, 'assets', 'index-abc123.js'), 'export {}')
  await fs.writeFile(path.join(dir, 'sounds', 'portal.wav'), 'x')
  const app = express()
  serveClient(app, dir)
  app.get('{*path}', (_req, res) => res.sendFile(path.join(dir, 'index.html')))
  await new Promise<void>((r) => { server = app.listen(0, () => r()) })
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()))
  await fs.rm(dir, { recursive: true, force: true })
})

const cacheOf = async (p: string): Promise<{ status: number; cache: string; type: string }> => {
  const r = await fetch(base + p)
  await r.arrayBuffer()
  return { status: r.status, cache: r.headers.get('cache-control') ?? '', type: r.headers.get('content-type') ?? '' }
}

describe('serveClient', () => {
  it('קובץ עם hash תחת /assets: שנה במטמון, בלי בדיקה חוזרת', async () => {
    const r = await cacheOf('/assets/index-abc123.js')
    expect(r.status).toBe(200)
    expect(r.cache).toBe(`public, max-age=${ASSETS_MAX_AGE_SEC}, immutable`)
  })

  it('index.html נבדק מול השרת בכל ביקור (max-age=0), וקבצי מדיה סטטיים נשמרים 7 ימים במטמון', async () => {
    for (const p of ['/', '/index.html']) {
      const r = await cacheOf(p)
      expect(r.status).toBe(200)
      expect(r.cache).toBe('public, max-age=0')
    }
    const wav = await cacheOf('/sounds/portal.wav')
    expect(wav.status).toBe(200)
    expect(wav.cache).toBe(`public, max-age=${MEDIA_MAX_AGE_SEC}, stale-while-revalidate=86400`)
  })

  it('קובץ שלא קיים תחת /assets ממשיך ל-SPA כמו קודם, בלי מטמון ארוך', async () => {
    const r = await cacheOf('/assets/gone-000000.js')
    expect(r.status).toBe(200)
    expect(r.type).toContain('text/html')
    expect(r.cache).not.toContain('immutable')
  })
})
