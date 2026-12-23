import { supabaseAdmin } from './supabase.js'
import { callHaiku } from './claudeCalls.js'
import { callGeminiFactCheck, callGeminiText } from './gemini.js'
import { engineFor } from './modelRouter.js'
import {
  extractJson,
  checkAnswerConsistency,
  lintDetachedClitics,
  lintHighRegister,
  lintKnownErrors,
  lintRepetition,
  findForeignScriptWords,
  applyForeignWordReplacements,
  type FactCheckMeta,
  type GameData,
} from './questSchemas.js'
import { enforceNarrativePhrasing, applyNiqqudToGameData } from './questVariants.js'
import type { FormOfAddress } from '../prompts/questPrompt.js'
import { info, error as logError } from './log.js'

/* ── שכבה 2: בדיקת עובדות (fact-check) ── */

export interface FactError {
  sceneId?: string
  problem: string
  correction?: string
}

/* התוכן הטקסטואלי הנבדק — כותרות, נרטיבים, שאלות, תשובות, הסברים וכל שדה חידה בעל מפתח תשובה (לא imagePrompt). sceneIds? = רק סצנות אלו. */
export function factCheckContent(gameData: GameData, sceneIds?: string[]): string {
  const lines: string[] = []
  for (const s of gameData.scenes) {
    if (sceneIds && !sceneIds.includes(s.id)) continue
    lines.push(`[${s.id}] כותרת: ${s.title}`)
    if (s.narrative) lines.push(`  נרטיב: ${s.narrative}`)
    if (s.drHoloDialog) lines.push(`  דיאלוג ד"ר הולו: ${s.drHoloDialog}`)
    const p = s.puzzle
    if (p) {
      if (p.question) lines.push(`  שאלה (${p.type}): ${p.question}`)
      /* רב-ברירה / נכון-לא-נכון: מציגים את כל האפשרויות ומסמנים איזו מסומנת כנכונה */
      if (p.choices && p.choices.length > 0) {
        const marked = p.choices.find((c) => c.isCorrect)?.text
        if (marked) lines.push(`    התשובה המסומנת כנכונה: ${marked}`)
        if (p.type !== 'trueFalse') {
          for (const c of p.choices) lines.push(`    אפשרות${c.isCorrect ? ' [נכונה]' : ''}: ${c.text}`)
        }
      }
      if (p.explanationCorrect) lines.push(`    הסבר לתשובה נכונה: ${p.explanationCorrect}`)
      if (p.explanationIncorrect) lines.push(`    הסבר לתשובה שגויה: ${p.explanationIncorrect}`)
      /* מבחן סיכום (finalQuiz): שאלה + כל האפשרויות + התשובה המסומנת + הסברים */
      for (const [qi, q] of (p.questions ?? []).entries()) {
        lines.push(`  שאלת מבחן ${qi + 1}: ${q.question}`)
        if (Array.isArray(q.options)) {
          const correctOpt = q.options[q.correctIndex]
          if (correctOpt) lines.push(`    התשובה המסומנת כנכונה: ${correctOpt}`)
          for (const [oi, opt] of q.options.entries()) {
            lines.push(`    אפשרות${oi === q.correctIndex ? ' [נכונה]' : ''}: ${opt}`)
          }
        }
        if (q.explanationCorrect) lines.push(`    הסבר לתשובה נכונה: ${q.explanationCorrect}`)
        if (q.explanationIncorrect) lines.push(`    הסבר לתשובה שגויה: ${q.explanationIncorrect}`)
      }
      /* התאמת זוגות / זיכרון: כל זוג הוא טענה שהמושג וההסבר מתאימים */
      for (const pr of p.pairs ?? []) lines.push(`  זוג נכון: ${pr.a} — ${pr.b}`)
      /* השלמת משפט */
      if (p.sentence) lines.push(`  משפט להשלמה: ${p.sentence}`)
      if (p.answers?.length) lines.push(`  תשובות השלמה: ${p.answers.join(' | ')}`)
      else if (p.answer) lines.push(`  תשובת השלמה: ${p.answer}`)
      /* סידור ברצף: לפי הסדר המסומן כנכון (לאיתור סדר כרונולוגי/לוגי שגוי) */
      if (p.items?.length && p.correctOrder?.length) {
        const byId = new Map(p.items.map((it) => [it.id, it.text]))
        const ordered = p.correctOrder.map((id, i) => `${i + 1}. ${byId.get(id) ?? id}`)
        lines.push(`  סדר מסומן כנכון: ${ordered.join(' → ')}`)
      }
      /* דילמה ערכית */
      if (p.situation) lines.push(`  מצב דילמה: ${p.situation}`)
      for (const mc of p.moralChoices ?? []) {
        lines.push(`  בחירת דילמה: ${mc.text}${mc.consequence ? ` → ${mc.consequence}` : ''}`)
      }
    }
  }
  /* הסיומים היו שטח מת של הבדיקה — "שתחוסכו" ישב ב-endingGood ואיש לא בדק
     אותו. מזהים פסאודו (__endingGood__/__endingBad__), כמו אצל התמונות. */
  const gd = gameData as unknown as { endingGood?: { title?: string; narrative?: string; drHoloDialog?: string; takeaway?: string }; endingBad?: { title?: string; narrative?: string; drHoloDialog?: string } }
  for (const [eid, e] of [['__endingGood__', gd.endingGood], ['__endingBad__', gd.endingBad]] as const) {
    if (!e) continue
    if (sceneIds && !sceneIds.includes(eid)) continue
    lines.push(`[${eid}] כותרת: ${e.title ?? ''}`)
    if (e.narrative) lines.push(`  נרטיב: ${e.narrative}`)
    if (e.drHoloDialog) lines.push(`  דיאלוג ד"ר הולו: ${e.drHoloDialog}`)
    if ('takeaway' in e && e.takeaway) lines.push(`  מוסר השכל: ${e.takeaway}`)
  }

  return lines.join('\n')
}

