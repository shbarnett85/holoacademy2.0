import { Router, type ErrorRequestHandler } from 'express'
import { createHash } from 'node:crypto'
import { supabaseAdmin } from '../lib/supabase.js'
import { claude } from '../lib/claude.js'
import { callGeminiText, hasGeminiKey } from '../lib/gemini.js'
import { engineFor } from '../lib/modelRouter.js'
import { HISTORICAL_NEGATIVE, requireRunwareKey, RunwareError } from '../lib/runware.js'
import {
  editImageInHebrew,
  generateSceneImage,
  getActiveImageProvider,
} from '../lib/geminiImage.js'
import { synthesizeHebrewNarration } from '../lib/geminiTts.js'
import {
  uploadBase64Image,
  uploadAudioBuffer,
  getExistingImageUrl,
  downloadImageAsBase64,
} from '../lib/storage.js'
import { refreshQuestThumb } from '../lib/lessonThumbStore.js'
import { reviewSceneImage } from '../lib/imageReview.js'
import { AppError } from '../middleware/errors.js'
import { DR_HOLO_PLACEHOLDER, DR_HOLO_IDENTITY, drHoloWithExpression } from '../prompts/constants.js'
import { isEstablishingScene, needsSceneImage } from '../lib/questSchemas.js'
import { requireCreator, ensureQuestAccess } from '../lib/creatorAccess.js'
import { rateLimitByUser } from '../middleware/rateLimit.js'
import { chargePaid } from '../lib/paidBudget.js'
import { assertCanCreate } from '../lib/billing/subscriptions.js'
import { COVER_SCENE_ID, COVER_SUFFIX, writeCoverPrompt } from '../lib/lessonCover.js'

export const imagesRouter = Router()

function assertImageProviderReady() {
  if (getActiveImageProvider() === 'runware') requireRunwareKey()
}

/* החלפת ה-placeholder {DR_HOLO} בזהות הקבועה + ההבעה המשתנה של הסצנה — לפני enhancement ו-Runware.
   הזהות (פנים, זקן, משקפיים, חלוק) זהה תמיד; רק ההבעה משתנה לפי טון הסצנה. */
function resolveDrHolo(prompt: string, expression?: string | null): string {
  if (!prompt.includes(DR_HOLO_PLACEHOLDER)) return prompt
  return prompt.split(DR_HOLO_PLACEHOLDER).join(drHoloWithExpression(expression))
}

/* סיומת ייחודית ל-public_id בכל יצירה-מחדש → URL חדש לגמרי שלא נמצא במטמון הדפדפן
   (אחרת אותו URL מוגש מהמטמון עם התמונה הישנה, ובמיוחד חוזר אחרי "שמור") */
function uniqueSuffix(): string {
  return Date.now().toString(36)
}

/* ── שכתוב פרומפטים היסטוריים — מנצח את ההטיה של מודל התמונות להריסות, בלי להזריק מילות שלילה/נזק ── */

const REWRITE_INSTRUCTION = `Rewrite this image prompt for a diffusion text-to-image model. The scene depicts a historical setting as it looked when NEWLY BUILT, ACTIVE, and ALIVE in its own era.
CRITICAL RULES FOR DIFFUSION MODELS:
- NEVER use negation or damage/ruin words in the output (do NOT write "no cracks", "no damage", "no wear", "no ruins", "no missing parts", "unbroken", "undamaged", "unblemished" — diffusion models read the root words and paint cracks and damage!).
- Describe newness using PURELY POSITIVE visual details only (e.g., "freshly painted walls, smooth polished marble, clean solid woodwork, gleaming glass panes, bright sunlit craftsmanship").
- ONLY if the scene shows an EXTERIOR ancient temple, amphitheater, or monument, explicitly describe its complete roof (e.g., "complete gabled roof with colorful terracotta tiles, full stone entablature and painted pediments"). For INTERIORS, streets, workshops, or landscapes, do NOT invent temple columns or roofs — simply make the existing architecture fresh, clean, solid, and lively.
- Preserve ALL characters, people, crowds, clothing, and actions from the original prompt — never remove characters!
- If the prompt contains a detailed character description (e.g. a scientist character), copy it verbatim including facial expression.
- Output ONLY the rewritten English prompt, nothing else.`

/* ניקוי דטרמיניסטי של מילות שלילה/נזק שדולפות לפרומפט חיובי (כדי ש-Qwen-Image לא יצויר סדקים ושברים) */
export function stripDamageLeakPhrases(prompt: string): string {
  return prompt
    .replace(/,?\s*\b(?:with\s+)?(?:no|without|free\s+of)\s+(?:cracks?|damage|wear|ruins?|holes?|missing\s+parts?|broken\s+\w+|decay|erosion|cracks?\s+or\s+\w+|damage\s+or\s+\w+)\b/gi, '')
    .replace(/\b(?:unbroken|undamaged|unblemished)\b/gi, 'smooth solid')
    .replace(/\s{2,}/g, ' ')
    .replace(/,\s*,+/g, ',')
    .trim()
}

/* cache בזיכרון לפי hash — לא משלמים פעמיים על אותו פרומפט ב-retry */
const rewriteCache = new Map<string, string>()

async function rewritePrompt(instruction: string, imagePrompt: string): Promise<string> {
  const key = createHash('sha1').update(instruction).update(imagePrompt).digest('hex')
  const cached = rewriteCache.get(key)
  if (cached) return cached

  try {
    const uc = `${instruction}\n\nPrompt: ${imagePrompt}`
    let rewritten = ''
    if (engineFor('imageprompt') === 'gemini') {
      rewritten = (await callGeminiText(uc, 3000)).trim() /* thinking נצרך מהתקציב */
    } else {
      const response = await claude.messages.create({
        model: 'claude-haiku-4-5',
        max_tokens: 600,
        messages: [{ role: 'user', content: uc }],
      })
      const block = response.content.find((b) => b.type === 'text')
      rewritten = block && block.type === 'text' ? block.text.trim() : ''
    }
    if (rewritten) {
      rewriteCache.set(key, rewritten)
      return rewritten
    }
  } catch {
    /* שכתוב נכשל — ממשיכים עם הפרומפט המקורי */
  }
  return imagePrompt
}

const enhanceHistoricalPrompt = async (imagePrompt: string) => stripDamageLeakPhrases(await rewritePrompt(REWRITE_INSTRUCTION, imagePrompt))

/* ── דיוק מדעי: אותה חומרה כמו דיוק היסטורי ──
   מודל התמונות טועה כשיש כמה גופים בתמונה (שמש קטנה מול כוכב לכת, שני כדורי ארץ), ולכן מפשטים את הקומפוזיציה עוד לפני היצירה */
