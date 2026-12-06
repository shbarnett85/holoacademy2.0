import './env.js'
import path from 'node:path'
import fs from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import express from 'express'
import cors from 'cors'
import { supabaseAdmin } from './lib/supabase.js'
import { engineFor } from './lib/modelRouter.js'
import { injectPlayMeta, questToPlayMeta } from './lib/playMeta.js'
import { authRouter } from './routes/auth.js'
import { questsRouter } from './routes/quests.js'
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
import { errorHandler } from './middleware/errors.js'
import { info, error as logError } from './lib/log.js'
import { serveClient } from './lib/staticFiles.js'

/* דחייה של promise שאף אחד לא תפס (למשל קריאה אסינכרונית בלי await בתוך נתיב): ברירת המחדל של Node היא
   לסיים את התהליך, כלומר בקשה אחת מפילה את השרת לכל המשתמשים. רושמים ללוג וממשיכים לשרת. */
process.on('unhandledRejection', (reason) => {
  logError('[process] unhandledRejection:', reason instanceof Error ? (reason.stack ?? reason.message) : reason)
})

const app = express()

/* מאחורי proxy (Railway) — נדרש כדי ש-req.ip ישקף את ה-IP האמיתי של הלקוח
   (משמש את הגבלת הקצב על נקודות האימות) */
app.set('trust proxy', 1)

/* CORS — בפרודקשן הקליינט מוגש same-origin מהשרת עצמו, אז אם CLIENT_URL לא הוגדר
   אין לפתוח לכל origin (allow-all עם credentials = פרצה); same-origin לא צריך CORS
   בכלל, לכן origin:false בטוח. ה-fallback הפתוח נשמר לדב בלבד. */
const allowedOrigins = process.env.CLIENT_URL
  ? [process.env.CLIENT_URL, 'http://localhost:5173']
  : process.env.NODE_ENV === 'production'
    ? false // same-origin בלבד — בלי CORS
    : true // allow all (dev fallback)
app.use(cors({ origin: allowedOrigins, credentials: true }))
app.use(express.json({ limit: '2mb' }))

/* endpoint בדיקה */
/* endpoint ציבורי — בוליאני "מוגדר/לא" בלבד, בלי לחשוף שום חלק מהמפתחות עצמם */
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    superadminConfigured: !!(process.env.SUPERADMIN_EMAILS?.trim()),
    guestConfigured: !!(process.env.GUEST_EMAIL?.trim()),
    supabaseConfigured: !!(process.env.SUPABASE_URL?.trim()),
    togetherConfigured: !!(process.env.TOGETHER_API_KEY?.trim()),
    anthropicConfigured: !!(process.env.ANTHROPIC_API_KEY?.trim()),
    /* איזה מנוע מריץ את יצירת התוכן בפועל (flags+key) — לאימות תפעולי מרחוק */
    contentEngine: engineFor('generation'),
  })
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

/* בפרודקשן — Express מגיש את ה-React bundle ומטפל ב-SPA routing.
   dist/ נמצא ב-../.. יחסית לקובץ הנוכחי (server/src/index.ts → root/dist) */
if (process.env.NODE_ENV === 'production') {
  const __dirname = path.dirname(fileURLToPath(import.meta.url))
  const distPath = path.resolve(__dirname, '../../dist')

  /* קישורי /play/:id עם תגי OG של ההדמיה (תצוגה עשירה בוואטסאפ) — חייב לבוא לפני
     ה-static וה-catch-all. best-effort: כל כשל נופל ל-index.html הרגיל. */
  let indexHtmlCache: string | null = null
  app.get('/play/:id', async (req, res) => {
    const fallback = () => res.sendFile(path.join(distPath, 'index.html'))
    try {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.id)) { fallback(); return }
      indexHtmlCache ??= await fs.readFile(path.join(distPath, 'index.html'), 'utf8')
      const { data: quest } = await supabaseAdmin.from('quests').select('title, game_data').eq('id', req.params.id).single()
      if (!quest) { fallback(); return }
      const url = `https://${req.headers.host ?? 'holoacademy.ai'}/play/${req.params.id}`
      res.type('html').send(injectPlayMeta(indexHtmlCache, questToPlayMeta(quest, url)))
    } catch {
      fallback()
    }
  })

  serveClient(app, distPath)
  app.get('{*path}', (_req, res) => res.sendFile(path.join(distPath, 'index.html')))
}

/* error handler מרכזי — תמיד אחרון */
app.use(errorHandler)

const port = Number(process.env.PORT) || 3001
const server = app.listen(port, () => {
  info(`✦ HoloAcademy server רץ על http://localhost:${port}`)
})

/* יצירות גדולות יכולות להימשך עד 10 דקות — מסירים את ה-timeout-ים של Node
   שעלולים לחתוך את הבקשה לפני הגבול הלוגי. הגבול האמיתי (10 דקות) נאכף
   ע"י ה-AbortController בלקוח וע"י timeout של קריאת Claude. */
server.requestTimeout = 660_000 /* 11 דקות — מסגרת חיצונית מעל ה-10 דקות */
server.headersTimeout = 665_000
server.timeout = 0 /* ללא timeout על חוסר-פעילות בשקע בזמן המתנה ל-Claude */
server.keepAliveTimeout = 660_000