/* בדיקת עובדות על haiku (משימת זיהוי פשוטה — מהיר פי כמה מ-sonnet). מחזיר ok=false אם נכשלה טכנית.
   sceneIds? — לבדוק רק סצנות מסוימות (לבדיקה החוזרת אחרי תיקון). */
export async function runFactCheck(gameData: GameData, sceneIds?: string[], factBrief?: string): Promise<{ ok: boolean; errors: FactError[] }> {
  const content = factCheckContent(gameData, sceneIds)
  if (!content.trim()) return { ok: true, errors: [] }
  /* קטגוריה 9 — אימות מול המקור המאוחזר (grounding brief), לא מול זיכרון המודל:
     טענה ביוגרפית/עובדתית על הדמות האמיתית שאינה נתמכת במקור → דגל להסרה/הכללה. */
  const briefBlock = factBrief
    ? `\n9. **טענה ביוגרפית שאינה נתמכת במקור (קישוט-הזיה)** — מצורף למטה "מקור עובדתי מאומת" על הדמות/הנושא. השווה **כל טענה עובדתית על הדמות האמיתית** (עיר, שפות, השכלה, תאריכים, שמות, קשרים, ציטוטים מפיה, כישורים) אל המקור: טענה שאינה מופיעה בו — דגל אותה, גם אם היא נשמעת סבירה או שאתה "יודע" אותה ממקום אחר (בדוק מול המקור בלבד, לא מול הידע שלך). ב-correction הצע ניסוח כללי יותר או הסרה. **אל תדגל** את העטיפה הדמיונית (ד"ר הולו, פורטלים, הסצנה המומצאת) — רק טענות על הדמות/האירוע האמיתיים.\n\n[המקור העובדתי המאומת]:\n${factBrief}\n`
    : ''
  const instruction = `אתה בודק עובדות **ותקניות-לשון** בכלי חינוכי לילדי בית ספר יסודי. עבור על התוכן הבא וזהה ${factBrief ? 'תשעה' : 'שמונה'} סוגי בעיות (בעברית עכשווית, לא סגנון ספרותי):

1. **שגיאות עובדתיות/היסטוריות/אנכרוניזמים** — דמות בתקופה הלא נכונה, מבנה שטרם נבנה או כבר נהרס, טכנולוגיה שטרם הומצאה, נתון/תאריך/קשר שגוי.
2. **ביטויים מדעיים/לוגיים חסרי-משמעות או מטעים** — ניסוח שנשמע "מדעי" אך אין לו פשר אמיתי או שמטעה תפיסתית (למשל "גביש של אוויר", "אנרגיה שלילית של חום"), **גם אם הרעיון הכללי מאחוריו נכון**. דגל את הביטוי והצע ניסוח מדעי תקין.
3. **כפל-תרגום בשם לועזי** — מילת-תפקיד עברית לפני שם לועזי שכבר מכיל אותה (למשל "כנסיית ווסטמינסטר אביי" = כנסייה+Abbey, "נהר התמזה ריבר", "מדבר הסהרה" = מדבר+صحراء). דגל והצע את השם המקובל בעברית.
4. **בלבולי מילים דומות-צליל (החמורה שבטעויות הלשון)** — מילה שנשמעת דומה אך שונה לגמרי במשמעות, "נשמעת נכון" לילד שרוכש קריאה. דוגמאות (חפש גם דפוסים דומים שלא ברשימה): חשוב/קשוב, ניכר/ניגר, מסוגל/מסוגר, נדמה/נרדם, מְשַׁדֵּךְ (=matchmaking)/מְשַׁגֵּר-מְשַׁנֵּעַ-מַעֲבִיר, **צָדוּ** (=hunted, מ"לצוד")/**צִיְּידוּ** (=equipped, מ"לצייד") — במיוחד בהקשר ציד ("יצאו לציד ואז _ צבי" → צָדוּ). כל מקרה שמילה נשמעת "כמעט נכון" בהקשר אך משמעותה שונה — דגל.
5. **התאמות דקדוקיות שגויות** — (א) **מין**: שם עצם נקבה/זכר עם פועל-תואר-מילת-שאלה בגוף הלא-נכון (למשל "כמה שוקל הגלקסיה"→"שוקלת", "איזו אור"→"איזה", "המים זורמת"→"זורמים"), במיוחד בשמות עצם לא-אינטואיטיביים (שמיים=זכר רבים, דלת=נקבה, שולחן=זכר). (ב) **מספר**: יחיד/רבים (למשל "הילדים הולך"→"הולכים"), במיוחד שמות עצם שנראים יחיד אך הם רבים (מים, שמיים, חיים) ולהפך. (ג) **זמן פועל**: קפיצה לא-מוסברת בין עבר להווה בתוך אותה פסקה/משפט. (ד) **סמיכות מאולצת**: "לב ביסקוויט" במקום "הלב של ביסקוויט" — סמיכות ספרותית לא-טבעית לילדים. (ה0) **סיומת חבורה תלושה** — סיומת שנכתבה כמילה נפרדת ("ליד כם"→"לידכם", "אצל כם"→"אצלכם"); "כם" איננה מילה עברית לעולם — דגל תמיד. (ה) **צורת פועל מומצאת/שגויה**, במיוחד בגוף שני רבים בעבר — למשל "תודיתם" (לא מילה; הנכון "הודיתם" מהפועל להודות), "ברכתם" שמנוקד כשם עצם. (ו) **גזירה מורפולוגית שגויה — שורש נכון, משקל/בניין שגוי**: מילה מהשורש הנכון אך בצורה של דבר אחר, ששתי הצורות בה מילים תקינות במילון (בודק איות לא יתפוס) — הבדיקה היא אם הצורה מתאימה לכוונה בהקשר. במיוחד: **אדם↔כלי** ("מחשבים כמו פרידריך האייק" → **הוגים/חושבים**; "מחשבים"=מכונות), **אקטיבי↔פסיבי** ("פקידים שלא בחרו אנשים" כשהכוונה שהאנשים לא בחרו אותם → "פקידים **שלא נבחרו**"), פועל↔שם-עצם. (ז) **הבלעת אות יחס (במיוחד מ׳ השימוש)** לפני מילה שמתחילה באותה אות — למשל "אות חדש מקדש עתיק" → "**ממקדש** עתיק", "הגיע מצרים" → "**ממצרים**", "יצאו מערה" → "**ממערה**". דגל רק אי-התאמה **חד-משמעית ובטוחה** (לא שם עצם דו-מיני/צורת-רבים חריגה שנויה-במחלוקת).
6. **משפטים שבורים או חסרי נושא** — משפט שנראה כתוצר של דחיסה/עריכה חלקית: חסר נושא ברור, פועל תלוי-באוויר, או צירוף מילים שלא מרכיב משפט תקין דקדוקית. אם אי-אפשר לזהות "מי עושה מה" בקריאה ראשונה — דגל, **גם כשכל מילה בו לבדה תקינה** (למשל "ידעתי שאל תהיה נגדי נגיעה בטרם שחרר הידית" — לא מובן; נסח מחדש את הכוונה בעברית פשוטה). **חל במלואו גם על דיאלוג מצוטט של דמויות (טקסט בתוך מירכאות)**: חיקוי "מקראי"/ארכאי עם תחביר שבור איננו סגנון לגיטימי אלא שגיאה (למשל "אחת אבן"→"אבן אחת", "וולא יש הגנה"→"ואין הגנה", משפט פסאודו-עתיק שאינו מובן בקריאה ראשונה). ב-correction נסח מחדש בעברית תקנית תוך שמירת התוכן והדובר. (ציטוט מקור אמיתי ומדויק — כמו פסוק תנ"כי — תקין ואינו מדוגל.)
7. **בחירת-מילה שגויה סמנטית וצירוף מתורגם-מילולית** — (א) פועל/שם-עצם שלא מתאים סמנטית להקשר גם אם דקדוקית תקין (למשל "דגם לו לאיזה כיוון ללכת" — "דגם"=יצר-דגם, הכוונה "הצביע/רמז"). (ב0) **ניב/צירוף-כבול מרוסק** — ניב שהורכב לא נכון ("מן הסוף לסוף"→"מההתחלה ועד הסוף", "יד ביד עם"→"יחד עם") — דגל תמיד; (ב) צירוף מתורגם-מילולית מאנגלית שאינו עברית טבעית (למשל "סביב אתכם"=around you, התקני "סְבִיבְכֶם"). (ג) עברית "מתורגמת"/גבוהה-מדי שמרגישה מאולצת בפי ילד — העדף "ה-X של Y" על סמיכות ספרותית ומשפטים קצרים (עד כ-15 מילה) על פסוקיות מרובות. **התעלם מהניקוד** — הוא תקין; בדוק בחירת-מילה ותחביר בלבד.
8. **תשובה שגויה בחידת נכון/לא-נכון (חמור)** — כשמופיעה שורת "התשובה המסומנת כנכונה", הערך בעצמך אם ההיגד שבשאלה הוא **אמת או שקר במציאות**, והשווה לתשובה המסומנת. אם היגד **נכון עובדתית** מסומן "לא נכון", או היגד **שקרי** מסומן "נכון" — זו שגיאה חמורה (התלמיד נכשל על תשובה נכונה, או לומד עובדה שגויה). דגל רק כשאתה **בטוח לחלוטין** בערך-האמת של ההיגד (עובדה מוכרת וחד-משמעית), לא בהיגד מעורפל/שנוי-במחלוקת. ב-correction ציין את ערך-האמת הנכון של ההיגד.
9. **פנייה לתלמיד שאינה בלשון רבים** (הלינט הדטרמיניסטי של זה רץ ביצירה; כאן שיקול דעת — הוא לא מוזן לתיקון האוטומטי כי אינו מבחין בין פנייה לתלמיד לדמות שמדברת לדמות) — כל טקסט שמופנה אל התלמיד חייב להיות בלשון רבים ("אתם", "בחרו", "גיליתם"). דגל פנייה ביחיד (אתה/את, בחר/בחרי, גילית, "לך/שלך") וצורות עם לוכסן מגדרי (בחר/י, מוכן/ה). **אל תדגל**: מילת היחס "את" ("את הספר"), דמות שמדברת אל דמות אחרת (לא אל התלמיד) ודמויות בגוף שלישי. התיקון — לשון רבים, או שם פעולה/שם עצם כשהתלמיד "מדבר" על עצמו ("ויתור על האתגר").
${briefBlock}
אל תדגל סגנון, ניסוח ספרותי תקין, העדפה אישית או מילים נדירות-אך-תקינות — רק שגיאות מהסוגים למעלה, חד-משמעיות ובטוחות. **הפטור הסגנוני אינו חל על תחביר שבור**: "סגנון תקופתי" בדיאלוג אינו מצדיק משפט לא-דקדוקי או לא-מובן (ראו סוג 6).
**סף ביטחון גבוה (קריטי)**: אם יש לך ספק כלשהו אם משהו הוא באמת שגיאה — **אל תדגל**. עדיף להחמיץ טעות מלדגל טעות-שווא, כי כל דיגול גורר שכתוב אוטומטי שעלול לשבש טקסט תקין. דגל רק כשאתה בטוח לחלוטין שזו שגיאה אמיתית.
החזר JSON תקין בלבד, ללא טקסט נוסף, במבנה:
{ "hasErrors": boolean, "errors": [{ "sceneId": "מזהה הסצנה", "problem": "תיאור השגיאה בעברית", "correction": "התיקון הנכון בעברית" }] }
אם אין שגיאות עובדתיות החזר { "hasErrors": false, "errors": [] }.`
  const uc = `${instruction}\n\nהתוכן לבדיקה:\n${content}`
  const gemini = engineFor('factcheck') === 'gemini'
  /* retry על JSON שבור/קטוע — Gemini 2.5 חתך לפעמים את ה-JSON (thinking נצרך מהתקציב).
     model-agnostic: עד 2 ניסיונות, תקציב נדיב. haiku יציב → ניסיון יחיד. */
  const attempts = gemini ? 2 : 1
  let lastErr: unknown
  for (let i = 0; i < attempts; i++) {
    try {
      const text = gemini ? await callGeminiFactCheck(uc, 20000, true) : await callHaiku([{ role: 'user', content: uc }], 2000)
      const json = extractJson(text) as { hasErrors?: boolean; errors?: FactError[] }
      const errors = Array.isArray(json.errors) ? json.errors.filter((e) => e && e.problem) : []
      return { ok: true, errors: json.hasErrors ? errors : [] }
    } catch (err) {
      lastErr = err
      if (i + 1 < attempts) info(`[fact-check] JSON לא תקין (ניסיון ${i + 1}) → retry`)
    }
  }
  logError('[fact-check] נכשל טכנית:', lastErr instanceof Error ? lastErr.message : lastErr)
  return { ok: false, errors: [] }
}