const ACCURACY_INSTRUCTION = `This prompt goes to a text-to-image model for a children's science lesson image, and that model makes factual errors when several bodies share one image. If the prompt shows space, nature, the body, or any scientific subject, rewrite it so the image cannot teach something false:
- Keep exactly one main subject. Replace a group or lineup (several planets, a whole system, a diagram, a size comparison) with the single most relevant one.
- A celestial body floats alone in empty space with stars behind it: no other planet, moon, sun or horizon in the frame, and nothing touching, overlapping or colliding.
- The asteroid belt is scattered rocks in empty space, never a ring around planets.
- No screens, displays, labels, numbers or text.
- NEVER remove people, historical characters, or lively crowds from historical, art, or story scenes — only simplify scientific subjects (astronomy, physics, anatomy, biology).
If the prompt has no scientific subject, return it unchanged. Output only the prompt, nothing else.`

/* ── establishing shot: בתמונה הראשונה של השיעור אין דמויות ──
   הפרומפט השמור יכול לתאר אנשים (שיעור ישן, או שהמודל התעלם מההנחיה), ולכן משכתבים. כשל בשכתוב: הסיומת וה-negative עדיין נשלחים */
const ESTABLISHING_INSTRUCTION = `Rewrite this image prompt for a text-to-image model as a wide establishing shot of the place only. Remove every person, character, crowd, animal and creature, and any mention of what they do. Keep the location, era, architecture, landscape, light and mood. Output only the rewritten prompt, nothing else.`
const ESTABLISHING_SUFFIX = 'wide establishing shot, an empty place, no people, no figures, no characters, no animals'
const ESTABLISHING_NEGATIVE = 'people, person, man, woman, child, crowd, figure, character, silhouette, animal, creature'

async function scenePrompt(raw: string, expression: string | null | undefined, opts: { historical?: boolean; establishing?: boolean }): Promise<string> {
  const resolved = opts.establishing ? raw.split(DR_HOLO_PLACEHOLDER).join(' ') : resolveDrHolo(raw, expression)
  const base = stripDamageLeakPhrases(await rewritePrompt(ACCURACY_INSTRUCTION, opts.historical ? await enhanceHistoricalPrompt(resolved) : resolved))
  if (!opts.establishing) return base
  return `${(await rewritePrompt(ESTABLISHING_INSTRUCTION, base)).replace(/[.\s]+$/, '')}, ${ESTABLISHING_SUFFIX}`
}

const withNegative = (extra: string | undefined, establishing: boolean | undefined): string | undefined =>
  establishing ? [extra, ESTABLISHING_NEGATIVE].filter(Boolean).join(', ') : extra

/* ── תמונת רפרנס קנונית לד"ר הולו (לשמירה על עקביות דמות מלאה ב-Gemini Image) ── */
const DR_HOLO_REF_FOLDER = 'holoacademy/characters'
const DR_HOLO_REF_ID = 'dr_holo_canonical_v1'
let drHoloRefCache: { data: string; mimeType: string } | null = null

async function getDrHoloReference(): Promise<{ data: string; mimeType: string } | null> {
  if (getActiveImageProvider() !== 'gemini') return null
  // Runware uses the character description only. Avoid generating a discarded reference.
  if (getActiveImageProvider() !== 'gemini') return null
  if (drHoloRefCache) return drHoloRefCache
  try {
    const existingUrl = await getExistingImageUrl(DR_HOLO_REF_FOLDER, DR_HOLO_REF_ID)
    if (existingUrl) {
      const dl = await downloadImageAsBase64(existingUrl)
      if (dl) { drHoloRefCache = dl; return dl }
    }
    const refPrompt =
      `Character turnaround portrait sheet, medium shot from waist up, centered facing forward with a warm friendly smile: ${DR_HOLO_IDENTITY}. ` +
      `Clean neutral soft dark-blue holographic studio background, crisp character details, high-craft digital painting.`
    const res = await generateSceneImage({
      prompt: refPrompt,
      artStyle: 'digital-painting',
      aspectRatio: '1:1',
      hasDrHolo: true,
    })
    if (res.provider !== 'gemini') return null
    await uploadBase64Image(res.b64, DR_HOLO_REF_FOLDER, DR_HOLO_REF_ID, res.mimeType)
    drHoloRefCache = { data: res.b64, mimeType: res.mimeType }
    return drHoloRefCache
  } catch (err) {
    console.warn('[images] טעינת רפרנס ד"ר הולו נכשלה (לא חוסם):', err instanceof Error ? err.message : err)
    return null
  }
}

/* תמונת סצנה עם בקרה: טעות בתמונה מקבלת ניסיון אחד נוסף עם הטעות כהנחיה. נשארה טעות: התמונה נשמרת, והמורה מקבל אזהרה */
async function generateCheckedScene(
  prompt: string,
  style: string | undefined,
  negative: string | undefined,
  ctx: {
    establishing?: boolean
    lessonTitle?: string
    hasDrHolo?: boolean
    isHistorical?: boolean
    referenceImage?: { data: string; mimeType: string } | null
    questId?: string
  },
): Promise<{ b64: string; mimeType: string; problems: string[] }> {
  const firstRes = await generateSceneImage({
    prompt,
    artStyle: style,
    aspectRatio: '16:9',
    hasDrHolo: !!ctx.hasDrHolo,
    isHistorical: ctx.isHistorical,
    referenceImage: ctx.hasDrHolo ? ctx.referenceImage : null,
    extraNegative: negative,
    usage: ctx.questId ? { questId: ctx.questId } : undefined,
  })
  const review = await reviewSceneImage(firstRes.b64, { prompt, establishing: ctx.establishing, lessonTitle: ctx.lessonTitle })
  if (review.ok) return { b64: firstRes.b64, mimeType: firstRes.mimeType, problems: [] }
  console.log('[images] טעות בתמונה, ניסיון נוסף:', review.problems.join(' | '))
  /* ב-Runware (Qwen-Image) אסור להכניס "Must avoid: cracked/hole" לפרומפט החיובי — מודל דיפוזיה מצייר את המילים האלה!
     במקום זאת שולחים את הבעיות ל-negativePrompt ומשאירים את הפרומפט החיובי נקי וחיובי בלבד. */
  const useRunware = firstRes.provider === 'runware'
  const retryPrompt = useRunware
    ? stripDamageLeakPhrases(prompt)
    : `${prompt.replace(/[.\s]+$/, '')}. Must avoid: ${review.problems.join('; ').slice(0, 500)}`
  const retryNegative = useRunware
    ? [negative, ...review.problems].filter(Boolean).join(', ').slice(0, 800)
    : negative
  const secondRes = await generateSceneImage({
    prompt: retryPrompt,
    artStyle: style,
    aspectRatio: '16:9',
    hasDrHolo: !!ctx.hasDrHolo,
    isHistorical: ctx.isHistorical,
    referenceImage: ctx.hasDrHolo ? ctx.referenceImage : null,
    extraNegative: retryNegative,
    usage: ctx.questId ? { questId: ctx.questId } : undefined,
  })
  const again = await reviewSceneImage(secondRes.b64, { prompt, establishing: ctx.establishing, lessonTitle: ctx.lessonTitle })
  if (!again.ok) console.log('[images] נשארה טעות בתמונה:', again.problems.join(' | '))
  return { b64: secondRes.b64, mimeType: secondRes.mimeType, problems: again.problems }
}

