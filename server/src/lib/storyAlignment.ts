/* בדיקת התאמה בין סיפור ההרפתקה לבין נושא השיעור והשאלות.
   שכבת הגנה אחרי יצירת הטקסט: תופסת מקרים שבהם המודל החליף את זירת השיעור בזירה מקבילה/מוקטנת
   (למשל שיעור על הקואליציה בכנסת שסיפורו מתרחש בבחירות לעירייה או במועצת תלמידים). */

import { callHaiku } from './claudeCalls.js'
import { callGeminiFactCheck } from './gemini.js'
import { engineFor } from './modelRouter.js'
import { extractJson, type GameData } from './questSchemas.js'
import { error as logError } from './log.js'

export interface AlignmentTopic {
  title: string
  subjectName?: string
  curriculum: string
}

export interface AlignmentCheckResult {
  ok: boolean
  aligned: boolean
  reason?: string
  suggestedSetting?: string
}

/* תקציר מרוכז של השיעור לבדיקה מהירה: נושא השיעור, כותרות ונרטיבים, סיום ושאלות מדגמיות. */
export function buildAlignmentDigest(gameData: GameData, topic: AlignmentTopic): string {
  const lines: string[] = [
    `כותרת השיעור: ${topic.title}`,
    ...(topic.subjectName ? [`מקצוע: ${topic.subjectName}`] : []),
    `נושא לימודי (תוכנית לימודים): ${topic.curriculum.slice(0, 600)}`,
    '',
    'סצנות ההרפתקה:',
  ]

  for (const s of gameData.scenes) {
    const narr = (s.narrative ?? '').replace(/\s+/g, ' ').trim().slice(0, 220)
    lines.push(`- [${s.id}] ${s.title}: ${narr}`)
    if (s.puzzle?.question) {
      lines.push(`  שאלת אתגר (${s.puzzle.type}): ${s.puzzle.question.replace(/\s+/g, ' ').trim().slice(0, 140)}`)
    }
    if (s.puzzle?.questions?.length) {
      const sample = s.puzzle.questions
        .slice(0, 2)
        .map((q) => q.question.replace(/\s+/g, ' ').trim().slice(0, 100))
        .join(' | ')
      lines.push(`  שאלות מבחן סיכום: ${sample}`)
    }
  }

  const gd = gameData as unknown as { endingGood?: { title?: string; narrative?: string } }
  if (gd.endingGood?.title || gd.endingGood?.narrative) {
    lines.push(`- [סיום] ${gd.endingGood.title ?? ''}: ${(gd.endingGood.narrative ?? '').replace(/\s+/g, ' ').trim().slice(0, 180)}`)
  }

  return lines.join('\n')
}

export function parseAlignmentResponse(rawText: string): { aligned: boolean; reason?: string; suggestedSetting?: string } {
  try {
    const parsed = extractJson(rawText) as {
      aligned?: unknown
      reason?: unknown
      suggestedSetting?: unknown
    }
    if (parsed && typeof parsed === 'object' && parsed.aligned === false) {
      const reason = typeof parsed.reason === 'string' && parsed.reason.trim()
        ? parsed.reason.trim()
        : 'עולם ההרפתקה או המוסד שבו מתרחש הסיפור אינם תואמים לנושא השיעור ולשאלות.'
      const suggestedSetting = typeof parsed.suggestedSetting === 'string' && parsed.suggestedSetting.trim()
        ? parsed.suggestedSetting.trim()
        : undefined
      return { aligned: false, reason, suggestedSetting }
    }
    return { aligned: true }
  } catch {
    return { aligned: true }
  }
}

export async function checkStoryTopicAlignment(
  gameData: GameData,
  topic: AlignmentTopic,
): Promise<AlignmentCheckResult> {
  const digest = buildAlignmentDigest(gameData, topic)
  const prompt = `אתה בודק איכות פדגוגית במערכת HoloAcademy.
בדוק שאלה אחת בלבד: האם **עולם ההרפתקה, המוסד, המקום והקונפליקט הסיפורי** מתואמים עם **נושא השיעור והשאלות**, או שהסיפור הועבר לזירה מקבילה/אחרת/מוקטנת שאינה תואמת לנושא?

מתי לסמן aligned: false (חמור — רק אי-התאמה אמיתית וברורה!):
- השיעור והשאלות עוסקים במוסד, גוף, תקופה, מקום או אירוע ספציפי — אבל סיפור ההרפתקה מתרחש במוסד/מקום/תקופה **אחרים** או בגרסה מוקטנת/מקבילה.
  דוגמאות ברורות ל-aligned: false:
  - נושא השיעור והשאלות הם על **הקואליציה בכנסת** ← אבל הסיפור מתרחש סביב **בחירות לעירייה / רשות מקומית / מועצת תלמידים**.
  - נושא השיעור הוא **בית המשפט העליון** ← אבל הסיפור מתרחש בוועדת משמעת בבית ספר.
  - נושא השיעור הוא **מערכת העיכול בגוף האדם** ← אבל הסיפור מתרחש במפעל מכוניות.
  - נושא השיעור הוא **תקופה היסטורית מסוימת** ← אבל הסיפור מתרחש בתקופה או מקום אחרים לגמרי.

מתי לסמן aligned: true (תקין — אל תדגל!):
- מסגור מעבדת ד"ר הולו ופורטל הזמן בפתיחה ובסיום — תמיד תקין.
- דמויות עזר בדיוניות שפועלות **בתוך הזירה הנכונה** (למשל עוזר פרלמנטרי בכנסת, שליח צעיר באתונה העתיקה) — תקין לגמרי.
- בנושאים מופשטים בלי מוסד פיזי יחיד (מתמטיקה, אנגלית, לשון) — הרפתקה במקום מציאותי שבו מפעילים את הידע הנלמד — תקין לגמרי.

החזר JSON תקין בלבד ללא טקסט נוסף:
{ "aligned": boolean, "reason": "הסבר קצר בעברית רק אם aligned=false", "suggestedSetting": "הזירה הנכונה שבה הסיפור צריך להתרחש (רק אם aligned=false)" }

נתוני השיעור לבדיקה:
${digest}`

  try {
    const text =
      engineFor('factcheck') === 'gemini'
        ? await callGeminiFactCheck(prompt, 4000, true)
        : await callHaiku([{ role: 'user', content: prompt }], 600)
    const parsed = parseAlignmentResponse(text)
    return { ok: true, ...parsed }
  } catch (err) {
    logError('[story-alignment] בדיקת התאמת עלילה נכשלה טכנית (fail-open):', err instanceof Error ? err.message : err)
    return { ok: false, aligned: true }
  }
}