/* תיקון ממוקד על haiku — מתקן רק את שדות הטקסט של הסצנות שבהן זוהו שגיאות (כותרת/נרטיב/שאלה/הסברים),
   בלי לגעת ב-id, בחידות (choices/answer/isCorrect), במפתחות או במבנה.
   **שומר-סף דטרמיניסטי**: אחרי כל תיקון, אם הוא הפך חידת נכון/לא-נכון לבלתי-עקבית (התשובה
   המסומנת כבר לא תואמת את ההסבר — בדיוק הבאג שהתיקון האוטומטי יצר בעבר), הסצנה **משוחזרת**
   ומדווחת ב-reverted במקום לפרסם תשובה הפוכה. מחזיר את המזהים שתוקנו ואת אלה ששוחזרו. */
export async function scopedFactFix(gameData: GameData, errors: FactError[]): Promise<{ corrected: string[]; reverted: string[] }> {
  const ids = [...new Set(errors.map((e) => e.sceneId).filter((x): x is string => !!x))]
  const scenes = gameData.scenes.filter((s) => ids.includes(s.id))
  /* סיומים — מזהים פסאודו; מתוקנים באותה קריאת AI (title/narrative/drHoloDialog) */
  const gdE = gameData as unknown as { endingGood?: { title?: string; narrative?: string; drHoloDialog?: string }; endingBad?: { title?: string; narrative?: string; drHoloDialog?: string } }
  const endingIds = (['__endingGood__', '__endingBad__'] as const).filter((eid) => ids.includes(eid) && (eid === '__endingGood__' ? gdE.endingGood : gdE.endingBad))
  if (scenes.length === 0 && endingIds.length === 0) return { corrected: [], reverted: [] }

  const blocks = scenes.map((s) => {
    const errs = errors.filter((e) => e.sceneId === s.id)
    const fields: string[] = [`title: ${s.title}`]
    if (s.narrative) fields.push(`narrative: ${s.narrative}`)
    if (s.drHoloDialog) fields.push(`drHoloDialog: ${s.drHoloDialog}`)
    if (s.puzzle?.question) fields.push(`question: ${s.puzzle.question}`)
    if (s.puzzle?.type !== 'trueFalse' && s.puzzle?.choices?.length) {
      fields.push(`choices: ${JSON.stringify(s.puzzle.choices.map((c) => ({ id: c.id, text: c.text, isCorrect: c.isCorrect })))}`)
    }
    if (s.puzzle?.explanationCorrect) fields.push(`explanationCorrect: ${s.puzzle.explanationCorrect}`)
    if (s.puzzle?.explanationIncorrect) fields.push(`explanationIncorrect: ${s.puzzle.explanationIncorrect}`)
    if (s.puzzle?.pairs?.length) fields.push(`pairs: ${JSON.stringify(s.puzzle.pairs)}`)
    return `סצנה "${s.id}":\n${fields.join('\n')}\nשגיאות לתיקון:\n${errs.map((e) => `- ${e.problem}${e.correction ? ` → ${e.correction}` : ''}`).join('\n')}`
  }).join('\n\n')

  const endingBlocks = endingIds.map((eid) => {
    const e = eid === '__endingGood__' ? gdE.endingGood! : gdE.endingBad!
    const errs = errors.filter((x) => x.sceneId === eid)
    const fields: string[] = [`title: ${e.title ?? ''}`]
    if (e.narrative) fields.push(`narrative: ${e.narrative}`)
    if (e.drHoloDialog) fields.push(`drHoloDialog: ${e.drHoloDialog}`)
    if (eid === '__endingGood__' && 'takeaway' in e && (e as { takeaway?: string }).takeaway) {
      fields.push(`takeaway: ${(e as { takeaway?: string }).takeaway}`)
    }
    return `סצנה "${eid}":\n${fields.join('\n')}\nשגיאות לתיקון:\n${errs.map((x) => `- ${x.problem}${x.correction ? ` → ${x.correction}` : ''}`).join('\n')}`
  }).join('\n\n')
  const allBlocks = [blocks, endingBlocks].filter(Boolean).join('\n\n')


  const instruction = `תקן אך ורק את השגיאות העובדתיות והלשוניות שסומנו (בלבול מילים דומות-צליל / אי-התאמת מין-מספר-זמן / סמיכות מאולצת / משפט שבור-חסר-נושא / בחירת-מילה שגויה / צירוף מתורגם-מילולית / **דליפת אותיות מכתב זר (ערבית/קירילית/יוונית) בתוך מילה עברית** — החלף את המילה לכתיב עברי מלא ותקין בלבד / **מילה במשלב ספרותי** — בזו החלף אך ורק את המילה שסומנה בחלופה היומיומית שצוינה, בהטיה הדקדוקית המתאימה למשפט) בשדות הטקסט של הסצנות הבאות. **המטרה: הטקסט המתוקן חייב להביע בדיוק את מה שהטקסט המקורי ניסה להביע — רק בעברית תקינה ונכונה עובדתית** — שנה אך ורק את מקור הטעות עצמה, אל תשנה את המשמעות, העלילה, האורך או הסגנון. **שמר על הניקוד אם קיים** (הוא תקין). אל תיגע במזהים, ב-isCorrect או במספר האפשרויות.
החזר JSON תקין בלבד במבנה: { "<sceneId>": { "title"?, "narrative"?, "drHoloDialog"?, "takeaway"?, "question"?, "choices"?: [{"id":"...","text":"..."}], "explanationCorrect"?, "explanationIncorrect"?, "pairs"?: [{"a":"...","b":"..."}] } } — כלול אך ורק שדות שבאמת השתנו (ב-choices שמור בדיוק על אותם מזהים ואותו סדר, וב-pairs שמור על אותו מספר זוגות וסדר).

${allBlocks}`

  const text = engineFor('factcheck') === 'gemini' ? await callGeminiFactCheck(instruction, 16000, true) : await callHaiku([{ role: 'user', content: instruction }], 4000)
  const fixes = extractJson(text) as Record<string, Record<string, unknown>>
  const corrected: string[] = []
  const reverted: string[] = []
  for (const s of scenes) {
    const fix = fixes?.[s.id]
    if (!fix || typeof fix !== 'object') continue
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
    /* snapshot לפני — לשחזור אם התיקון יצר סתירה תשובה/הסבר */
    const snap = { title: s.title, narrative: s.narrative, drHoloDialog: s.drHoloDialog,
      question: s.puzzle?.question, ec: s.puzzle?.explanationCorrect, ei: s.puzzle?.explanationIncorrect,
      choices: s.puzzle?.choices?.map((c) => ({ ...c })) }
    let changed = false
    const t = str(fix.title); if (t && t !== s.title) { s.title = t; changed = true }
    const n = str(fix.narrative); if (n && s.narrative !== undefined && n !== s.narrative) { s.narrative = n; changed = true }
    const d = str(fix.drHoloDialog); if (d && s.drHoloDialog !== undefined && d !== s.drHoloDialog) { s.drHoloDialog = d; changed = true }
    if (s.puzzle) {
      const q = str(fix.question); if (q && q !== s.puzzle.question) { s.puzzle.question = q; changed = true }
      const ec = str(fix.explanationCorrect); if (ec && ec !== s.puzzle.explanationCorrect) { s.puzzle.explanationCorrect = ec; changed = true }
      const ei = str(fix.explanationIncorrect); if (ei && ei !== s.puzzle.explanationIncorrect) { s.puzzle.explanationIncorrect = ei; changed = true }
      if (s.puzzle.type !== 'trueFalse' && Array.isArray(fix.choices) && s.puzzle.choices && fix.choices.length === s.puzzle.choices.length) {
        const byId = new Map<string, string>()
        let valid = true
        for (const ch of fix.choices as unknown[]) {
          if (!ch || typeof ch !== 'object' || typeof (ch as { id?: unknown }).id !== 'string' || typeof (ch as { text?: unknown }).text !== 'string' || !(ch as { text: string }).text.trim()) {
            valid = false; break
          }
          byId.set((ch as { id: string }).id, (ch as { text: string }).text.trim())
        }
        if (valid && s.puzzle.choices.every((c) => byId.has(c.id))) {
          for (const c of s.puzzle.choices) {
            const next = byId.get(c.id)!
            if (next !== c.text) { c.text = next; changed = true }
          }
        }
      }
      if (Array.isArray(fix.pairs) && s.puzzle.pairs && fix.pairs.length === s.puzzle.pairs.length) {
        const cleanPairs = fix.pairs.every(
          (pr: unknown): pr is { a: string; b: string } =>
            !!pr && typeof pr === 'object' && typeof (pr as { a?: unknown }).a === 'string' && typeof (pr as { b?: unknown }).b === 'string' && !!(pr as { a: string }).a.trim() && !!(pr as { b: string }).b.trim(),
        )
        if (cleanPairs) {
          const nextPairs = (fix.pairs as { a: string; b: string }[]).map((pr) => ({ a: pr.a.trim(), b: pr.b.trim() }))
          if (JSON.stringify(nextPairs) !== JSON.stringify(s.puzzle.pairs)) {
            s.puzzle.pairs = nextPairs
            changed = true
          }
        }
      }
    }
    if (!changed) continue
    /* שומר-סף דטרמיניסטי: אם התיקון הפך את החידה לבלתי-עקבית (נכון/לא-נכון הפוך) — שחזר */
    const nowInconsistent = checkAnswerConsistency({ scenes: [s], entrySceneId: s.id } as GameData).blocking.length > 0
    if (nowInconsistent) {
      s.title = snap.title
      if (s.narrative !== undefined) s.narrative = snap.narrative as typeof s.narrative
      if (s.drHoloDialog !== undefined) s.drHoloDialog = snap.drHoloDialog as typeof s.drHoloDialog
      if (s.puzzle) {
        if (snap.question !== undefined) s.puzzle.question = snap.question
        if (snap.ec !== undefined) s.puzzle.explanationCorrect = snap.ec
        if (snap.ei !== undefined) s.puzzle.explanationIncorrect = snap.ei
        if (snap.choices) s.puzzle.choices = snap.choices
      }
      reverted.push(s.id)
    } else {
      corrected.push(s.id)
    }
  }
  /* החלת תיקוני הסיומים (אין בהם חידות — אין צורך בבדיקת עקביות תשובה/הסבר) */
  for (const eid of endingIds) {
    const fix = fixes?.[eid]
    if (!fix || typeof fix !== 'object') continue
    const e = (eid === '__endingGood__' ? gdE.endingGood! : gdE.endingBad!) as { title?: string; narrative?: string; drHoloDialog?: string; takeaway?: string }
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
    let changed = false
    const t = str(fix.title); if (t && t !== e.title) { e.title = t; changed = true }
    const n = str(fix.narrative); if (n && e.narrative !== undefined && n !== e.narrative) { e.narrative = n; changed = true }
    const d = str(fix.drHoloDialog); if (d && e.drHoloDialog !== undefined && d !== e.drHoloDialog) { e.drHoloDialog = d; changed = true }
    const tw = str(fix.takeaway); if (eid === '__endingGood__' && tw && e.takeaway !== undefined && tw !== e.takeaway) { e.takeaway = tw; changed = true }
    if (changed) corrected.push(eid)
  }

  return { corrected, reverted }
}