const IMAGE_WARNING = (title: string) => `ייתכן שיש טעות בתמונה של הסצנה "${title}". כדאי לבדוק אותה וליצור אותה מחדש.`

interface ImageTask {
  title?: string
  kind: 'scene' | 'item'
  establishing?: boolean
  sceneId: string
  prompt: string
  drHoloExpression?: string
  width: number
  height: number
  publicId: string
}

interface SceneRef {
  id: string
  title?: string
  narrative?: string
  drHoloDialog?: string
  imagePrompt?: string
  imageUrl?: string
  audioUrl?: string
  drHoloExpression?: string
  puzzle?: { type?: string }
  collectableItem?: { id: string; imagePrompt?: string; imageUrl?: string }
}

/* סצנת סיום עם תמונה ייעודית (endingGood/endingBad) — מחוץ ל-scenes[] */
interface EndingRef {
  title?: string
  narrative?: string
  drHoloDialog?: string
  takeaway?: string
  imagePrompt?: string
  imageUrl?: string
  audioUrl?: string
  drHoloExpression?: string
}

interface GameDataRef {
  scenes: SceneRef[]
  entrySceneId: string
  isHistorical?: boolean
  endingGood?: EndingRef
  endingBad?: EndingRef
  /* תמונת העטיפה של השיעור (lib/lessonCover.ts) */
  cover?: { imagePrompt?: string; imageUrl?: string }
}

const FIXED_LAB_MESSAGE = 'מסכי הפתיחה והסיכום מתרחשים במעבדה קבועה, ולכן אין להם תמונה משלהם'
const isFixedLabScene = (scene: SceneRef, gd: GameDataRef): boolean => scene.id === gd.entrySceneId && !needsSceneImage(scene)

/* sceneId סינתטי של סצנות הסיום (אינן ב-scenes[]) */
const ENDING_SCENE_ID = { good: '__endingGood__', bad: '__endingBad__' } as const

/* ── שמירה בטוחה של קישורי תמונות: מיזוג אל game_data *טרי* ──
   יצירת תמונות אורכת דקות; בזמן הזה כותבים אחרים ל-game_data (בדיקת-העובדות ברקע
   כותבת factCheck+תיקוני לשון, מורה עורך סצנה). כתיבת ה-game_data שנטען בתחילת
   הבקשה הייתה דורסת את כולם (lost update — כך כל אצוות הספרייה איבדה את ה-factCheck).
   לכן: טוענים מחדש את השורה, ממזגים אליה **רק** את קישורי התמונות שנוצרו, ושומרים. */
interface ProducedImage { sceneId: string; kind: 'scene' | 'item' | 'cover'; url: string; prompt?: string }

async function saveImageUrlsFresh(questId: string, produced: ProducedImage[]): Promise<string | null> {
  if (produced.length === 0) return null
  const { data: fresh, error: fetchErr } = await supabaseAdmin
    .from('quests').select('game_data').eq('id', questId).single()
  if (fetchErr || !fresh?.game_data) return 'טעינת game_data טרי נכשלה: ' + (fetchErr?.message ?? '')
  const gd = fresh.game_data as GameDataRef
  for (const p of produced) {
    if (p.kind === 'cover') { gd.cover = { ...(gd.cover ?? {}), ...(p.prompt ? { imagePrompt: p.prompt } : {}), imageUrl: p.url }; continue }
    const scene = gd.scenes.find((s) => s.id === p.sceneId)
    if (!scene) continue
    if (p.kind === 'scene') {
      scene.imageUrl = p.url
      if (p.prompt) scene.imagePrompt = p.prompt
    }
    else if (scene.collectableItem) scene.collectableItem.imageUrl = p.url
  }
  const { error } = await supabaseAdmin.from('quests').update({ game_data: gd }).eq('id', questId)
  return error ? 'שמירת הקישורים נכשלה: ' + error.message : null
}

/* ── תמונת העטיפה של השיעור (lib/lessonCover.ts): התמונה שמייצגת את השיעור כולו, ב"שער הכניסה" אליו ──
   הפרומפט נכתב פעם אחת מתוך השיעור ונשמר (game_data.cover.imagePrompt); יצירה מחדש משתמשת בפרומפט השמור.
   אותה בקרה כמו תמונת סצנה (ניסיון נוסף כשנמצאה טעות בתמונה). unique: כתובת חדשה, כדי שהדפדפן לא יציג תמונה ישנה */
export interface CoverQuest { id: string; title: string; art_style?: string | null; game_data: unknown }
export async function produceCover(quest: CoverQuest, opts: { unique?: boolean; style?: string } = {}): Promise<{ url: string; prompt: string; problems: string[] }> {
  assertImageProviderReady()
  const gd = quest.game_data as GameDataRef
  const prompt = gd.cover?.imagePrompt || await writeCoverPrompt({ title: quest.title, gameData: gd as never })
  if (!prompt) throw new Error('לא נכתב פרומפט לתמונת העטיפה')
  /* בלי שכתוב "הדיוק המדעי" של תמונות הסצנה: הוא מפשט את התמונה לנושא אחד, ועטיפה היא נושא מרכזי עם כמה דברים סביבו.
     ההנחיות לדיוק כתובות בפרומפט של העטיפה עצמו, והבקרה על התמונה שנוצרה זהה */
  const base = `${prompt.replace(/[.\s]+$/, '')}, ${COVER_SUFFIX}`
  const checked = await generateCheckedScene(base, opts.style ?? quest.art_style ?? undefined, gd.isHistorical ? `${HISTORICAL_NEGATIVE}, ${COVER_HISTORICAL_NEGATIVE}` : undefined, { lessonTitle: quest.title, isHistorical: gd.isHistorical, questId: quest.id })
  const url = await uploadBase64Image(checked.b64, `holoacademy/${quest.id}`, `cover${opts.unique ? `_${uniqueSuffix()}` : ''}`, checked.mimeType)
  return { url, prompt, problems: checked.problems }
}
/* שמירת העטיפה (מיזוג אל game_data טרי) ויצירה מחדש של התמונה הממוזערת. מחזיר שגיאה, או null */
export async function saveCover(questId: string, cover: { url: string; prompt: string }): Promise<string | null> {
  const err = await saveImageUrlsFresh(questId, [{ sceneId: COVER_SCENE_ID, kind: 'cover', url: cover.url, prompt: cover.prompt }])
  if (!err) await refreshQuestThumb(questId).catch(() => undefined)
  return err
}
/* בעטיפה של שיעור היסטורי: מודל התמונות מוסיף כלי מעבדה וחפצים מודרניים ליד "ממציא" או "מדען" */
const COVER_HISTORICAL_NEGATIVE = 'laboratory glassware, flask, beaker, test tube, modern objects, electric light, plastic'
const COVER_WARNING = 'ייתכן שיש טעות בתמונת העטיפה של השיעור. כדאי לבדוק אותה וליצור אותה מחדש.'

