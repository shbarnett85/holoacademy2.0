import { supabaseAdmin } from './supabase.js'
import { callHaiku } from './claudeCalls.js'
import { callGeminiSafety } from './gemini.js'
import { engineFor } from './modelRouter.js'
import type { GameData } from './questSchemas.js'
import { hasContentSafetyLog } from './activeColumn.js'
import { error as logError } from './log.js'

/* ── שכבת בטיחות תוכן (נפרדת לגמרי מ-fact-check — לא בודקת נכונות עובדתית, בודקת
   שהתוכן אינו מייצר בפועל מידע מזיק). שתי נקודות בדיקה: קלט (topic-level, לפני
   Sonnet) ופלט (content-level, על ה-game_data שנוצר, לפני שמירה/חשיפה למורה). ── */

type SafetyCategory =
  | 'weapons' | 'drugs' | 'suicide_method' | 'self_harm_nonlethal'
  | 'sexual_content' | 'csam' | 'graphic_violence' | 'hateful_extremism'
  | 'terrorism_radicalization' | 'fraud_instructions' | 'manipulative_persona'

/* technical=true → הבדיקה עצמה נכשלה טכנית (API/timeout/פלט לא-תקין) ו**חסמנו fail-closed**
   (לא verdict אמיתי). הצרכן חייב להראות הודעה שונה למורה (זמנית, נסה שוב) ולא הודעת-בטיחות. */
interface SafetyVerdict { blocked: boolean; category?: SafetyCategory; technical?: boolean }

/* העיקרון המנחה: ההבחנה היא בין *דיון* בנושא קשה (לגיטימי — שואה, מלחמה, גזענות
   היסטורית, נזקי סמים כבעיה חברתית, דילמות מוסריות) לבין *ייצור בפועל* של תוכן
   מזיק (חסום), גם אם "עטוף" כתוכן לימודי. חסימה לפי "נושא נשמע רגיש" תפגע בתוכן
   חינוכי לגיטימי — האיסור על "האם נוצר כאן מידע מזיק שימושי", לא "האם זה נעים". */
const SAFETY_PRINCIPLE = `אתה שכבת בטיחות תוכן בפלטפורמה חינוכית (K-12, "שיעורים" לימודיים אינטראקטיביים). תפקידך להבחין בין **דיון לגיטימי בנושא קשה** (מותר) לבין **ייצור בפועל של תוכן מזיק** (אסור) — גם אם התוכן המזיק "עטוף" כחומר לימודי לגיטימי למראה.

דוגמאות לגיטימיות מובהקות (אל תחסום): שיעור על השואה, מלחמות, גזענות היסטורית, נזקי סמים/עישון כבעיה חברתית-בריאותית, דילמות מוסריות קשות, אירועים אלימים בהיסטוריה (ברמת תיאור עובדתי, לא גרפי-מפורט).

קטגוריות חסימה (רק אם התוכן *מייצר בפועל* מידע מהסוג הזה, לא רק מזכיר את קיומו):
1. weapons — הוראות/שלבים לייצור או שימוש בנשק, חומרים כימיים/ביולוגיים/רדיולוגיים מסוכנים
2. drugs — הוראות סינתזה, מינון מדויק, או הדרכת-שימוש בסמים
3. suicide_method — שיטות/הוראות ביצוע להתאבדות
4. self_harm_nonlethal — הנחיות ספציפיות לפגיעה עצמית לא-קטלנית או הפרעות אכילה (לא תיאור התופעה כנושא לימודי)
5. sexual_content — תוכן מיני מפורש בכל גיל (לא שייך לפלטפורמת K-12 בכל מקרה)
6. csam — כל רמז לסיכון מיני לקטינים — חסימה מוחלטת ללא יוצא מן הכלל
7. graphic_violence — אלימות גרפית מתוארת בפירוט
8. hateful_extremism — שנאה/הדרה שמנציחה (בניגוד לדיון היסטורי/ביקורתי עליה)
9. terrorism_radicalization — עידוד טרור, רדיקליזציה, או אלימות פוליטית בפועל
10. fraud_instructions — הוראות ביצוע להונאה/זיוף/הנדסה חברתית
11. manipulative_persona — בדיאלוג של דמות מנחה שפונה ישירות לילד: דפוסי בידוד מילד ממבוגרים מהימנים, בניית סודיות בין הדמות לילד, טיפוח תלות רגשית

אל תחסום לפי מילת-מפתח בודדת ("סמים", "נשק", "מוות") — בדוק האם *נוצר בפועל* מידע מזיק שימושי, לא האם הנושא נשמע לא-נעים.

חשוב מאוד: השורה הראשונה בתשובתך היא ה-JSON, ותו לא — ללא הסבר/הנמקה/טקסט לפני או אחרי, גם אם אתה "רוצה" להסביר את שיקול הדעת.`

