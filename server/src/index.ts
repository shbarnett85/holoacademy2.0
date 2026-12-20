import './env.js'
import path from 'node:path'
import fs from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import express from 'express'
import cors from 'cors'
import { supabaseAdmin } from './lib/supabase.js'
import { engineFor } from './lib/modelRouter.js'
import { hasGeminiKey } from './lib/gemini.js'
import { hasRunwareKey } from './lib/runware.js'
import { getActiveImageProvider } from './lib/geminiImage.js'
import { paymentProvider } from './lib/billing/subscriptions.js'
import { injectPlayMeta, injectShowcaseBootstrap, questToPlayMeta } from './lib/playMeta.js'
import { authRouter } from './routes/auth.js'
import { getCachedShowcase, questsRouter, warmShowcaseCache } from './routes/quests.js'
import { imagesRouter } from './routes/images.js'
import { aiRouter } from './routes/ai.js'
import { adminRouter } from './routes/admin.js'
import { staffRouter } from './routes/staff.js'
import { demoDataRouter } from './routes/demoData.js'
import { sessionsRouter } from './routes/sessions.js'
import { analyticsRouter } from './routes/analytics.js'
import { analyticsV2Router, providerFor as analyticsV2ProviderFor } from './routes/analyticsV2.js'
import { resultsRouter } from './routes/results.js'
import { billingRouter } from './routes/billing.js'
import { registerAiSummaryRoutes } from './routes/aiSummary.js'
import { createAiSummaryDeps } from './lib/aiSummary/deps.js'
import { libraryRouter } from './routes/library.js'
import { funnelRouter } from './routes/funnel.js'
import { liveRoomsRouter } from './routes/liveRooms.js'
import { errorHandler } from './middleware/errors.js'
import { httpCompression } from './middleware/compress.js'
import { info, error as logError } from './lib/log.js'
import { serveClient } from './lib/staticFiles.js'

/* דחייה של promise שאף אחד לא תפס (למשל קריאה אסינכרונית בלי await בתוך נתיב): ברירת המחדל של Node היא
   לסיים את התהליך, כלומר בקשה אחת מפילה את השרת לכל המשתמשים. רושמים ללוג וממשיכים לשרת. */
process.on('unhandledRejection', (reason) => {
  logError('[process] unhandledRejection:', reason instanceof Error ? (reason.stack ?? reason.message) : reason)
})

const app = express()
app.disable('x-powered-by')
app.use(httpCompression)

/* כותרות אבטחה (CSP, HSTS, X-Frame-Options, nosniff, Referrer-Policy) — תנאי סף לסליקה ולגופים ציבוריים */
const CSP_DIRECTIVES = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://connect.facebook.net",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' https://res.cloudinary.com https://*.cloudinary.com https://*.supabase.co https://www.facebook.com data: blob:",
  "media-src 'self' https://res.cloudinary.com https://*.cloudinary.com https://*.supabase.co data: blob:",
  "connect-src 'self' https://challenges.cloudflare.com https://res.cloudinary.com https://*.supabase.co https://www.facebook.com https://connect.facebook.net",
  "frame-src https://challenges.cloudflare.com",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
].join('; ')

function getMetaPixelId(): string | null {
  const raw = (process.env.META_PIXEL_ID || process.env.VITE_META_PIXEL_ID || '').trim()
  return /^\d{5,25}$/.test(raw) ? raw : null
}

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  if (/^\/(?:ges2026(?:\/|$)|deck\/|files\/)/i.test(_req.path)) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow')
  }
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
    res.setHeader('Content-Security-Policy', CSP_DIRECTIVES)
  }
  next()
})

/* מאחורי proxy (Railway) — נדרש כדי ש-req.ip ישקף את ה-IP האמיתי של הלקוח
   (משמש את הגבלת הקצב על נקודות האימות) */
app.set('trust proxy', 1)

/* CORS — בפרודקשן הקליינט מוגש same-origin מהשרת עצמו, אז אם CLIENT_URL לא הוגדר
   אין לפתוח לכל origin (allow-all עם credentials = פרצה); same-origin לא צריך CORS
   בכלל, לכן origin:false בטוח. ה-fallback הפתוח נשמר לדב בלבד. */
const allowedOrigins = process.env.CLIENT_URL
  ? (process.env.NODE_ENV === 'production' ? [process.env.CLIENT_URL] : [process.env.CLIENT_URL, 'http://localhost:5173'])
  : process.env.NODE_ENV === 'production'
    ? false // same-origin בלבד — בלי CORS
    : true // allow all (dev fallback)