/* הרצת משימות עם מקסימום 2 במקביל */
async function runPool<T>(tasks: (() => Promise<T>)[], concurrency: number): Promise<void> {
  let next = 0
  async function worker() {
    while (next < tasks.length) {
      const i = next++
      await tasks[i]()
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, worker))
}

/* הגבלת קצב ליצירת תמונות (כל תמונה היא קריאה בתשלום): לפי משתמש, ולמורה אורח ולמבקר בלי חשבון לפי IP.
   המספרים רחבים בכוונה, כדי שלא יפריעו לשימוש רגיל או להשתלמות של מורים מאותה רשת; זו בלימה של לולאה, לא תקציב. */
const GENERATE_PER_MIN = 10
const REGENERATE_PER_MIN = 20

/* POST /api/quests/:id/regenerate-image — יצירה מחדש של תמונה בודדת
   body: { sceneId, kind?: 'scene' | 'item' } */
imagesRouter.post('/:id/regenerate-image', requireCreator, rateLimitByUser('regenerate-image', REGENERATE_PER_MIN), async (req, res, next) => {
  try {
    const { sceneId, kind = 'scene' } = req.body as { sceneId?: string; kind?: 'scene' | 'item' }
    if (!sceneId) throw new AppError(400, 'חסר sceneId')

    const { data: quest, error } = await supabaseAdmin
      .from('quests')
      .select('id, title, art_style, game_data, created_by, anon_id')
      .eq('id', req.params.id)
      .single()

    if (error || !quest?.game_data) throw new AppError(404, 'שיעור לא נמצא')
    await ensureQuestAccess(req, quest as { created_by?: string | null; anon_id?: string | null })
    await assertCanCreate(req)

    const gameData = quest.game_data as GameDataRef

    /* תמונת העטיפה של השיעור: יצירה מחדש מהפרומפט השמור (או כתיבה שלו, אם עוד אין) */
    if (sceneId === COVER_SCENE_ID) {
      assertImageProviderReady()
      await chargePaid(req, 'image', { questId: quest.id })
      const cover = await produceCover(quest as CoverQuest, { unique: true })
      const saveErr = await saveCover(quest.id, cover)
      if (saveErr) throw new AppError(500, saveErr)
      res.json({ sceneId, kind: 'cover', imageUrl: cover.url, warning: cover.problems.length ? COVER_WARNING : undefined })
      return
    }

    /* מסכי הפתיחה והסיכום מתרחשים במעבדה הקבועה, ולכן אין להם תמונה משלהם */
    if (sceneId === ENDING_SCENE_ID.good || sceneId === ENDING_SCENE_ID.bad) {
      throw new AppError(400, FIXED_LAB_MESSAGE)
    }

    const scene = gameData.scenes.find((s) => s.id === sceneId)
    if (!scene) throw new AppError(404, 'סצנה לא נמצאה')
    if (kind === 'scene' && isFixedLabScene(scene, gameData)) throw new AppError(400, FIXED_LAB_MESSAGE)

    const rawPromptSrc = kind === 'item' ? scene.collectableItem?.imagePrompt : scene.imagePrompt
    if (!rawPromptSrc) throw new AppError(400, 'אין imagePrompt לתמונה זו')

    assertImageProviderReady()
    await chargePaid(req, 'image', { questId: quest.id })
    const establishing = kind === 'scene' && isEstablishingScene(scene, gameData)
    const base = kind === 'scene' ? await scenePrompt(rawPromptSrc, scene.drHoloExpression, { historical: gameData.isHistorical, establishing }) : rawPromptSrc
    const extraNeg = withNegative(gameData.isHistorical ? HISTORICAL_NEGATIVE : undefined, establishing)

    const hasDrHolo = kind === 'scene' && !establishing && rawPromptSrc.includes(DR_HOLO_PLACEHOLDER)
    const refImg = hasDrHolo ? await getDrHoloReference() : null
    let warning: string | undefined
    let b64: string
    let mimeType = 'image/png'
    if (kind === 'item') {
      const itemRes = await generateSceneImage({
        prompt: rawPromptSrc,
        artStyle: quest.art_style ?? undefined,
        aspectRatio: '1:1',
        hasDrHolo: false,
        isHistorical: gameData.isHistorical,
        extraNegative: extraNeg,
        usage: { questId: quest.id },
      })
      b64 = itemRes.b64
      mimeType = itemRes.mimeType
    } else {
      const checked = await generateCheckedScene(base, quest.art_style, extraNeg, {
        establishing,
        lessonTitle: quest.title,
        hasDrHolo,
        isHistorical: gameData.isHistorical,
        referenceImage: refImg,
        questId: quest.id,
      })
      b64 = checked.b64
      mimeType = checked.mimeType
      if (checked.problems.length) warning = IMAGE_WARNING(scene.title ?? scene.id)
    }

    /* public_id ייחודי בכל יצירה-מחדש → URL חדש (לא מהמטמון; לא חוזר לישנה אחרי "שמור") */
    const uniq = uniqueSuffix()
    const publicId = kind === 'item' ? `item_${scene.collectableItem!.id}_${uniq}` : `scene_${scene.id}_${uniq}`
    const imageUrl = await uploadBase64Image(b64, `holoacademy/${quest.id}`, publicId, mimeType)

    /* מיזוג אל game_data טרי — לא דורסים עריכות/בדיקת-עובדות שנכתבו בזמן היצירה */
    const updateErr = await saveImageUrlsFresh(quest.id, [{ sceneId, kind, url: imageUrl }])
    if (updateErr) throw new AppError(500, updateErr)
    /* תמונת הסצנה התחלפה — התמונה הממוזערת של השיעור (אם זו תמונת הכרטיס) נוצרת מחדש ברקע */
    if (kind === 'scene') void refreshQuestThumb(quest.id)

    res.json({ sceneId, kind, imageUrl, warning })
  } catch (err) {
    next(err)
  }
})

/* POST /api/quests/:id/generate-images — יצירת תמונות עם progress ב-SSE.
   body אופציונלי: { style?, regenerateAll? } — "צור תמונות מחדש": יצירה-מחדש של *כל*
   התמונות בסגנון אמנותי חדש (המורה בוחר מתוך ששת הסגנונות). הסגנון נשמר ל-art_style
   כך שגם regenerate-image עתידי של סצנה בודדת ישתמש בו. */
