import path from 'node:path'
import express, { type Express } from 'express'

/* הגשת הקליינט הבנוי (dist) בפרודקשן.
   · /assets: הקבצים ש-Vite בונה נושאים hash בשם → שנה במטמון (immutable).
   · קבצי מדיה סטטיים (וידאו, תמונות, סאונד, פונטים): 7 ימים במטמון + stale-while-revalidate ליום,
     כדי שמבקרים חוזרים לא יורידו מחדש ~16MB של נכסי מעבדה/צלילים בכל טעינה.
   · index.html ושאר קבצים ללא סיומת מדיה: max-age=0 — נבדקים מול השרת בכל ביקור כדי שדיפלוי ייראה מיד. */
export const ASSETS_MAX_AGE_SEC = 365 * 24 * 60 * 60
export const MEDIA_MAX_AGE_SEC = 7 * 24 * 60 * 60
const STATIC_MEDIA_RE = /\.(?:webp|png|jpe?g|gif|svg|ico|mp4|webm|mp3|wav|ogg|woff2?|ttf)$/i

export function serveClient(app: Express, distPath: string): void {
  app.use('/assets', express.static(path.join(distPath, 'assets'), { immutable: true, maxAge: ASSETS_MAX_AGE_SEC * 1000 }))
  app.use(
    express.static(distPath, {
      setHeaders(res, filePath) {
        if (STATIC_MEDIA_RE.test(filePath)) {
          res.setHeader('Cache-Control', `public, max-age=${MEDIA_MAX_AGE_SEC}, stale-while-revalidate=86400`)
        }
      },
    }),
  )
}
