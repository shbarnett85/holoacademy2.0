import zlib from 'node:zlib'
import type { Request, Response, NextFunction } from 'express'

/* דחיסת HTTP (Brotli / Gzip) מובנית על node:zlib (אפס תלויות חיצוניות):
   · מכווצת JSON / HTML / JS / CSS / SVG / XML / טקסט >= 1KB (חוסכת ~70%–80% בתעבורת API ו-bundles).
   · מדלגת אוטומטית על SSE (text/event-stream), בקשות Range, קבצי מדיה דחוסים מראש (mp4/webp/png/jpg/wav),
     ועל תגובות שכבר נושאות Content-Encoding. */
const COMPRESSIBLE_RE = /^(?:text\/|application\/(?:json|javascript|xml|xhtml\+xml|wasm|manifest\+json)|image\/svg\+xml)/i
const MIN_BYTES = 1024

function pickEncoding(req: Request): 'br' | 'gzip' | null {
  const accept = req.headers['accept-encoding']
  if (typeof accept !== 'string') return null
  if (/\bbr\b/i.test(accept)) return 'br'
  if (/\bgzip\b/i.test(accept)) return 'gzip'
  return null
}

function isCompressible(contentType: unknown): boolean {
  if (typeof contentType !== 'string') return false
  if (/text\/event-stream/i.test(contentType)) return false
  return COMPRESSIBLE_RE.test(contentType.trim())
}

export function httpCompression(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'HEAD' || req.headers.range) { next(); return }
  const enc = pickEncoding(req)
  if (!enc) { next(); return }

  const origSend = res.send.bind(res)
  res.send = function compressedSend(body?: unknown): Response {
    if (res.headersSent || res.getHeader('Content-Encoding')) return origSend(body)
    const ct = res.getHeader('Content-Type')
    if (!isCompressible(ct)) return origSend(body)

    const buf = Buffer.isBuffer(body)
      ? body
      : typeof body === 'string'
        ? Buffer.from(body)
        : null
    if (!buf || buf.length < MIN_BYTES) return origSend(body)

    try {
      const compressed = enc === 'br'
        ? zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } })
        : zlib.gzipSync(buf, { level: 6 })
      if (compressed.length >= buf.length) return origSend(body)
      res.setHeader('Content-Encoding', enc)
      res.vary('Accept-Encoding')
      res.removeHeader('Content-Length')
      return origSend(compressed)
    } catch {
      return origSend(body)
    }
  } as Response['send']

  next()
}