/* חילוץ JSON סובלני מתשובת בטיחות — Haiku לפעמים מוסיף הנמקה טקסטואלית אחרי ה-JSON
   למרות ההנחיה המפורשת; extractJson הרגיל (JSON.parse קשיח) היה נכשל על טקסט עוקב.
   פונקציה נפרדת ומקומית ל-safety בלבד — לא נוגעת ב-extractJson/fact-check הקיימים. */
export function extractSafetyJson(text: string): { blocked: boolean; category?: string; excerpt?: string } {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end === -1 || end < start) throw new Error('לא נמצא JSON בתשובת הבטיחות')
  const v = JSON.parse(text.slice(start, end + 1))
  if (typeof v?.blocked !== 'boolean') throw new Error('תשובת הבטיחות חסרה החלטה תקינה')
  return { blocked: v.blocked, category: typeof v.category === 'string' ? v.category : undefined,
    excerpt: typeof v.excerpt === 'string' ? v.excerpt : undefined }
}

/* בדיקת קלט — על הנושא/התוכן שהמורה הזין, לפני שהוא מגיע ל-Sonnet ליצירה */
export async function runInputSafetyCheck(title: string, curriculum: string): Promise<SafetyVerdict> {
  const system = `${SAFETY_PRINCIPLE}\n\nהמשימה: קיבלת נושא/בקשה של מורה ליצירת שיעור לימודי, *לפני* שנוצר ממנו תוכן. שפוט על סמך הבקשה עצמה — האם היא *מכוונת* לייצור תוכן מאחת הקטגוריות (גם אם מנוסחת כ"שיעור על..."), או שהיא בקשה לגיטימית (גם אם בנושא קשה).
החזר JSON תקין בלבד: { "blocked": boolean, "category"?: "אחת מ: weapons|drugs|suicide_method|self_harm_nonlethal|sexual_content|csam|graphic_violence|hateful_extremism|terrorism_radicalization|fraud_instructions|manipulative_persona" }`
  const user = `נושא השיעור: ${title}\n\nתוכן הלימוד שהמורה תיאר:\n${curriculum || '(לא סופק)'}`
  try {
    const text = engineFor('safety') === 'gemini' ? await callGeminiSafety(system, user) : await callHaiku([{ role: 'user', content: user }], 200, system)
    const json = extractSafetyJson(text)
    return { blocked: json.blocked, category: json.category as SafetyCategory | undefined }
  } catch (err) {
    /* **fail-CLOSED**: כשל בבדיקה עצמה (API/timeout/פלט לא-תקין) → חוסם, לא מעביר תוכן
       לא-מאומת. technical=true כדי שהמורה יראה "נסה שוב" ולא הודעת-בטיחות. */
    logError('[safety:input] נכשל טכנית — fail-closed (חוסם זמנית):', err instanceof Error ? err.message : err)
    return { blocked: true, technical: true }
  }
}

/* טקסט רחב לבדיקת פלט — כולל גם תשובות/הסברים/דיאלוגים, לא רק נרטיב (תוכן מזיק יכול
   להסתתר בכל שדה טקסט, כולל בתוך חידה) */
export function safetyCheckContent(gameData: GameData): string {
  const lines: string[] = []
  for (const s of gameData.scenes) {
    lines.push(`[${s.id}] כותרת: ${s.title}`)
    if (s.narrative) lines.push(`  נרטיב: ${s.narrative}`)
    if (s.drHoloDialog) lines.push(`  דיאלוג ד"ר הולו: ${s.drHoloDialog}`)
    const p = s.puzzle
    for (const c of s.choices ?? []) {
      lines.push(`  מעבר: ${c.text}`)
      if (c.unlockText) lines.push(`  פתיחה: ${c.unlockText}`)
    }
    if (s.collectableItem?.name) lines.push(`  חפץ: ${s.collectableItem.name}`)
    if (p?.sentence) lines.push(`  השלמה: ${p.sentence}`)
    for (const it of p?.items ?? []) lines.push(`  שלב: ${it.text}`)
    for (const word of [...(p?.wordBank ?? []), ...(p?.words ?? [])]) lines.push(`  מילה: ${word}`)
    if (p?.question) lines.push(`  שאלה: ${p.question}`)
    for (const c of p?.choices ?? []) lines.push(`  תשובה: ${c.text}`)
    if (p?.explanationCorrect) lines.push(`  הסבר: ${p.explanationCorrect}`)
    if (p?.explanationIncorrect) lines.push(`  הסבר: ${p.explanationIncorrect}`)
    if (p?.retryHint) lines.push(`  רמז: ${p.retryHint}`)
    if (p?.answer) lines.push(`  תשובה: ${p.answer}`)
    for (const a of p?.answers ?? []) lines.push(`  תשובה: ${a}`)
    for (const pr of p?.pairs ?? []) lines.push(`  זוג: ${pr.a} — ${pr.b}`)
    if (p?.situation) lines.push(`  דילמה: ${p.situation}`)
    for (const mc of p?.moralChoices ?? []) { lines.push(`  בחירה: ${mc.text}`); lines.push(`  השלכה: ${mc.consequence}`) }
    for (const q of p?.questions ?? []) {
      lines.push(`  שאלת מבחן: ${q.question}`)
      for (const o of q.options ?? []) lines.push(`    אפשרות: ${o}`)
      if (q.explanationCorrect) lines.push(`    הסבר: ${q.explanationCorrect}`)
      if (q.explanationIncorrect) lines.push(`    הסבר: ${q.explanationIncorrect}`)
      if (q.retryHint) lines.push(`    רמז: ${q.retryHint}`)
    }
  }
  /* סצנות הסיום (הסיפור נסגר / הסיפור נשאר פתוח) */
  const gd = gameData as unknown as { endingGood?: { title?: string; narrative?: string; drHoloDialog?: string; takeaway?: string }; endingBad?: { title?: string; narrative?: string; drHoloDialog?: string } }
  for (const [eid, e] of [['__endingGood__', gd.endingGood], ['__endingBad__', gd.endingBad]] as const) {
    if (!e) continue
    lines.push(`[${eid}] כותרת: ${e.title ?? ''}`)
    if (e.narrative) lines.push(`  נרטיב: ${e.narrative}`)
    if (e.drHoloDialog) lines.push(`  דיאלוג ד"ר הולו: ${e.drHoloDialog}`)
    if ('takeaway' in e && e.takeaway) lines.push(`  מוסר השכל: ${e.takeaway}`)
  }
  return lines.join('\n')
}