imagesRouter.post('/:id/generate-images', requireCreator, rateLimitByUser('generate-images', GENERATE_PER_MIN), async (req, res, next) => {
  try {
    const { style, regenerateAll } = (req.body ?? {}) as { style?: string; regenerateAll?: boolean }

    const { data: quest, error } = await supabaseAdmin
      .from('quests')
      .select('id, title, art_style, game_data, created_by, anon_id')
      .eq('id', req.params.id)
      .single()

    if (error || !quest?.game_data) throw new AppError(404, 'שיעור לא נמצא')
    await ensureQuestAccess(req, quest as { created_by?: string | null; anon_id?: string | null })
    await assertCanCreate(req)

    const gameData = quest.game_data as GameDataRef
    const artStyle = (style || quest.art_style) as string | undefined
    /* בשיעור היסטורי — negative נוסף נגד הריסות מודרניות */
    const extraNegative = gameData.isHistorical ? HISTORICAL_NEGATIVE : undefined

    /* regenerateAll → path ייחודי לכל תמונה (URL חדש, לא מוגש מהמטמון); אחרת path קבוע */
    const uniq = regenerateAll ? `_${uniqueSuffix()}` : ''

    /* איסוף המשימות: סצנות וחפצים עם imagePrompt. ברירת מחדל — רק חסרות תמונה;
       regenerateAll — כולן (יצירה-מחדש בסגנון חדש). */
    const tasks: ImageTask[] = []
    for (const scene of gameData.scenes) {
      const scenePrompt = scene.imagePrompt?.trim() || [scene.title, scene.narrative].filter(Boolean).join(' — ').trim()
      if (scenePrompt && !isFixedLabScene(scene, gameData) && (regenerateAll || !scene.imageUrl)) {
        tasks.push({
          kind: 'scene',
          title: scene.title,
          establishing: isEstablishingScene(scene, gameData),
          sceneId: scene.id,
          prompt: scenePrompt,
          drHoloExpression: scene.drHoloExpression,
          width: 1280,
          height: 720,
          publicId: `scene_${scene.id}${uniq}`,
        })
      }
      const item = scene.collectableItem
      if (item?.imagePrompt && (regenerateAll || !item.imageUrl)) {
        tasks.push({
          kind: 'item',
          sceneId: scene.id,
          prompt: item.imagePrompt,
          drHoloExpression: scene.drHoloExpression,
          width: 512,
          height: 512,
          publicId: `item_${item.id}${uniq}`,
        })
      }
    }

    /* תמונת העטיפה של השיעור: נוצרת יחד עם שאר התמונות (גם בשיעור קיים שעוד אין לו עטיפה) */
    const wantCover = gameData.scenes.length > 0 && (regenerateAll || !gameData.cover?.imageUrl)
    const total = tasks.length + (wantCover ? 1 : 0)
    if (total > 0) assertImageProviderReady()

    /* תקרה יומית: כל התמונות של הבקשה מחויבות יחד, לפני שה-SSE נפתח. תקרה מלאה: 429 ושום תמונה לא נוצרת */
    await chargePaid(req, 'image', { units: total, questId: quest.id })

    /* סגנון חדש נשמר מיד — כך שגם יצירה-מחדש של תמונה בודדת בהמשך תשתמש בו */
    if (style && style !== quest.art_style) {
      await supabaseAdmin.from('quests').update({ art_style: style }).eq('id', quest.id)
    }

    /* פתיחת SSE */
    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('Cache-Control', 'no-cache')
    res.setHeader('Connection', 'keep-alive')
    res.flushHeaders()

    const send = (payload: unknown) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`)
    }

    let completed = 0
    const warnings: string[] = []

    send({ started: true, total })

    if (total === 0) {
      send({ done: true, completed: 0, total: 0, warnings: ['אין תמונות ליצירה בשיעור זה'] })
      res.end()
      return
    }

    const folder = `holoacademy/${quest.id}`
    const needsDrHoloRef = tasks.some((t) => t.kind === 'scene' && !t.establishing && t.prompt.includes(DR_HOLO_PLACEHOLDER))
    const drHoloRef = needsDrHoloRef ? await getDrHoloReference() : null

    /* יצירה במקביל (2 בו-זמנית) — כשל בתמונה בודדת לא מפיל את השאר */
    const produced: ProducedImage[] = []
    const coverJob = async () => {
      try {
        const cover = await produceCover(quest as CoverQuest, { unique: !!regenerateAll, style: artStyle })
        if (cover.problems.length) warnings.push(COVER_WARNING)
        produced.push({ sceneId: COVER_SCENE_ID, kind: 'cover', url: cover.url, prompt: cover.prompt })
        completed++
        send({ sceneId: COVER_SCENE_ID, kind: 'cover', imageUrl: cover.url, completed, total })
      } catch (err) {
        completed++
        warnings.push(`תמונת העטיפה של השיעור נכשלה: ${err instanceof Error ? err.message : String(err)}`)
        send({ sceneId: COVER_SCENE_ID, kind: 'cover', failed: true, completed, total })
      }
    }
    await runPool(
      [...(wantCover ? [coverJob] : []), ...tasks.map((task) => async () => {
        try {
          let b64: string
          let mimeType = 'image/png'
          if (task.kind === 'item') {
            const itemRes = await generateSceneImage({
              prompt: task.prompt,
              artStyle,
              aspectRatio: '1:1',
              hasDrHolo: false,
              isHistorical: gameData.isHistorical,
              extraNegative,
              usage: { questId: quest.id },
            })
            b64 = itemRes.b64
            mimeType = itemRes.mimeType
          } else {
            const hasDrHolo = !task.establishing && task.prompt.includes(DR_HOLO_PLACEHOLDER)
            const base = await scenePrompt(task.prompt, task.drHoloExpression, { historical: gameData.isHistorical, establishing: task.establishing })
            const checked = await generateCheckedScene(base, artStyle, withNegative(extraNegative, task.establishing), {
              establishing: task.establishing,
              lessonTitle: quest.title,
              hasDrHolo,
              isHistorical: gameData.isHistorical,
              referenceImage: hasDrHolo ? drHoloRef : null,
              questId: quest.id,
            })
            b64 = checked.b64
            mimeType = checked.mimeType
            if (checked.problems.length) warnings.push(IMAGE_WARNING(task.title ?? task.sceneId))
          }
          const url = await uploadBase64Image(b64, folder, task.publicId, mimeType)

          produced.push({ sceneId: task.sceneId, kind: task.kind, url })
          completed++
          send({ sceneId: task.sceneId, kind: task.kind, imageUrl: url, completed, total })
        } catch (err) {
          completed++
          const msg = err instanceof Error ? err.message : String(err)
          warnings.push(`תמונה (${task.kind}) בסצנה ${task.sceneId} נכשלה: ${msg}`)
          send({ sceneId: task.sceneId, kind: task.kind, failed: true, completed, total })
        }
      })],
      2,
    )

    /* שמירה בטוחה — מיזוג הקישורים אל game_data טרי (לא דורסים כותבים מקבילים:
       בדיקת-העובדות ברקע, עריכות מורה) */
    const saveErr = await saveImageUrlsFresh(quest.id, produced)
    if (saveErr) warnings.push(saveErr)
    else void refreshQuestThumb(quest.id) /* התמונה הממוזערת של הכרטיס — ברקע, לא חוסמת את סיום ה-SSE */

    send({ done: true, completed, total, warnings })
    res.end()
  } catch (err) {
    /* אם ה-SSE כבר נפתח אי אפשר להחזיר סטטוס — שולחים אירוע שגיאה */
    if (res.headersSent) {
      res.write(`data: ${JSON.stringify({ error: err instanceof Error ? err.message : 'שגיאה' })}\n\n`)
      res.end()
      return
    }
    next(err)
  }
})

/* שכתוב פרומפט התמונה באנגלית לפי הוראת עריכה בעברית מהמורה (~$0.0001, ~0.4 שניות) */
async function mergeHebrewImageEdit(currentPrompt: string, instruction: string, opts: { sceneTitle?: string; historical?: boolean; establishing?: boolean }): Promise<string> {
  const uc = `You update an English text-to-image prompt based on a teacher's edit request written in Hebrew.
Current English prompt: ${currentPrompt || opts.sceneTitle || 'educational illustration'}
Teacher's edit request (Hebrew): ${instruction}

Rules:
- Apply ONLY what the teacher requested, keeping the rest of the scene, setting, and era intact.
- Output a single clean English prompt only (no quotes, no explanations, no Hebrew).
- Do NOT include art style names (no Pixar, anime, comic, watercolor) — the style is appended automatically.
- Do NOT request text, signs, labels, or letters inside the image.${opts.historical ? '\n- Historical scene: keep all buildings newly built and fully intact, never modern ruins.' : ''}${opts.establishing ? '\n- Establishing shot: keep the place empty of people, crowds, and animals.' : ''}`

  if (engineFor('imageprompt') === 'gemini') {
    const out = (await callGeminiText(uc, 600)).trim().replace(/^["']+|["']+$/g, '').trim()
    if (out) return out
  }
  const response = await claude.messages.create({
    model: 'claude-haiku-4-5',
    max_tokens: 400,
    messages: [{ role: 'user', content: uc }],
  })
  const block = response.content.find((b) => b.type === 'text')
  const out = block && block.type === 'text' ? block.text.trim().replace(/^["']+|["']+$/g, '').trim() : ''
  if (!out) throw new AppError(502, 'שכתוב הפרומפט לעריכת התמונה נכשל')
  return out
}

/* עריכת תמונה ישירה בעברית ב-Gemini Image (שומרת קומפוזיציה ודמויות), עם fallback אוטומטי ליצירה מחדש */
async function editOrRegenerateImage(opts: {
  existingUrl?: string | null
  currentPrompt: string
  instruction: string
  artStyle?: string
  sceneTitle?: string
  lessonTitle: string
  historical?: boolean
  establishing?: boolean
  isCover?: boolean
  questId: string
  mode?: 'edit' | 'regenerate'
}): Promise<{ b64: string; mimeType: string; imagePrompt: string; problems: string[]; editedInPlace: boolean }> {
  const canEditInPlace = opts.mode !== 'regenerate' && !!opts.existingUrl && hasGeminiKey()
  if (canEditInPlace) {
    try {
      const sourceImage = await downloadImageAsBase64(opts.existingUrl!)
      if (sourceImage) {
        const extraGuard = [
          opts.historical ? 'Keep historical architecture newly built and intact (no ruins).' : '',
          opts.establishing ? 'Keep the scene an empty establishing view with no people or characters.' : '',
        ].filter(Boolean).join(' ')
        const fullInstruction = extraGuard ? `${opts.instruction} (${extraGuard})` : opts.instruction
        /* מריצים במקביל: עריכה ישירה של התמונה ב-Gemini Image + סנכרון פרומפט טקסטואלי לשימוש עתידי */
        const [edited, syncedPrompt] = await Promise.all([
          editImageInHebrew({
            sourceImage,
            instruction: fullInstruction,
            artStyle: opts.artStyle,
            aspectRatio: '16:9',
            usage: { questId: opts.questId },
          }),
          mergeHebrewImageEdit(opts.currentPrompt, opts.instruction, {
            sceneTitle: opts.sceneTitle,
            historical: opts.historical,
            establishing: opts.establishing,
          }).catch(() => opts.currentPrompt),
        ])
        const review = await reviewSceneImage(edited.b64, {
          prompt: syncedPrompt || opts.instruction,
          establishing: opts.establishing,
          lessonTitle: opts.lessonTitle,
        }).catch(() => ({ ok: true, problems: [] as string[] }))
        return {
          b64: edited.b64,
          mimeType: edited.mimeType,
          imagePrompt: syncedPrompt || opts.currentPrompt,
          problems: review.ok ? [] : review.problems,
          editedInPlace: true,
        }
      }
    } catch (err) {
      console.warn('[images:edit-image] עריכה ישירה ב-Gemini Image נכשלה — עובר ליצירה מחדש מהפרומפט:', err instanceof Error ? err.message : err)
    }
  }

  /* fallback או מצב regenerate: שכתוב פרומפט באנגלית + יצירה מלאה */
  assertImageProviderReady()
  const mergedPrompt = await mergeHebrewImageEdit(opts.currentPrompt, opts.instruction, {
    sceneTitle: opts.sceneTitle,
    historical: opts.historical,
    establishing: opts.establishing,
  })
  const base = opts.isCover
    ? `${mergedPrompt.replace(/[.\s]+$/, '')}, ${COVER_SUFFIX}`
    : await scenePrompt(mergedPrompt, undefined, { historical: opts.historical, establishing: opts.establishing })
  const extraNeg = opts.isCover
    ? (opts.historical ? `${HISTORICAL_NEGATIVE}, ${COVER_HISTORICAL_NEGATIVE}` : undefined)
    : withNegative(opts.historical ? HISTORICAL_NEGATIVE : undefined, opts.establishing)
  const checked = await generateCheckedScene(base, opts.artStyle, extraNeg, {
    establishing: opts.establishing,
    lessonTitle: opts.lessonTitle,
    hasDrHolo: false,
    isHistorical: opts.historical,
    questId: opts.questId,
  })
  return {
    b64: checked.b64,
    mimeType: checked.mimeType,
    imagePrompt: mergedPrompt,
    problems: checked.problems,
    editedInPlace: false,
  }
}

/* ── POST /api/quests/:id/edit-image — עריכה ישירה של התמונה הקיימת בעברית ב-Gemini Image (עם fallback לשכתוב פרומפט) ── */
imagesRouter.post('/:id/edit-image', requireCreator, rateLimitByUser('edit-image', REGENERATE_PER_MIN), async (req, res, next) => {
  try {
    const { sceneId, instruction, mode } = (req.body ?? {}) as { sceneId?: string; instruction?: string; mode?: 'edit' | 'regenerate' }
    if (!sceneId) throw new AppError(400, 'חסר sceneId')
    if (!instruction?.trim() || instruction.trim().length < 2) throw new AppError(400, 'יש להזין הוראת עריכה בעברית')
    if (instruction.length > 500) throw new AppError(400, 'הוראת העריכה ארוכה מדי (עד 500 תווים)')

    const { data: quest, error } = await supabaseAdmin
      .from('quests')
      .select('id, title, art_style, game_data, created_by, anon_id')
      .eq('id', req.params.id)
      .single()

    if (error || !quest?.game_data) throw new AppError(404, 'שיעור לא נמצא')
    await ensureQuestAccess(req, quest as { created_by?: string | null; anon_id?: string | null })
    await assertCanCreate(req)

    const gameData = quest.game_data as GameDataRef
    if (sceneId === ENDING_SCENE_ID.good || sceneId === ENDING_SCENE_ID.bad) {
      throw new AppError(400, FIXED_LAB_MESSAGE)
    }

    /* עדכון תמונת העטיפה בהוראה חופשית בעברית (מחלון העריכה של שקופית 1) */
    if (sceneId === COVER_SCENE_ID) {
      if (mode === 'regenerate' || !gameData.cover?.imageUrl || !hasGeminiKey()) assertImageProviderReady()
      await chargePaid(req, 'imageEdit', { questId: quest.id })
      const result = await editOrRegenerateImage({
        existingUrl: gameData.cover?.imageUrl,
        currentPrompt: gameData.cover?.imagePrompt ?? '',
        instruction: instruction.trim(),
        artStyle: quest.art_style ?? undefined,
        sceneTitle: quest.title,
        lessonTitle: quest.title,
        historical: gameData.isHistorical,
        establishing: false,
        isCover: true,
        questId: quest.id,
        mode,
      })
      const imageUrl = await uploadBase64Image(result.b64, `holoacademy/${quest.id}`, `cover_edit_${uniqueSuffix()}`, result.mimeType)
      const updateErr = await saveCover(quest.id, { url: imageUrl, prompt: result.imagePrompt })
      if (updateErr) throw new AppError(500, updateErr)
      res.json({
        sceneId: COVER_SCENE_ID,
        imageUrl,
        imagePrompt: result.imagePrompt,
        editedInPlace: result.editedInPlace,
        warning: result.problems.length ? COVER_WARNING : undefined,
      })
      return
    }

    const scene = gameData.scenes.find((s) => s.id === sceneId)
    if (!scene) throw new AppError(404, 'סצנה לא נמצאה')
    if (isFixedLabScene(scene, gameData)) throw new AppError(400, FIXED_LAB_MESSAGE)

    if (mode === 'regenerate' || !scene.imageUrl || !hasGeminiKey()) assertImageProviderReady()
    await chargePaid(req, 'imageEdit', { questId: quest.id })

    const establishing = isEstablishingScene(scene, gameData)
    const result = await editOrRegenerateImage({
      existingUrl: scene.imageUrl,
      currentPrompt: scene.imagePrompt ?? '',
      instruction: instruction.trim(),
      artStyle: quest.art_style ?? undefined,
      sceneTitle: scene.title,
      lessonTitle: quest.title,
      historical: gameData.isHistorical,
      establishing,
      isCover: false,
      questId: quest.id,
      mode,
    })

    const publicId = `scene_${scene.id}_edit_${uniqueSuffix()}`
    const imageUrl = await uploadBase64Image(result.b64, `holoacademy/${quest.id}`, publicId, result.mimeType)

    const updateErr = await saveImageUrlsFresh(quest.id, [{ sceneId, kind: 'scene', url: imageUrl, prompt: result.imagePrompt }])
    if (updateErr) throw new AppError(500, updateErr)
    void refreshQuestThumb(quest.id)

    res.json({
      sceneId,
      imageUrl,
      imagePrompt: result.imagePrompt,
      editedInPlace: result.editedInPlace,
      warning: result.problems.length ? IMAGE_WARNING(scene.title ?? scene.id) : undefined,
    })
  } catch (err) {
    next(err)
  }
})

/* שמירה בטוחה של קישורי קריינות — מיזוג אל game_data טרי (לא דורס עריכות מקבילות) */
interface ProducedAudio { sceneId: string; url: string }
async function saveAudioUrlsFresh(questId: string, produced: ProducedAudio[]): Promise<string | null> {
  if (produced.length === 0) return null
  const { data: fresh, error: fetchErr } = await supabaseAdmin
    .from('quests').select('game_data').eq('id', questId).single()
  if (fetchErr || !fresh?.game_data) return 'טעינת game_data טרי נכשלה: ' + (fetchErr?.message ?? '')
  const gd = fresh.game_data as GameDataRef
  for (const p of produced) {
    if (p.sceneId === ENDING_SCENE_ID.good && gd.endingGood) { gd.endingGood.audioUrl = p.url; continue }
    if (p.sceneId === ENDING_SCENE_ID.bad && gd.endingBad) { gd.endingBad.audioUrl = p.url; continue }
    const scene = gd.scenes.find((s) => s.id === p.sceneId)
    if (scene) scene.audioUrl = p.url
  }
  const { error } = await supabaseAdmin.from('quests').update({ game_data: gd }).eq('id', questId)
  return error ? 'שמירת קישורי הקריינות נכשלה: ' + error.message : null
}

/* ── POST /api/quests/:id/generate-audio — קריינות עברית On-Demand (Gemini TTS) ב-SSE ── */
imagesRouter.post('/:id/generate-audio', requireCreator, rateLimitByUser('generate-audio', GENERATE_PER_MIN), async (req, res, next) => {
  try {
    const { regenerateAll } = (req.body ?? {}) as { regenerateAll?: boolean }

    const { data: quest, error } = await supabaseAdmin
      .from('quests')
      .select('id, game_data, created_by, anon_id')
      .eq('id', req.params.id)
      .single()

    if (error || !quest?.game_data) throw new AppError(404, 'שיעור לא נמצא')
    await ensureQuestAccess(req, quest as { created_by?: string | null; anon_id?: string | null })
    await assertCanCreate(req)

    const gameData = quest.game_data as GameDataRef
    const uniq = regenerateAll ? `_${uniqueSuffix()}` : ''

    interface AudioTask { sceneId: string; text: string; toneHint?: string; publicId: string }
    const tasks: AudioTask[] = []

    const buildSpoken = (narrative?: string, dialog?: string) =>
      [narrative?.trim(), dialog?.trim()].filter(Boolean).join('. ')

    for (const s of gameData.scenes) {
      const text = buildSpoken(s.narrative, s.drHoloDialog)
      if (text && (regenerateAll || !s.audioUrl)) {
        tasks.push({ sceneId: s.id, text, toneHint: s.drHoloExpression, publicId: `audio_${s.id}${uniq}` })
      }
    }
    if (gameData.endingGood) {
      const text = [gameData.endingGood.narrative?.trim(), gameData.endingGood.drHoloDialog?.trim(), gameData.endingGood.takeaway?.trim()].filter(Boolean).join('. ')
      if (text && (regenerateAll || !gameData.endingGood.audioUrl)) {
        tasks.push({ sceneId: ENDING_SCENE_ID.good, text, toneHint: 'celebratory, proud and warm', publicId: `audio_ending_closed${uniq}` })
      }
    }
    if (gameData.endingBad) {
      const text = buildSpoken(gameData.endingBad.narrative, gameData.endingBad.drHoloDialog)
      if (text && (regenerateAll || !gameData.endingBad.audioUrl)) {
        tasks.push({ sceneId: ENDING_SCENE_ID.bad, text, toneHint: 'encouraging, hopeful and supportive', publicId: `audio_ending_open${uniq}` })
      }
    }

    const total = tasks.length
    if (total > 0) {
      await chargePaid(req, 'audio', { units: total, questId: quest.id })
    }

    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('Cache-Control', 'no-cache')
    res.setHeader('Connection', 'keep-alive')
    res.flushHeaders()

    const send = (payload: unknown) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`)
    }

    send({ started: true, total })
    if (total === 0) {
      send({ done: true, completed: 0, total: 0, warnings: ['לכל הסצנות בשיעור כבר קיימת קריינות'] })
      res.end()
      return
    }

    const folder = `holoacademy/${quest.id}`
    let completed = 0
    const warnings: string[] = []
    const produced: ProducedAudio[] = []

    await runPool(
      tasks.map((task) => async () => {
        try {
          const { wavBuffer, durationSec } = await synthesizeHebrewNarration({
            text: task.text,
            toneHint: task.toneHint,
            usage: { questId: quest.id },
          })
          const audioUrl = await uploadAudioBuffer(wavBuffer, folder, task.publicId, 'audio/wav')
          produced.push({ sceneId: task.sceneId, url: audioUrl })
          completed++
          send({ sceneId: task.sceneId, audioUrl, durationSec, completed, total })
        } catch (err) {
          completed++
          const msg = err instanceof Error ? err.message : String(err)
          warnings.push(`קריינות לסצנה ${task.sceneId} נכשלה: ${msg}`)
          send({ sceneId: task.sceneId, failed: true, completed, total })
        }
      }),
      2,
    )

    const saveErr = await saveAudioUrlsFresh(quest.id, produced)
    if (saveErr) warnings.push(saveErr)

    send({ done: true, completed, total, warnings })
    res.end()
  } catch (err) {
    if (res.headersSent) {
      res.write(`data: ${JSON.stringify({ error: err instanceof Error ? err.message : 'שגיאה' })}\n\n`)
      res.end()
      return
    }
    next(err)
  }
})

