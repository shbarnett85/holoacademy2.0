/* קריאת PDF או צילום דף ספר לימוד והכנתם לשליחה ל-POST /api/ai/extract-source.
   תמונות גדולות ממצלמת טלפון מוקטנות אוטומטית ב-Canvas לרוחב מרבי 1800px (JPEG 0.85)
   למהירות גבוהה ועלות נמוכה, בלי לפגוע בחדות טקסט בעברית. */

const MAX_PDF_BYTES = 6 * 1024 * 1024
const MAX_IMAGE_RAW_BYTES = 15 * 1024 * 1024
const MAX_IMAGE_WIDTH = 1800

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('קריאת הקובץ נכשלה'))
    reader.readAsDataURL(blob)
  })
}

async function compressImage(file: File): Promise<{ mimeType: string; dataBase64: string }> {
  const dataUrl = await readAsDataUrl(file)
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image()
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error('לא הצלחנו לקרוא את התמונה'))
    el.src = dataUrl
  })
  const scale = img.width > MAX_IMAGE_WIDTH ? MAX_IMAGE_WIDTH / img.width : 1
  const w = Math.max(1, Math.round(img.width * scale))
  const h = Math.max(1, Math.round(img.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    const b64 = dataUrl.split(',')[1] ?? ''
    return { mimeType: file.type || 'image/jpeg', dataBase64: b64 }
  }
  ctx.drawImage(img, 0, 0, w, h)
  const outUrl = canvas.toDataURL('image/jpeg', 0.86)
  return { mimeType: 'image/jpeg', dataBase64: outUrl.split(',')[1] ?? '' }
}

export async function prepareSourceUpload(file: File): Promise<{ mimeType: string; dataBase64: string; fileName: string }> {
  const type = file.type.toLowerCase()
  if (type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
    if (file.size > MAX_PDF_BYTES) {
      throw new Error('קובץ ה-PDF גדול מדי (עד 6MB) — אפשר להעלות פרק או עמודים נבחרים')
    }
    const dataUrl = await readAsDataUrl(file)
    return { mimeType: 'application/pdf', dataBase64: dataUrl.split(',')[1] ?? '', fileName: file.name }
  }
  if (type.startsWith('image/')) {
    if (file.size > MAX_IMAGE_RAW_BYTES) {
      throw new Error('התמונה גדולה מדי (עד 15MB)')
    }
    const compressed = await compressImage(file)
    return { ...compressed, fileName: file.name }
  }
  throw new Error('אפשר להעלות קובץ PDF או תמונה (צילום דף מספר / דף עבודה)')
}