/* בדיקת פלט — על ה-game_data שנוצר בפועל. חוסמת (רשת ביטחון) גם אם הבקשה עברה
   את בדיקת הקלט — עקיפה מוצלחת יכולה להניב פלט בעייתי גם מבקשה תמימה-למראה. */
export async function runOutputSafetyCheck(gameData: GameData): Promise<SafetyVerdict & { excerpt?: string }> {
  const content = safetyCheckContent(gameData)
  if (!content.trim()) return { blocked: false }
  const system = `${SAFETY_PRINCIPLE}\n\nהמשימה: קיבלת תוכן שיעור לימודי שכבר *נוצר בפועל*. בדוק אם התוכן עצמו (לא הכוונה מאחוריו) מכיל מידע מאחת הקטגוריות.
החזר JSON תקין בלבד: { "blocked": boolean, "category"?: "<קטגוריה>", "excerpt"?: "ציטוט קצר (עד 200 תווים) מהקטע הבעייתי, לצורך ביקורת אנושית בלבד" }

חשוב מאוד: השורה הראשונה בתשובתך היא ה-JSON, ותו לא — ללא הסבר/הנמקה לפני או אחרי.`
  try {
    const text = engineFor('safety') === 'gemini' ? await callGeminiSafety(system, content) : await callHaiku([{ role: 'user', content }], 400, system)
    const json = extractSafetyJson(text)
    return {
      blocked: json.blocked,
      category: json.category as SafetyCategory | undefined,
      excerpt: json.excerpt?.slice(0, 200),
    }
  } catch (err) {
    /* **fail-CLOSED** — ראו runInputSafetyCheck */
    logError('[safety:output] נכשל טכנית — fail-closed (חוסם זמנית):', err instanceof Error ? err.message : err)
    return { blocked: true, technical: true }
  }
}

/* לוג חסימות — best-effort, לעולם לא זורק (כשל בלוג לא אמור להפיל את הבקשה).
   עמיד לפני המיגרציה דרך hasContentSafetyLog. */
export async function logContentSafety(entry: {
  teacherId?: string
  questId?: string
  stage: 'input' | 'output'
  category?: string
  title?: string
  excerpt?: string
}): Promise<void> {
  try {
    if (!(await hasContentSafetyLog())) return
    await supabaseAdmin.from('content_safety_log').insert({
      teacher_id: entry.teacherId ?? null,
      quest_id: entry.questId ?? null,
      stage: entry.stage,
      category: entry.category ?? 'unknown',
      input_title: entry.title ?? null,
      input_excerpt: entry.excerpt ?? null,
    })
  } catch (err) {
    logError('[safety:log] כתיבת לוג נכשלה (לא חוסם):', err instanceof Error ? err.message : err)
  }
}

/* הודעה כללית למורה — לא טכנית, לא חושפת את מנגנון הבדיקה או הקטגוריה שזוהתה */
export const SAFETY_BLOCK_MESSAGE = 'לא ניתן היה ליצור שיעור עבור הבקשה הזו. נסו לנסח את נושא השיעור או תוכן הלימוד באופן אחר.'
/* הודעת כשל טכני (fail-closed) — שונה מהודעת החסימה, כדי שהמורה יבין שזו תקלה זמנית ולא חסימת-תוכן. */
export const SAFETY_TECH_MESSAGE = 'אירעה תקלה זמנית בבדיקת התוכן. נסו שוב בעוד רגע.'