/* תיקון ממוקד לדליפות כתב זר (ערבית/קירילית/יוונית/אסייתית בתוך מילים עבריות, למשל "הפورتל" → "הפורטל", "האורбаני" → "האורבני").
   שולח למודל אך ורק את המילים המשובשות + משפט ההקשר, מוודא דטרמיניסטית שכל תיקון מכיל עברית בלבד,
   ומחיל את ההחלפה על *כל* שדות הטקסט בשיעור (כולל תשובות, זוגות, פריטים וסיומים). */
export async function fixForeignScriptGlitches(gameData: GameData): Promise<string[]> {
  const found = findForeignScriptWords(gameData)
  if (found.length === 0) return []
  const lines = found.map((f) => `- "${f.word}" (הקשר: "${f.context}")`).join('\n')
  const prompt = `במילים העבריות הבאות דלפו אותיות מכתב זר (ערבית/קירילית/יוונית/אסייתית) עקב תקלת טוקניזציה.
לדוגמה: "הפورتל" → "הפורטל", "האורбаני" → "האורבני", "תיيְאוֹס" → "תֵּיאוֹס".
החזר JSON תקין בלבד: אובייקט שממפה כל מילה משובשת (מפתח זהה תו-לתו) לכתיב העברי התקין שלה בלבד (אותיות עבריות בלבד, ללא שום תו זר; שמור על הניקוד אם היה).

המילים לתיקון:
${lines}`
  try {
    const text = engineFor('factcheck') === 'gemini'
      ? await callGeminiText(prompt, 4000, true)
      : await callHaiku([{ role: 'user', content: prompt }], 1000)
    const map = extractJson(text) as Record<string, unknown>
    if (!map || typeof map !== 'object') return []
    const changed = applyForeignWordReplacements(gameData, map)
    if (changed.length > 0) {
      info(`[fact-check] תוקנו דליפות כתב זר (${found.map((f) => f.word).join(', ')}) ב-${changed.length} סצנות`)
    }
    return changed
  } catch (err) {
    logError('[fact-check] תיקון כתב זר נכשל:', err instanceof Error ? err.message : err)
    return []
  }
}