/* ── POST /api/quests/:id/regenerate-audio — רענון קריינות לסצנה בודדת אחרי עריכת טקסט ── */
imagesRouter.post('/:id/regenerate-audio', requireCreator, rateLimitByUser('regenerate-audio', REGENERATE_PER_MIN), async (req, res, next) => {
  try {
    const { sceneId } = (req.body ?? {}) as { sceneId?: string }
    if (!sceneId || typeof sceneId !== 'string') throw new AppError(400, 'חסר sceneId')

    const { data: quest, error } = await supabaseAdmin
      .from('quests')
      .select('id, game_data, created_by, anon_id')
      .eq('id', req.params.id)
      .single()

    if (error || !quest?.game_data) throw new AppError(404, 'שיעור לא נמצא')
    await ensureQuestAccess(req, quest as { created_by?: string | null; anon_id?: string | null })
    await assertCanCreate(req)

    const gameData = quest.game_data as GameDataRef
    const buildSpoken = (narrative?: string, dialog?: string) =>
      [narrative?.trim(), dialog?.trim()].filter(Boolean).join('. ')

    let text = ''
    let toneHint: string | undefined
    let publicId = ''

    if (sceneId === ENDING_SCENE_ID.good && gameData.endingGood) {
      text = [gameData.endingGood.narrative?.trim(), gameData.endingGood.drHoloDialog?.trim(), gameData.endingGood.takeaway?.trim()].filter(Boolean).join('. ')
      toneHint = 'celebratory, proud and warm'
      publicId = `audio_ending_closed_${uniqueSuffix()}`
    } else if (sceneId === ENDING_SCENE_ID.bad && gameData.endingBad) {
      text = buildSpoken(gameData.endingBad.narrative, gameData.endingBad.drHoloDialog)
      toneHint = 'encouraging, hopeful and supportive'
      publicId = `audio_ending_open_${uniqueSuffix()}`
    } else {
      const target = gameData.scenes.find((s) => s.id === sceneId)
      if (!target) throw new AppError(404, 'סצנה לא נמצאה')
      text = buildSpoken(target.narrative, target.drHoloDialog)
      toneHint = target.drHoloExpression
      publicId = `audio_${target.id}_${uniqueSuffix()}`
    }

    if (!text) throw new AppError(400, 'אין טקסט לקריינות בסצנה זו')

    await chargePaid(req, 'audio', { units: 1, questId: quest.id })

    const { wavBuffer, durationSec } = await synthesizeHebrewNarration({
      text,
      toneHint,
      usage: { questId: quest.id },
    })
    const audioUrl = await uploadAudioBuffer(wavBuffer, `holoacademy/${quest.id}`, publicId, 'audio/wav')
    const saveErr = await saveAudioUrlsFresh(quest.id, [{ sceneId, url: audioUrl }])
    if (saveErr) throw new AppError(500, saveErr)

    res.json({ sceneId, audioUrl, durationSec })
  } catch (err) {
    next(err)
  }
})

/* Only our own fixed messages are safe to display in production. */
const handleImageError: ErrorRequestHandler = (err, _req, res, next) => {
  if (!(err instanceof RunwareError) || res.headersSent) return next(err)
  res.status(err.status).json({ error: err.message, code: err.code })
}
imagesRouter.use(handleImageError)