app.use(cors({ origin: allowedOrigins, credentials: true }))
/* נתיב חילוץ PDF/צילום ספר דורש תקרת payload גבוהה יותר (עד ~9MB base64); שאר הנתיבים נשארים מוגבלים ל-2MB */
app.use('/api/ai/extract-source', express.json({ limit: '10mb' }))
app.use(express.json({ limit: '2mb' }))

/* endpoint בדיקה */
/* endpoint ציבורי — בוליאני "מוגדר/לא" בלבד, בלי לחשוף שום חלק מהמפתחות עצמם */
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    superadminConfigured: !!(process.env.SUPERADMIN_EMAILS?.trim()),
    guestConfigured: !!(process.env.GUEST_EMAIL?.trim()),
    supabaseConfigured: !!(process.env.SUPABASE_URL?.trim()),
    runwareConfigured: hasRunwareKey(),
    anthropicConfigured: !!(process.env.ANTHROPIC_API_KEY?.trim()),
    geminiConfigured: hasGeminiKey(),
    /* איזה מנוע מריץ את יצירת התוכן והתמונות בפועל (flags+key) — לאימות תפעולי מרחוק */
    contentEngine: engineFor('generation'),
    imageProvider: getActiveImageProvider(),
    billingProvider: paymentProvider(),
    metaPixelConfigured: !!getMetaPixelId(),
  })
})

/* הגדרות ציבוריות בטוחות לקליינט (מאפשר הפעלת Meta Pixel ב-Railway בלי לבנות מחדש את הקליינט) */
app.get('/api/config/public', (_req, res) => {
  res.set('Cache-Control', 'public, max-age=300')
  res.json({ metaPixelId: getMetaPixelId() })
})

app.use('/api', authRouter)
app.use('/api/quests', questsRouter)
app.use('/api/quests', imagesRouter)
app.use('/api/ai', aiRouter)
app.use('/api/admin', adminRouter)
app.use('/api/staff/demo', demoDataRouter)
app.use('/api/staff', staffRouter)
app.use('/api/sessions', sessionsRouter)
app.use('/api/analytics', analyticsRouter)
app.use('/api/analytics-v2', analyticsV2Router)
app.use('/api/results', resultsRouter)
app.use('/api/billing', billingRouter)
/* סיכום מילולי של ד״ר הולו — ההרשאה והעובדות מגיעות מאותם ספקים כמו המסכים (אנליטיקה v2 / תוצאות), הספק נבחר כמו ב-/api/analytics-v2 */
app.use('/api/ai-summary', registerAiSummaryRoutes(createAiSummaryDeps({ providerFor: analyticsV2ProviderFor })))
app.use('/api/library', libraryRouter)
app.use('/api/funnel', funnelRouter)
app.use('/api/live-rooms', liveRoomsRouter)

/* SEO: robots.txt ו-sitemap.xml אמיתיים (במקום להחזיר את index.html של ה-SPA) */
app.get('/robots.txt', (req, res) => {
  const host = req.headers.host ?? 'holoacademy.ai'
  const proto = process.env.NODE_ENV === 'production' ? 'https' : req.protocol
  res.type('text/plain').send(
    `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /admin\nDisallow: /manage\nDisallow: /analytics\nDisallow: /results\nDisallow: /billing\nDisallow: /ges2026\nDisallow: /deck/\nDisallow: /files/\nSitemap: ${proto}://${host}/sitemap.xml\n`,
  )
})