/* איסוף אחיד של כל הלינטים הדטרמיניסטיים — משותף לרקע (factCheckInBackground) ול"בצע שיפורים" (POST /:id/refine) */
export function collectDeterministicLint(gameData: GameData, level: number): FactError[] {
  const out: FactError[] = []
  const clitics = lintDetachedClitics(gameData)
  if (clitics.length) {
    info(`[fact-check] lint: ${clitics.length} סיומות תלושות`)
    out.push(...clitics)
  }
  const regLint = lintHighRegister(gameData, level)
  if (regLint.length) {
    info(`[fact-check] lint: ${regLint.length} מילים במשלב ספרותי (רמה ${level})`)
    out.push(...regLint)
  }
  const extraLint = [...lintKnownErrors(gameData), ...lintRepetition(gameData)]
  if (extraLint.length) {
    info(`[fact-check] lint: ${extraLint.length} שגיאות-ידועות/חזרתיות`)
    out.push(...extraLint)
  }
  return out
}

/* צינור התיקון המלא — משותף לריצת הרקע ולכפתור "בצע שיפורים":
   1. תיקון ממוקד של דליפות כתב זר בכל שדות השיעור (כולל תשובות/זוגות/סיומים)
   2. בדיקת עובדות ותקניות AI + מיזוג כל הלינטים הדטרמיניסטיים
   3. תיקון ממוקד (scopedFactFix) + סריקת כתב זר נוספת אחרי התיקון
   4. בדיקה חוזרת (AI + לינטים דטרמיניסטיים קשיחים) כך שתקלה שנותרה לעולם לא נעלמת מההערות */
