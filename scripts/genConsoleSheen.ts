/* מייצר את מסכת ההשתקפויות של הקונסולה (public/lab/console-sheen.webp) מתוך תמונת הקונסולה (public/lab/console.webp).
   המסכה מסמנת את נקודות האור שעל השוליים של הקונסולה (ההשתקפויות הוורודות והבהירות שעל שפת המתכת): פיקסל בהיר
   מקבל אטימות לפי הבהירות שלו, וכל השאר שקוף. PortalConsole מעביר דרכה פס אור איטי, וכך ההשתקפויות לא עומדות במקום.
   לא נכללים: השדה הלבן, המקשים והכפתור עם מסגרות הניאון שלהם (אלה מקורות אור, לא השתקפויות), והעמוד שמתחת למשטח.
   הרצה (אחרי שתמונת הקונסולה הוחלפה):  npx tsx scripts/genConsoleSheen.ts [--preview <dir>]
   הרינדור ב-Chrome המותקן (playwright-core), בלי ספריית תמונות. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { launchBrowser } from '../e2e/lib/browser.ts'

const SOURCE = 'public/lab/console.webp'
const TARGET = 'public/lab/console-sheen.webp'
const previewAt = process.argv.indexOf('--preview')
const PREVIEW = previewAt > 0 ? process.argv[previewAt + 1] : null

/* המקומות של החלקים באחוזים מהתמונה (אותם קבועים כמו AT ב-PortalConsole.tsx), עם שוליים למסגרת הניאון ולזוהר שלה */
const PARTS = [
  { left: 24.59, top: 23.17, width: 50.82, height: 17.61, pad: 3.2 },
  { left: 12.2, top: 23.9, width: 9.5, height: 14.8, pad: 2.6 },
  { left: 78.0, top: 23.9, width: 9.7, height: 14.8, pad: 2.6 },
  { left: 36.03, top: 5.44, width: 27.56, height: 13.36, pad: 0.9 },
]
/* המשטח עם המקשים: מתחתיו העמוד והבסיס, שלא נראים באתר */
const DECK_PART = 0.6
/* רוחב המסכה: חצי מהתמונה מספיק לאור רך, והקובץ קטן */
const OUT_W = 800

const browser = await launchBrowser(false)
const page = await browser.newPage()
await page.evaluate(`window.__name = (f) => f`)
const out = await page.evaluate(async ({ src, parts, deck, outW }) => {
  const img = new Image(); img.src = src; await img.decode()
  const w = outW, h = Math.round(outW * img.naturalHeight / img.naturalWidth)
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h
  const cx = cv.getContext('2d')!; cx.drawImage(img, 0, 0, w, h)
  const d = cx.getImageData(0, 0, w, h), p = d.data
  const boxes = parts.map((b) => ({ x0: (b.left - b.pad) / 100 * w, x1: (b.left + b.width + b.pad) / 100 * w, y0: (b.top / 100 * h) - b.pad / 100 * w, y1: ((b.top + b.height) / 100 * h) + b.pad / 100 * w }))
  const mask = new Float32Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const q = y * w + x, i = q * 4
    if (y > deck * h || p[i + 3] < 250) continue
    if (boxes.some((b) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1)) continue
    const r = p[i], g = p[i + 1], b = p[i + 2]
    /* צינור ניאון (כחול רווי או כתום רווי) אינו השתקפות */
    if ((b > 200 && r < 120) || (r > 200 && b < 140 && r - b > 90)) continue
    const lum = (0.3 * r + 0.5 * g + 0.2 * b) / 255
    /* רק האור עצמו: מבהירות בינונית ומעלה, בעלייה רכה */
    const t = Math.min(1, Math.max(0, (lum - 0.3) / 0.4))
    mask[q] = t * t * (3 - 2 * t)
  }
  for (let q = 0; q < w * h; q++) { const i = q * 4; p[i] = p[i + 1] = p[i + 2] = 255; p[i + 3] = Math.round(mask[q] * 255) }
  cx.putImageData(d, 0, 0)
  /* ריכוך קל, כדי שהאור לא ייראה מחוספס */
  const soft = document.createElement('canvas'); soft.width = w; soft.height = h
  const sx = soft.getContext('2d')!; sx.filter = 'blur(1.2px)'; sx.drawImage(cv, 0, 0)
  let lit = 0; for (let q = 0; q < w * h; q++) if (mask[q] > 0.2) lit++
  return { webp: soft.toDataURL('image/webp', 0.9), png: soft.toDataURL('image/png'), w, h, lit: +(lit / (w * h) * 100).toFixed(2) }
}, { src: `data:image/webp;base64,${readFileSync(SOURCE).toString('base64')}`, parts: PARTS, deck: DECK_PART, outW: OUT_W })
await page.close()

const bytes = (url: string) => Buffer.from(url.split(',')[1], 'base64')
writeFileSync(TARGET, bytes(out.webp))
console.log(`${TARGET}: ${out.w}x${out.h}, ${(bytes(out.webp).length / 1024).toFixed(0)}KB, ${out.lit}% of the image is lit`)

if (PREVIEW) {
  /* לבדיקה בעין: המסכה לבדה על כהה, והמסכה (בירוק, כדי שתבלוט) מעל הקונסולה */
  mkdirSync(PREVIEW, { recursive: true })
  const art = `data:image/webp;base64,${readFileSync(SOURCE).toString('base64')}`
  const pv = await browser.newPage({ viewport: { width: 1000, height: 1100 } })
  await pv.setContent(`<body style="margin:0;background:#2a2150"><div style="padding:20px"><img src="${out.png}" width="940"></div>
    <div style="padding:20px;position:relative"><img src="${art}" width="940" style="display:block"><div style="position:absolute;left:20px;top:20px;width:940px;aspect-ratio:${out.w}/${out.h};background:#2bff6a;-webkit-mask:url(${out.png}) 0 0/100% 100% no-repeat;mask:url(${out.png}) 0 0/100% 100% no-repeat"></div></div></body>`)
  await pv.evaluate(() => Promise.all([...document.images].map((i) => i.decode())))
  await pv.screenshot({ path: path.join(PREVIEW, 'sheen-preview.png') })
  await pv.close()
}
await browser.close()
