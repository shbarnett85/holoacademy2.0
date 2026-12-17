/* תגי Open Graph דינמיים לקישורי /play/:id — קישור הדמיה ששותף בוואטסאפ/טלגרם
   מציג תצוגה עשירה (כותרת + תמונת הסצנה + תיאור). ה-crawlers של וואטסאפ/פייסבוק
   לא מריצים JS, לכן ההזרקה נעשית בשרת על ה-index.html הסטטי לפני ההגשה.
   המודול pure (ללא DB/‏fs) ונבדק ביחידה; טעינת הנתונים נשארת ב-index.ts. */

export interface PlayMeta {
  title: string
  description?: string
  imageUrl?: string
  url: string
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/* מסיר את תגי ברירת-המחדל (og / description / twitter) של index.html ומזריק את תגי
   ההדמיה במקומם + מחליף את ה-<title>. תג כפול = ה-crawler בוחר שרירותית, לכן ההסרה. */
export function injectPlayMeta(html: string, meta: PlayMeta): string {
  const title = `${escapeHtml(meta.title)} · HoloAcademy`
  const desc = escapeHtml((meta.description ?? 'שיעור למידה אינטראקטיבי — שחקו עכשיו, בלי התקנה ובלי הרשמה.').slice(0, 160))
  const tags = [
    `<meta name="description" content="${desc}" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${desc}" />`,
    meta.imageUrl ? `<meta property="og:image" content="${escapeHtml(meta.imageUrl)}" />` : '',
    `<meta property="og:url" content="${escapeHtml(meta.url)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="HoloAcademy" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
  ].filter(Boolean).join('\n    ')
  return html
    .replace(/[ \t]*<meta (?:property="og:|name="(?:description|twitter:))[^>]*>\s*\n?/g, '')
    .replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`)
    .replace('</head>', `    ${tags}\n  </head>`)
}

/* גזירת PlayMeta מהדמיה: תמונת סצנת הפתיחה + תחילת הנרטיב (ללא ניקוד, לתצוגה נקייה) */
export function questToPlayMeta(quest: { title: string; game_data: unknown }, url: string): PlayMeta {
  const gd = quest.game_data as { scenes?: { id: string; imageUrl?: string; narrative?: string }[]; entrySceneId?: string } | null
  const scenes = gd?.scenes ?? []
  const entry = scenes.find((s) => s.id === gd?.entrySceneId) ?? scenes[0]
  const narrative = (entry?.narrative ?? '').replace(/[֑-ׇ]/g, '').replace(/\s+/g, ' ').trim()
  return {
    title: quest.title,
    description: narrative ? narrative.slice(0, 150) + (narrative.length > 150 ? '…' : '') : undefined,
    imageUrl: entry?.imageUrl ?? scenes.find((s) => s.imageUrl)?.imageUrl,
    url,
  }
}

export interface ShowcaseBootstrapItem {
  id: string
  title: string
  subject: string | null
  gradeMin: number | null
  gradeMax: number | null
  sceneCount: number
  thumbUrl: string | null
  hasNarration?: boolean
}

/* מזריק ל-index.html של דף הבית:
   1. <link rel="preload" as="image" crossorigin="anonymous" fetchpriority="high"> לתמונות הפורטל הראשונות —
      כך הדפדפן מוריד את התמונה הראשונה כבר במקביל ל-JS (לפני שה-React בכלל רץ).
   2. <script id="holo-showcase-data" type="application/json"> עם רשימת השיעורים המוכנה —
      חוסך סיבוב רשת שלם ל-/api/quests/showcase בכניסה ראשונה (0ms במקום המתנה לשרת/DB). */
export function injectShowcaseBootstrap(html: string, quests: readonly ShowcaseBootstrapItem[]): string {
  const withThumb = quests.filter((q) => typeof q.thumbUrl === 'string' && q.thumbUrl.length > 0).slice(0, 8)
  if (withThumb.length === 0) return html
  const preloads = withThumb
    .slice(0, 2)
    .map((q, idx) => `<link rel="preload" as="image" href="${escapeHtml(q.thumbUrl!)}" crossorigin="anonymous"${idx === 0 ? ' fetchpriority="high"' : ''} />`)
    .join('\n    ')
  const safeJson = JSON.stringify({ quests: withThumb })
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
  const script = `<script id="holo-showcase-data" type="application/json">${safeJson}</script>`
  return html.replace('</head>', `    ${preloads}\n    ${script}\n  </head>`)
}