export async function refineGameData(
  gameData: GameData,
  opts: { level?: number; factBrief?: string } = {},
): Promise<{ detected: number; correctedSceneIds: string[]; revertedSceneIds: string[]; warnings: string[]; ok: boolean }> {
  const level = opts.level ?? (gameData as unknown as { readingScale?: number }).readingScale ?? 10
  const correctedSet = new Set<string>()
  const revertedSet = new Set<string>()
  const warnings: string[] = []

  /* 1. תיקון ממוקד של אותיות זרות לפני הכול — כדי לפתור דליפות בכל שדה (גם choices/pairs/title) */
  for (const id of await fixForeignScriptGlitches(gameData)) correctedSet.add(id)

  /* 2. בדיקת AI + לינטים דטרמיניסטיים */
  const fc = await runFactCheck(gameData, undefined, opts.factBrief)
  const detLint = collectDeterministicLint(gameData, level)
  if (detLint.length > 0) {
    /* dedup מול דיגולי-AI על אותה בעיה באותה סצנה */
    const merged = [...detLint]
    for (const e of fc.errors) {
      if (detLint.some((l) => l.sceneId === e.sceneId && (l.problem.slice(0, 20) === e.problem.slice(0, 20) || (l.problem.includes('כם') && e.problem.includes('כם'))))) continue
      merged.push(e)
    }
    fc.errors = merged
    fc.ok = true
  }

  const detected = fc.errors.length + correctedSet.size
  if (fc.ok && fc.errors.length > 0) {
    try {
      const fix = await scopedFactFix(gameData, fc.errors)
      for (const id of fix.corrected) correctedSet.add(id)
      for (const id of fix.reverted) revertedSet.add(id)

      /* רשת ביטחון: אם scopedFactFix עצמו פלט תו מכתב זר — תקן אותו מיד */
      for (const id of await fixForeignScriptGlitches(gameData)) correctedSet.add(id)

      /* בדיקה חוזרת על הסצנות שתוקנו */
      if (fix.corrected.length > 0) {
        const recheck = await runFactCheck(gameData, fix.corrected, opts.factBrief)
        if (recheck.ok && recheck.errors.length > 0) warnings.push(...recheck.errors.map(factWarning))
      }
      /* שגיאות בסצנות שלא תוקנו אוטומטית (או ששוחזרו) → אזהרה למורה */
      const unfixed = fc.errors.filter((e) => !e.sceneId || !fix.corrected.includes(e.sceneId))
      if (unfixed.length > 0) warnings.push(...unfixed.map(factWarning))
      if (fix.reverted.length > 0) info(`[fact-check] ${fix.reverted.length} תיקונים שוחזרו (היו יוצרים סתירת תשובה/הסבר): ${fix.reverted.join(',')}`)
    } catch (err) {
      logError('[fact-check] תיקון נכשל:', err instanceof Error ? err.message : err)
      warnings.push(...fc.errors.map(factWarning))
    }
  }

  /* 4. אימות דטרמיניסטי סופי: אם עדיין נשארה דליפת כתב זר או שגיאה-ידועה, היא תופיע בהערות (לעולם לא נעלמת בשקט) */
  const remainingHard = [...lintKnownErrors(gameData), ...lintDetachedClitics(gameData)]
  for (const r of remainingHard) {
    const w = factWarning(r)
    if (!warnings.some((x) => x.includes(r.problem.slice(0, 28)))) warnings.push(w)
  }

  return {
    detected,
    correctedSceneIds: [...correctedSet],
    revertedSceneIds: [...revertedSet],
    warnings,
    ok: fc.ok || correctedSet.size > 0,
  }
}

