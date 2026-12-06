import Anthropic from '@anthropic-ai/sdk'
import { claude } from './claude.js'
import { AppError } from '../middleware/errors.js'
import { info, warn } from './log.js'

/* המודל של קריאות Sonnet שלא ביקשו מודל אחר (חלקי הגרסאות האישיות וההגהה שלהם, סקריפטים) */
const SONNET_DEFAULT = 'claude-sonnet-4-6'

/* ── המודל של יצירת שיעור: Claude Sonnet 5.5 (לבקשת המשתמש; היה Sonnet 4.6) ──
   בהשוואה עיוורת על שישה נושאים (אותו פרומפט, שופט עיוור, שני סדרים) הוא הועדף ב-10 מתוך 12 שיפוטים, עם כשליש
   משגיאות הלשון, ב-24% פחות עלות ובפחות מחצי הזמן. חזרה למודל אחר בלי דיפלוי: GENERATION_MODEL. */
const GENERATION_DEFAULT = 'claude-sonnet-5-5'
export const generationModel = (): string => process.env.GENERATION_MODEL?.trim() || GENERATION_DEFAULT

/* המודל לא זמין למפתח הזה (לא קיים בחשבון, או שאין אליו הרשאה): לא תקלה חולפת, ולכן אין טעם לנסות אותו שוב */
export const modelUnavailable = (err: unknown): boolean => err instanceof Anthropic.NotFoundError || err instanceof Anthropic.PermissionDeniedError

export async function callClaude(
  messages: { role: 'user' | 'assistant'; content: string }[],
  cachedSystem?: string,
  opts: { model?: string } = {},
): Promise<string> {
  const model = opts.model ?? SONNET_DEFAULT
  /* streaming מונע timeout של ה-SDK בפלטים ארוכים. effort=low. cachedSystem (אם סופק) —
     בלוק קבוע שנשלח כ-system עם cache_control:ephemeral; נחסך מעיבוד חוזר בקריאות
     עוקבות תוך 5 דקות (retry, יצירות רצופות, ובמיוחד ייצוא וריאציות פר-תלמיד).
     ב-Sonnet 5.5 החשיבה תמיד פועלת ונספרת ב-max_tokens; התקרה (32,000) משאירה לה מקום, והתשובה נקראת
     לפי סוג הבלוק ולא לפי המקום שלו, כי היא יכולה להתחיל בבלוק חשיבה. */
  const response = await claude.messages
    .stream({
      model,
      max_tokens: 32000,
      output_config: { effort: 'low' },
      ...(cachedSystem ? { system: [{ type: 'text' as const, text: cachedSystem, cache_control: { type: 'ephemeral' as const } }] } : {}),
      messages,
    })
    .finalMessage()
    .catch((err: unknown) => {
      /* מפתח שלא מורשה למודל החדש לא מפיל את היצירה: היא רצה על המודל הקודם, והלוג אומר למה */
      if (model === SONNET_DEFAULT || !modelUnavailable(err)) throw err
      warn(`[claude] ${model} לא זמין למפתח הזה (${err instanceof Error ? err.message.slice(0, 120) : String(err)}); ממשיכים על ${SONNET_DEFAULT}`)
      return null
    })
  if (!response) return callClaude(messages, cachedSystem, { model: SONNET_DEFAULT })
  const u = response.usage as { input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number }
  info(`[tokens] ${model}: in=${u.input_tokens} out=${u.output_tokens} cacheWrite=${u.cache_creation_input_tokens ?? 0} cacheRead=${u.cache_read_input_tokens ?? 0}`)
  /* המודלים החדשים יכולים לסרב לבקשה (stop_reason: "refusal", בלי טקסט), גם לתוכן לימודי תמים בנושאים כמו
     ביולוגיה או אבטחת מידע. ל-Sonnet 4.6 אין המסננים האלה, ולכן בקשה שסורבה נשלחת אליו פעם אחת.
     תוכן שאסור באמת נעצר בשכבת הבטיחות של המערכת (lib/contentSafety.ts), לפני היצירה ואחריה. */
  if (String(response.stop_reason) === 'refusal' && model !== SONNET_DEFAULT) {
    const category = (response as unknown as { stop_details?: { category?: string | null } }).stop_details?.category ?? 'לא צוין'
    warn(`[claude] ${model} סירב לבקשה (${category}); ניסיון אחד על ${SONNET_DEFAULT}`)
    return callClaude(messages, cachedSystem, { model: SONNET_DEFAULT })
  }
  const textBlock = response.content.find((b) => b.type === 'text')
  if (!textBlock || textBlock.type !== 'text') {
    throw new AppError(502, 'תשובה ריקה מ-Claude')
  }
  return textBlock.text
}

/* קריאת haiku מהירה (לא-streaming) — לבדיקת עובדות, תיקון ממוקד, ובדיקת בטיחות תוכן.
   system אופציונלי — מפריד לגמרי הנחיות עם מטרה שונה (כמו בטיחות) מהודעת ה-user. */
export async function callHaiku(messages: { role: 'user' | 'assistant'; content: string }[], maxTokens: number, system?: string): Promise<string> {
  const response = await claude.messages.create({
    model: 'claude-haiku-4-5',
    max_tokens: maxTokens,
    ...(system ? { system } : {}),
    messages,
  })
  const u = response.usage
  info(`[tokens] haiku: in=${u.input_tokens} out=${u.output_tokens}`)
  const block = response.content.find((b) => b.type === 'text')
  return block && block.type === 'text' ? block.text : ''
}
