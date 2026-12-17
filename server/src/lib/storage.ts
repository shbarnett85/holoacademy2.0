import { supabaseAdmin } from './supabase.js'

const IMAGE_BUCKET = 'quest-images'
const AUDIO_BUCKET = 'quest-audio'

const readyBuckets = new Set<string>()

/* יצירת bucket ציבורי אם לא קיים (idempotent) */
async function ensureBucket(bucket: string): Promise<void> {
  if (readyBuckets.has(bucket)) return
  const { data: buckets } = await supabaseAdmin.storage.listBuckets()
  if (!buckets?.find((b) => b.name === bucket)) {
    await supabaseAdmin.storage.createBucket(bucket, { public: true })
  }
  readyBuckets.add(bucket)
}

export async function uploadBase64Image(
  b64: string,
  folder: string,
  publicId: string,
  contentType = 'image/png',
): Promise<string> {
  await ensureBucket(IMAGE_BUCKET)

  const buffer = Buffer.from(b64, 'base64')
  const ext = contentType.includes('jpeg') || contentType.includes('jpg') ? 'jpg' : contentType.includes('webp') ? 'webp' : 'png'
  const path = `${folder}/${publicId}.${ext}`

  const { error } = await supabaseAdmin.storage
    .from(IMAGE_BUCKET)
    .upload(path, buffer, { contentType, upsert: true })

  if (error) throw new Error(`Supabase Storage: ${error.message}`)

  const { data } = supabaseAdmin.storage.from(IMAGE_BUCKET).getPublicUrl(path)
  return data.publicUrl
}

/* העלאת קובץ קריינות (WAV) ל-bucket נפרד quest-audio */
export async function uploadAudioBuffer(
  buffer: Buffer,
  folder: string,
  publicId: string,
  contentType = 'audio/wav',
): Promise<string> {
  await ensureBucket(AUDIO_BUCKET)

  const ext = contentType.includes('mpeg') || contentType.includes('mp3') ? 'mp3' : 'wav'
  const path = `${folder}/${publicId}.${ext}`

  const { error } = await supabaseAdmin.storage
    .from(AUDIO_BUCKET)
    .upload(path, buffer, { contentType, upsert: true })

  if (error) throw new Error(`Supabase Audio Storage: ${error.message}`)

  const { data } = supabaseAdmin.storage.from(AUDIO_BUCKET).getPublicUrl(path)
  return data.publicUrl
}

/* בדיקה האם קובץ תמונה כבר קיים ב-bucket (למשל תמונת הרפרנס הקנונית של ד"ר הולו) */
export async function getExistingImageUrl(folder: string, publicId: string): Promise<string | null> {
  try {
    await ensureBucket(IMAGE_BUCKET)
    const { data: list, error } = await supabaseAdmin.storage.from(IMAGE_BUCKET).list(folder, { search: publicId })
    if (error || !list?.length) return null
    const found = list.find((f) => f.name === `${publicId}.png` || f.name === `${publicId}.jpg` || f.name === `${publicId}.webp`)
    if (!found) return null
    const { data } = supabaseAdmin.storage.from(IMAGE_BUCKET).getPublicUrl(`${folder}/${found.name}`)
    return data.publicUrl
  } catch {
    return null
  }
}

const MAX_DOWNLOAD_BYTES = 15 * 1024 * 1024

/* אימות קשיח למניעת SSRF: מתירים הורדת תמונה מהשרת אך ורק מ-HTTPS מדומיין ה-Storage של Supabase או Cloudinary */
export function isAllowedImageUrl(raw: string): boolean {
  if (!raw || typeof raw !== 'string') return false
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:') return false
  const host = parsed.hostname.toLowerCase()
  if (host === 'res.cloudinary.com') return true
  const supaRaw = process.env.SUPABASE_URL?.trim()
  if (supaRaw) {
    try {
      if (host === new URL(supaRaw).hostname.toLowerCase()) return true
    } catch { /* ignore */ }
  }
  return false
}

/* אימות URL של תמונה שנשמר דרך restore (מותר גם נתיב יחסי בטוח של נכסי השרת כמו /lab/...) */
export function isSafeStoredImageUrl(raw: string): boolean {
  if (!raw || typeof raw !== 'string') return false
  if (raw.startsWith('/') && !raw.startsWith('//') && !raw.includes('..')) return true
  return isAllowedImageUrl(raw)
}

/* הורדת תמונה מ-URL ל-base64 + mimeType (לרפרנס דמות או עריכת תמונה בעברית) */
export async function downloadImageAsBase64(url: string): Promise<{ data: string; mimeType: string } | null> {
  if (!isAllowedImageUrl(url)) return null
  try {
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) })
    if (!res.ok) return null
    const mimeType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
    if (!mimeType.startsWith('image/')) return null
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length === 0 || buf.length > MAX_DOWNLOAD_BYTES) return null
    return { data: buf.toString('base64'), mimeType }
  } catch {
    return null
  }
}