/* ניסוח אזהרה למורה */
export function factWarning(e: FactError): string {
  return `ד"ר הולו ממליץ לבדוק: ${e.problem}${e.correction ? ` (תיקון מוצע: ${e.correction})` : ''}`
}

/* מטא בדיקת העובדות (FactCheckMeta) מוגדר ב-questSchemas.ts (מודול pure, נבדק ביחידה)
   יחד עם healStaleFactCheck — ה-watchdog לריצה שנקטעה. מיוצא מכאן לתאימות. */
export type { FactCheckMeta } from './questSchemas.js'

type TextRecord = {
  title?: string
  narrative?: string
  drHoloDialog?: string
  takeaway?: string
  puzzle?: {
    question?: string
    explanationCorrect?: string
    explanationIncorrect?: string
    choices?: { id: string; text: string; isCorrect?: boolean }[]
    pairs?: { a: string; b: string }[]
  }
}

/* מיזוג בטוח של תיקוני הרקע אל game_data טרי מה-DB:
   מעדכן רק שדות טקסט ש-factCheck שינה בפועל ושלא נערכו במקביל על-ידי המורה,
   ותמיד משמר imageUrl, audioUrl, cover וכל שינוי מקביל אחר שנשמר בזמן ריצת הרקע. */
export function mergeFactCheckResult(fresh: GameData, before: GameData, after: GameData): GameData {
  const out = structuredClone(fresh)
  const beforeMap = new Map(before.scenes.map((s) => [s.id, s as unknown as TextRecord]))
  const afterMap = new Map(after.scenes.map((s) => [s.id, s as unknown as TextRecord]))

  const pick = <T,>(cur: T, orig: T, next: T): T =>
    next !== orig && cur === orig ? next : cur

  for (const sc of out.scenes) {
    const f = sc as unknown as TextRecord
    const b = beforeMap.get(sc.id)
    const a = afterMap.get(sc.id)
    if (!b || !a) continue
    if (a.title !== undefined) f.title = pick(f.title, b.title, a.title)
    if (a.narrative !== undefined) f.narrative = pick(f.narrative, b.narrative, a.narrative)
    if (a.drHoloDialog !== undefined) f.drHoloDialog = pick(f.drHoloDialog, b.drHoloDialog, a.drHoloDialog)
    if (f.puzzle && b.puzzle && a.puzzle) {
      if (a.puzzle.question !== undefined) f.puzzle.question = pick(f.puzzle.question, b.puzzle.question, a.puzzle.question)
      if (a.puzzle.explanationCorrect !== undefined) f.puzzle.explanationCorrect = pick(f.puzzle.explanationCorrect, b.puzzle.explanationCorrect, a.puzzle.explanationCorrect)
      if (a.puzzle.explanationIncorrect !== undefined) f.puzzle.explanationIncorrect = pick(f.puzzle.explanationIncorrect, b.puzzle.explanationIncorrect, a.puzzle.explanationIncorrect)
      if (f.puzzle.choices && b.puzzle.choices && a.puzzle.choices) {
        const bById = new Map(b.puzzle.choices.map((c) => [c.id, c.text]))
        const aById = new Map(a.puzzle.choices.map((c) => [c.id, c.text]))
        for (const ch of f.puzzle.choices) {
          const origTxt = bById.get(ch.id)
          const nextTxt = aById.get(ch.id)
          if (origTxt !== undefined && nextTxt !== undefined) ch.text = pick(ch.text, origTxt, nextTxt)
        }
      }
      if (f.puzzle.pairs && b.puzzle.pairs && a.puzzle.pairs && JSON.stringify(f.puzzle.pairs) === JSON.stringify(b.puzzle.pairs) && JSON.stringify(a.puzzle.pairs) !== JSON.stringify(b.puzzle.pairs)) {
        f.puzzle.pairs = structuredClone(a.puzzle.pairs)
      }
    }
  }

  const outE = out as unknown as { endingGood?: TextRecord; endingBad?: TextRecord; factCheck?: FactCheckMeta }
  const befE = before as unknown as { endingGood?: TextRecord; endingBad?: TextRecord }
  const aftE = after as unknown as { endingGood?: TextRecord; endingBad?: TextRecord; factCheck?: FactCheckMeta }
  for (const key of ['endingGood', 'endingBad'] as const) {
    const f = outE[key], b = befE[key], a = aftE[key]
    if (!f || !b || !a) continue
    if (a.title !== undefined) f.title = pick(f.title, b.title, a.title)
    if (a.narrative !== undefined) f.narrative = pick(f.narrative, b.narrative, a.narrative)
    if (a.drHoloDialog !== undefined) f.drHoloDialog = pick(f.drHoloDialog, b.drHoloDialog, a.drHoloDialog)
    if (key === 'endingGood' && a.takeaway !== undefined) f.takeaway = pick(f.takeaway, b.takeaway, a.takeaway)
  }
  outE.factCheck = aftE.factCheck
  return out
}