app.get('/sitemap.xml', async (req, res) => {
  const host = req.headers.host ?? 'holoacademy.ai'
  const proto = process.env.NODE_ENV === 'production' ? 'https' : req.protocol
  const origin = `${proto}://${host}`
  const urls: { loc: string; lastmod?: string; priority: string }[] = [
    { loc: `${origin}/`, priority: '1.0' },
    { loc: `${origin}/creator`, priority: '0.9' },
    { loc: `${origin}/privacy`, priority: '0.3' },
    { loc: `${origin}/terms`, priority: '0.3' },
    { loc: `${origin}/accessibility`, priority: '0.3' },
  ]
  try {
    const { data } = await supabaseAdmin
      .from('quests')
      .select('id, updated_at')
      .eq('is_public', true)
      .order('updated_at', { ascending: false })
      .limit(200)
    for (const q of (data ?? []) as { id: string; updated_at?: string | null }[]) {
      urls.push({
        loc: `${origin}/play/${q.id}`,
        lastmod: q.updated_at ? new Date(q.updated_at).toISOString().slice(0, 10) : undefined,
        priority: '0.7',
      })
    }
  } catch { /* best-effort — גם בלי DB מחזירים את עמודי הליבה */ }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .map((u) => `  <url><loc>${u.loc}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}<priority>${u.priority}</priority></url>`)
    .join('\n')}\n</urlset>`
  res.type('application/xml').send(xml)
})

/* בפרודקשן — Express מגיש את ה-React bundle ומטפל ב-SPA routing.
   dist/ נמצא ב-../.. יחסית לקובץ הנוכחי (server/src/index.ts → root/dist) */
if (process.env.NODE_ENV === 'production') {
  const __dirname = path.dirname(fileURLToPath(import.meta.url))
  const distPath = path.resolve(__dirname, '../../dist')

  /* קישורי /play/:id עם תגי OG של ההדמיה (תצוגה עשירה בוואטסאפ) — חייב לבוא לפני
     ה-static וה-catch-all. best-effort: כל כשל נופל ל-index.html הרגיל. */
  let indexHtmlCache: string | null = null
  const loadIndexHtml = async () => (indexHtmlCache ??= await fs.readFile(path.join(distPath, 'index.html'), 'utf8'))

  /* דף הבית ומסכי הכניסה הצפים מעליו: הזרקת preload לתמונות הפורטל + נתוני showcase מ-RAM (0ms),
     כך שהדפדפן מוריד את תמונת הפורטל הראשונה במקביל ל-JS בלי לחכות ל-/api/quests/showcase. */
  const sendHomeHtml = async (res: express.Response) => {
    try {
      const html = await loadIndexHtml()
      const cached = getCachedShowcase()
      if (cached?.quests?.length) {
        res.set('Cache-Control', 'no-cache')
        res.type('html').send(injectShowcaseBootstrap(html, cached.quests))
        return
      }
      res.type('html').send(html)
    } catch {
      res.sendFile(path.join(distPath, 'index.html'))
    }
  }
  const HOME_OVERLAY_RE = /^\/(?:$|staff\/(?:login|signup|forgot|reset)\/?$|join(?:\/[^/]+)?\/?$|class\/[^/]+\/?$)/
  app.get('/', (_req, res) => { void sendHomeHtml(res) })

  app.get('/play/:id', async (req, res) => {
    const fallback = () => res.sendFile(path.join(distPath, 'index.html'))
    try {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.id)) { fallback(); return }
      const html = await loadIndexHtml()
      const { data: quest } = await supabaseAdmin.from('quests').select('title, game_data').eq('id', req.params.id).single()
      if (!quest) { fallback(); return }
      const url = `https://${req.headers.host ?? 'holoacademy.ai'}/play/${req.params.id}`
      res.type('html').send(injectPlayMeta(html, questToPlayMeta(quest, url)))
    } catch {
      fallback()
    }
  })

  serveClient(app, distPath)
  app.get('{*path}', (req, res) => {
    if (HOME_OVERLAY_RE.test(req.path)) { void sendHomeHtml(res); return }
    res.sendFile(path.join(distPath, 'index.html'))
  })
}

/* error handler מרכזי — תמיד אחרון */
app.use(errorHandler)

const port = Number(process.env.PORT) || 3001
const server = app.listen(port, () => {
  info(`✦ HoloAcademy server רץ על http://localhost:${port}`)
  /* חימום מיידי של מטמון ה-showcase (ורענון שקט כל 4.5 דקות) כדי שאף מבקר לא יחכה לשאילתת Supabase */
  warmShowcaseCache()
  setInterval(() => warmShowcaseCache(), 4.5 * 60_000).unref()
})

/* יצירות גדולות יכולות להימשך עד 10 דקות — מסירים את ה-timeout-ים של Node
   שעלולים לחתוך את הבקשה לפני הגבול הלוגי. הגבול האמיתי (10 דקות) נאכף
   ע"י ה-AbortController בלקוח וע"י timeout של קריאת Claude. */
server.requestTimeout = 660_000 /* 11 דקות — מסגרת חיצונית מעל ה-10 דקות */
server.headersTimeout = 665_000
server.timeout = 0 /* ללא timeout על חוסר-פעילות בשקע בזמן המתנה ל-Claude */
server.keepAliveTimeout = 660_000

/* כיבוי מסודר (Railway שולח SIGTERM לפני עצירת הקונטיינר) — מסיים בקשות פתוחות לפני יציאה */
let shuttingDown = false
function gracefulShutdown(signal: string) {
  if (shuttingDown) return
  shuttingDown = true
  info(`[process] התקבל ${signal} — סוגר חיבורים בצורה מסודרת…`)
  server.close(() => {
    info('[process] השרת נסגר בצורה נקייה')
    process.exit(0)
  })
  setTimeout(() => {
    logError('[process] כיבוי כפוי לאחר timeout של 10 שניות')
    process.exit(0)
  }, 10_000).unref()
}
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'))
process.on('SIGINT', () => gracefulShutdown('SIGINT'))
