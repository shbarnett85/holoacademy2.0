import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import http from 'node:http'
import zlib from 'node:zlib'
import express from 'express'
import { httpCompression } from './compress.js'

let server: Server
let port = 0

beforeAll(async () => {
  const app = express()
  app.use(httpCompression)
  app.get('/big.json', (_req, res) => {
    res.json({ items: Array.from({ length: 80 }, (_, i) => ({ id: i, text: 'שיעור הרפתקה אינטראקטיבי בעברית' })) })
  })
  app.get('/small.json', (_req, res) => { res.json({ ok: true }) })
  app.get('/sse', (_req, res) => {
    res.setHeader('Content-Type', 'text/event-stream')
    res.flushHeaders()
    res.write('data: ' + 'x'.repeat(2000) + '\n\n')
    res.end()
  })
  await new Promise<void>((r) => { server = app.listen(0, () => r()) })
  port = (server.address() as AddressInfo).port
})

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()))
})

function rawGet(path: string, acceptEncoding = 'gzip, br'): Promise<{ status: number; headers: http.IncomingHttpHeaders; raw: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path, headers: { 'Accept-Encoding': acceptEncoding } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, raw: Buffer.concat(chunks) }))
    })
    req.on('error', reject)
  })
}

describe('httpCompression', () => {
  it('מכווץ JSON גדול ב-br ומחזיר תוכן תקין לחלוטין לאחר פריסה', async () => {
    const r = await rawGet('/big.json', 'gzip, br')
    expect(r.status).toBe(200)
    expect(r.headers['content-encoding']).toBe('br')
    const decoded = JSON.parse(zlib.brotliDecompressSync(r.raw).toString('utf8')) as { items: unknown[] }
    expect(decoded.items).toHaveLength(80)
  })

  it('תומך ב-gzip כשלקוח לא תומך ב-br, ומדלג על תגובות קטנות ועל SSE', async () => {
    const gz = await rawGet('/big.json', 'gzip')
    expect(gz.headers['content-encoding']).toBe('gzip')
    expect(JSON.parse(zlib.gunzipSync(gz.raw).toString('utf8')).items).toHaveLength(80)

    const small = await rawGet('/small.json', 'br, gzip')
    expect(small.headers['content-encoding']).toBeUndefined()

    const sse = await rawGet('/sse', 'br, gzip')
    expect(sse.headers['content-encoding']).toBeUndefined()
  })
})