/* בדיקת העובדות המלאה (זיהוי → תיקון ממוקד → בדיקה חוזרת) — רצה ברקע ומעדכנת את ה-DB.
   best-effort: כל כשל נבלע, ה-status תמיד מסומן 'done' בסוף כדי שהקליינט יפסיק לחכות.
   שומרת במיזוג על game_data טרי מה-DB כדי לעולם לא לדרוס תמונות, קריינות או עריכות מורה. */
export async function factCheckInBackground(questId: string, gameData: GameData, baseWarnings: string[], level: number, form: FormOfAddress, factBrief?: string): Promise<void> {
  const t = Date.now()
  const beforeSnapshot = structuredClone(gameData)
  const meta = gameData as unknown as { factCheck?: FactCheckMeta }
  let warnings = [...baseWarnings]
  let correctedSceneIds: string[] = []
  let detected = 0
  /* ולידציית ניסוח — מפשט מקטעים שיצאו מורכבים מדי לרמה (לא פוגע ב-time-to-teacher; רקעי) */
  try {
    await enforceNarrativePhrasing(gameData, level, form)
  } catch (err) {
    logError('[phrasing:enforce] רקע נכשל:', err instanceof Error ? err.message : err)
  }
  /* ניקוד Dicta לרמות נמוכות (≤6) — הועבר לכאן מהנתיב החוסם: (1) חוסך את זמן ה-Dicta
     מ-time-to-teacher; (2) רץ אחרי שכתובי הניסוח, כך שהם לא מוחקים את הניקוד.
     ה-scopedFactFix בהמשך מונחה לשמר ניקוד. best-effort. */
  if (level <= 6) {
    try {
      const t0 = Date.now()
      const n = await applyNiqqudToGameData(gameData)
      info(`[niqqud] רקע: ${n} מקטעים · ${((Date.now() - t0) / 1000).toFixed(1)} שניות`)
    } catch (err) {
      logError('[niqqud] רקע נכשל:', err instanceof Error ? err.message : err)
    }
  }
  try {
    const res = await refineGameData(gameData, { level, factBrief })
    detected = res.detected
    correctedSceneIds = res.correctedSceneIds
    warnings = [...warnings, ...res.warnings]
    meta.factCheck = { status: 'done', warnings, correctedSceneIds, ...(res.ok ? {} : { error: true }) }
    info(`[fact-check] רקע: ${((Date.now() - t) / 1000).toFixed(1)} שניות (${detected} זוהו · ${correctedSceneIds.length} תוקנו · ${warnings.length} אזהרות${res.ok ? '' : ' · כשל טכני'})`)
  } catch (err) {
    logError('[fact-check] רקע נכשל טכנית:', err instanceof Error ? err.message : err)
    meta.factCheck = { status: 'done', warnings, correctedSceneIds, error: true }
  }
  /* טעינת game_data טרי ומיזוג ממוקד — מונע דריסת תמונות, קריינות או עריכות מורה */
  const { data: freshRow, error: freshErr } = await supabaseAdmin
    .from('quests')
    .select('game_data')
    .eq('id', questId)
    .single()
  if (freshErr || !freshRow?.game_data) {
    logError('[fact-check] אין גרסה עדכנית למיזוג. השמירה בוטלה.', freshErr?.message)
    return
  }
  const payload = mergeFactCheckResult(freshRow.game_data as GameData, beforeSnapshot, gameData)
  const { error } = await supabaseAdmin.from('quests').update({ game_data: payload }).eq('id', questId)
  if (error) logError('[fact-check] שמירת תיקוני הרקע נכשלה:', error.message)
}
