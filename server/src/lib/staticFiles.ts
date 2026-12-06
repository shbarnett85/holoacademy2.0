import path from 'node:path'
import express, { type Express } from 'express'

/* הגשת הקליינט הבנוי (dist) בפרודקשן.
   · /assets: הקבצים ש-Vite בונה נושאים hash בשם, ולכן התוכן של כתובת לא משתנה לעולם.
     הדפדפן שומר אותם שנה ולא שואל שוב את השרת (immutable). קובץ שלא קיים ממשיך הלאה, כמו קודם.
   · כל השאר (index.html, והקבצים של public בלי hash: סרטונים, צלילים, לוגו): ברירת המחדל של Express,
     כלומר בדיקה מול השרת בכל ביקור. קובץ שהוחלף באותו שם נראה מיד אחרי דיפלוי. */
export const ASSETS_MAX_AGE_SEC = 365 * 24 * 60 * 60

export function serveClient(app: Express, distPath: string): void {
  app.use('/assets', express.static(path.join(distPath, 'assets'), { immutable: true, maxAge: ASSETS_MAX_AGE_SEC * 1000 }))
  app.use(express.static(distPath))
}
