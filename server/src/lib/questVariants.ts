import { wordSearchTargets, normalizedWord } from '../../../src/shared/lib/wordTargets.js'
import { distinct } from './generationChecks.js'
import { callClaude, callHaiku } from './claudeCalls.js'
import { callGeminiText, callGeminiJSONCached } from './gemini.js'
import { engineFor } from './modelRouter.js'
import { extractJson, puzzleObjectSchema, shuffleAnswerPositions, type GameData, type PuzzleObj } from './questSchemas.js'
import { nakdan } from './dicta.js'
import { clampLevel, scaleHangman, scaleFinalQuiz, narrativeStyleSpec, maxSentenceWords } from '../../../src/shared/lib/difficultyScaling.js'
import { levelToGradeLabel } from '../../../src/shared/lib/difficultyCalibration.js'
import { hardWordsRule, realStudent } from '../../../src/shared/lib/realLevel.js'
import { STUDENT_ADDRESS_RULE, puzzleDataSpec, difficultyHeader, type FormOfAddress } from '../prompts/questPrompt.js'
import { debug, error as logError } from './log.js'

/* ── וריאציה אישית ממוגדרת: שכתוב כל הטקסט הפונה לתלמיד לצורת פנייה נבחרת ──
   אוסף את כל שדות הטקסט הפונים לתלמיד (key→text), שולח ל-haiku עם כלל הפנייה,
   ומחזיר אותם משוכתבים בלבד דקדוקית (אותה משמעות/אורך/עובדות). */
type LooseScene = {
  id: string
  narrative?: string
  drHoloDialog?: string
  puzzle?: {
    type?: string
    difficulty?: number
    maxWrong?: number
    question?: string
    explanationCorrect?: string
    explanationIncorrect?: string
    sentence?: string
    choices?: { id: string; text: string }[]
    questions?: { question?: string; explanationCorrect?: string; explanationIncorrect?: string }[]
    moralChoices?: { text: string; consequence: string }[]
  }
  choices?: { id: string; text: string }[]
}
type LooseEnding = { narrative?: string; drHoloDialog?: string; takeaway?: string }

/* איסוף שדות הטקסט הפונים לתלמיד לכדי מפת key→text */
function collectAddressText(gd: GameData): Record<string, string> {
  const out: Record<string, string> = {}
  const put = (k: string, v?: string) => { if (typeof v === 'string' && v.trim()) out[k] = v }
  for (const sc of gd.scenes as unknown as LooseScene[]) {
    put(`s:${sc.id}:narrative`, sc.narrative)
    put(`s:${sc.id}:dlg`, sc.drHoloDialog)
    const p = sc.puzzle
    if (p) {
      put(`s:${sc.id}:q`, p.question)
      put(`s:${sc.id}:ec`, p.explanationCorrect)
      put(`s:${sc.id}:ei`, p.explanationIncorrect)
      put(`s:${sc.id}:sentence`, p.sentence)
      ;(p.questions ?? []).forEach((q, i) => {
        put(`s:${sc.id}:fq${i}:q`, q.question)
        put(`s:${sc.id}:fq${i}:ec`, q.explanationCorrect)
        put(`s:${sc.id}:fq${i}:ei`, q.explanationIncorrect)
      })
    }
    ;(sc.choices ?? []).forEach((c) => put(`s:${sc.id}:ch:${c.id}`, c.text))
  }
  const eg = (gd as unknown as { endingGood?: LooseEnding }).endingGood
  const eb = (gd as unknown as { endingBad?: LooseEnding }).endingBad
  put('end:good:narrative', eg?.narrative); put('end:good:dlg', eg?.drHoloDialog); put('end:good:takeaway', eg?.takeaway)
  put('end:bad:narrative', eb?.narrative); put('end:bad:dlg', eb?.drHoloDialog)
  return out
}

/* החלת הטקסט המשוכתב בחזרה על עותק של game_data */
function applyAddressText(gd: GameData, rew: Record<string, string>): void {
  const str = (k: string) => (typeof rew[k] === 'string' && rew[k].trim() ? rew[k].trim() : null)
  for (const sc of gd.scenes as unknown as LooseScene[]) {
    const n = str(`s:${sc.id}:narrative`); if (n) sc.narrative = n
    const d = str(`s:${sc.id}:dlg`); if (d) sc.drHoloDialog = d
    const p = sc.puzzle
    if (p) {
      const q = str(`s:${sc.id}:q`); if (q) p.question = q
      const ec = str(`s:${sc.id}:ec`); if (ec) p.explanationCorrect = ec
      const ei = str(`s:${sc.id}:ei`); if (ei) p.explanationIncorrect = ei
      const se = str(`s:${sc.id}:sentence`); if (se) p.sentence = se
      ;(p.questions ?? []).forEach((qq, i) => {
        const fq = str(`s:${sc.id}:fq${i}:q`); if (fq) qq.question = fq
        const fec = str(`s:${sc.id}:fq${i}:ec`); if (fec) qq.explanationCorrect = fec
        const fei = str(`s:${sc.id}:fq${i}:ei`); if (fei) qq.explanationIncorrect = fei
      })
    }
    ;(sc.choices ?? []).forEach((c) => { const t = str(`s:${sc.id}:ch:${c.id}`); if (t) c.text = t })
  }
  const eg = (gd as unknown as { endingGood?: LooseEnding }).endingGood
  const eb = (gd as unknown as { endingBad?: LooseEnding }).endingBad
  if (eg) { const n = str('end:good:narrative'); if (n) eg.narrative = n; const d = str('end:good:dlg'); if (d) eg.drHoloDialog = d; const tw = str('end:good:takeaway'); if (tw) eg.takeaway = tw }
  if (eb) { const n = str('end:bad:narrative'); if (n) eb.narrative = n; const d = str('end:bad:dlg'); if (d) eb.drHoloDialog = d }
}

/* לשון רבים אחידה: אין עוד שכתוב ממוגדר/יחיד. הפונקציה נשארת (נתיב /personalize) ומחזירה עותק של הבסיס,
   שכבר פונה בלשון רבים. המרת תוכן ישן ללשון רבים נעשית בסקריפט ייעודי (scripts/pluralizeLibrary.ts). */
export async function rephraseForAddress(base: GameData, _form: FormOfAddress = 'plural'): Promise<GameData> { // eslint-disable-line @typescript-eslint/no-unused-vars
  return JSON.parse(JSON.stringify(base)) as GameData
}

/* ── וריאציה מותאמת-תלמיד ── */

/* איסוף שדות הטקסט לשכתוב מותאם.
   opts.puzzles=false → דלג על טקסט האתגרים (כשהם נוצרים מחדש ב-Sonnet ולא צריך פרפרזה כפולה). */
function collectVariantText(gd: GameData, opts: { puzzles?: boolean } = {}): Record<string, string> {
  const includePuzzles = opts.puzzles !== false
  const out: Record<string, string> = {}
  const put = (k: string, v?: string) => { if (typeof v === 'string' && v.trim()) out[k] = v }
  for (const sc of gd.scenes as unknown as LooseScene[]) {
    put(`s:${sc.id}:narrative`, sc.narrative)
    put(`s:${sc.id}:dlg`, sc.drHoloDialog)
    const p = sc.puzzle
    if (p && includePuzzles) {
      put(`s:${sc.id}:q`, p.question)
      put(`s:${sc.id}:ec`, p.explanationCorrect)
      put(`s:${sc.id}:ei`, p.explanationIncorrect)
      put(`s:${sc.id}:sentence`, p.sentence)
      ;(p.questions ?? []).forEach((q, i) => {
        put(`s:${sc.id}:fq${i}:q`, q.question)
        put(`s:${sc.id}:fq${i}:ec`, q.explanationCorrect)
        put(`s:${sc.id}:fq${i}:ei`, q.explanationIncorrect)
      })
      ;(p.moralChoices ?? []).forEach((c, i) => {
        put(`s:${sc.id}:mc${i}:text`, c.text)
        put(`s:${sc.id}:mc${i}:con`, c.consequence)
      })
    }
    ;(sc.choices ?? []).forEach((c) => put(`s:${sc.id}:ch:${c.id}`, c.text))
  }
  const eg = (gd as unknown as { endingGood?: LooseEnding }).endingGood
  const eb = (gd as unknown as { endingBad?: LooseEnding }).endingBad
  put('end:good:narrative', eg?.narrative); put('end:good:dlg', eg?.drHoloDialog); put('end:good:takeaway', eg?.takeaway)
  put('end:bad:narrative', eb?.narrative); put('end:bad:dlg', eb?.drHoloDialog)
  return out
}

function applyVariantText(gd: GameData, rew: Record<string, string>): void {
  const str = (k: string) => (typeof rew[k] === 'string' && rew[k].trim() ? rew[k].trim() : null)
  for (const sc of gd.scenes as unknown as LooseScene[]) {
    const n = str(`s:${sc.id}:narrative`); if (n) sc.narrative = n
    const d = str(`s:${sc.id}:dlg`); if (d) sc.drHoloDialog = d
    const p = sc.puzzle
    if (p) {
      const q = str(`s:${sc.id}:q`); if (q) p.question = q
      const ec = str(`s:${sc.id}:ec`); if (ec) p.explanationCorrect = ec
      const ei = str(`s:${sc.id}:ei`); if (ei) p.explanationIncorrect = ei
      const se = str(`s:${sc.id}:sentence`); if (se) p.sentence = se
      ;(p.questions ?? []).forEach((qq, i) => {
        const fq = str(`s:${sc.id}:fq${i}:q`); if (fq) qq.question = fq
        const fec = str(`s:${sc.id}:fq${i}:ec`); if (fec) qq.explanationCorrect = fec
        const fei = str(`s:${sc.id}:fq${i}:ei`); if (fei) qq.explanationIncorrect = fei
      })
      ;(p.moralChoices ?? []).forEach((c, i) => {
        const t = str(`s:${sc.id}:mc${i}:text`); if (t) c.text = t
        const co = str(`s:${sc.id}:mc${i}:con`); if (co) c.consequence = co
      })
    }
    ;(sc.choices ?? []).forEach((c) => { const t = str(`s:${sc.id}:ch:${c.id}`); if (t) c.text = t })
  }
  const eg = (gd as unknown as { endingGood?: LooseEnding }).endingGood
  const eb = (gd as unknown as { endingBad?: LooseEnding }).endingBad
  if (eg) { const n = str('end:good:narrative'); if (n) eg.narrative = n; const d = str('end:good:dlg'); if (d) eg.drHoloDialog = d; const tw = str('end:good:takeaway'); if (tw) eg.takeaway = tw }
  if (eb) { const n = str('end:bad:narrative'); if (n) eb.narrative = n; const d = str('end:bad:dlg'); if (d) eb.drHoloDialog = d }
}

/* ניקוד מלא לכל הטקסט הפונה לתלמיד דרך Dicta Nakdan (רמות כתיבה נמוכות ≤6, קוראים
   מתחילים). מחליף את ניקוד המודל בניקוד תקני ומדויק. best-effort (כשל לשדה בודד →
   נשמר ניקוד המודל). pool של 6 בו-זמנית. */
export async function applyNiqqudToGameData(gd: GameData): Promise<number> {
  const texts = collectVariantText(gd, { puzzles: true })
  const keys = Object.keys(texts)
  if (keys.length === 0) return 0
  const out: Record<string, string> = {}
  let i = 0
  const worker = async () => {
    while (i < keys.length) {
      const k = keys[i++]
      out[k] = await nakdan(texts[k])
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, keys.length) }, worker))
  applyVariantText(gd, out)
  return keys.length
}

/* כוונון קושי חידות לפי פרופיל — משנה puzzle.difficulty + hangman.maxWrong. ללא AI. */
function applyDifficultyOverrides(gd: GameData, perPuzzleLevel: Record<string, number>): void {
  for (const sc of gd.scenes as unknown as LooseScene[]) {
    const p = sc.puzzle
    if (!p) continue
    const type = p.type === 'slidingPuzzle' ? 'tileSwap' : (p.type ?? '')
    const level = perPuzzleLevel[type]
    if (typeof level === 'number') {
      p.difficulty = level
      if (type === 'hangman') p.maxWrong = scaleHangman(level).maxWrong
    }
  }
}


/* תיאור מעוגן-שכבה לרמת הקריאה (סקאלת 1-20) — עוגן שכבת-גיל + מחוון הניסוח
   הקונקרטי המשותף (narrativeStyleSpec), הכל על אותה סקאלת 20. */
function readingLevelDescriptor(level: number): string {
  const l = clampLevel(level) /* 1-20 */
  return `שכבת ${levelToGradeLabel(l)} (רמה ${l}/20), תלמיד טיפוסי בישראל של 2026 ולא מצטיין: ${realStudent(l).reads} ${narrativeStyleSpec(l)}`
}

/* מפרט קושי לסוג אתגר יחיד (puzzleDataSpec + finalQuiz שמטופל בנפרד בפרומפט הראשי) */
function specForPuzzle(type: string, level: number, finalQuizCount: number): string {
  if (type === 'finalQuiz') {
    const { optionCount, guidance } = scaleFinalQuiz(level)
    return `"type":"finalQuiz" — "question" (כותרת קצרה) + "questions": מערך של **בדיוק ${finalQuizCount}** שאלות על הרעיונות המרכזיים של השיעור, כל אחת { "question", "options":[**בדיוק ${optionCount} מחרוזות**], "correctIndex" (0-based), "explanationCorrect", "explanationIncorrect" }. **קושי: ${guidance}**`
  }
  return puzzleDataSpec(type, level)
}

/* ולידציה ממוקדת פר-סוג — האם האתגר המחודש שמיש (כדי לא לשבור את המשחק) */
function puzzleValidForType(p: PuzzleObj, quizCount: number): boolean {
  const t = p.type === 'slidingPuzzle' ? 'tileSwap' : p.type
  if (!p.question.trim()) return false
  switch (t) {
    case 'tileSwap':
      return true
    case 'multipleChoice':
    case 'trueFalse': {
      const choices = p.choices ?? []
      return (t !== 'trueFalse' || choices.length === 2) &&
        choices.filter(c => c.isCorrect).length === 1 &&
        distinct(choices.map(c => c.text)) && distinct(choices.map(c => c.id))
    }
    case 'finalQuiz':
      return !!p.questions && quizCount > 0 && p.questions.length === quizCount &&
        p.questions.every(q => q.question.trim() && distinct(q.options) && q.correctIndex >= 0 && q.correctIndex < q.options.length)
    case 'wordSearch':
      return wordSearchTargets(p.words ?? []).length >= 3
    case 'memory':
    case 'matchPairs':
      return !!p.pairs && p.pairs.length >= 2
    case 'wordCompletion': {
      const answers = p.answers?.length ? p.answers : p.answer ? [p.answer] : []
      const bank = p.wordBank?.map(normalizedWord)
      return answers.length > 0 && answers.length === p.sentence?.match(/___/g)?.length &&
        answers.every(a => normalizedWord(a) && (!bank?.length || bank.includes(normalizedWord(a))))
    }
    case 'sequenceOrder':
      return !!p.items && p.items.length >= 2 && distinct(p.items.map(i => i.id)) &&
        !!p.correctOrder && distinct(p.correctOrder) && p.correctOrder.length === p.items.length &&
        p.correctOrder.every(id => p.items!.some(it => it.id === id))
    case 'hangman':
      return !!p.answer && p.answer.trim().length > 0
    case 'moralDilemma':
      return !!p.moralChoices && p.moralChoices.length >= 2 && p.moralChoices.every((c) => c.text && c.consequence)
    default:
      return false
  }
}

const normType = (t: unknown): string => (t === 'slidingPuzzle' ? 'tileSwap' : typeof t === 'string' ? t : '')
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T

/* ── גרסה מותאמת לתלמיד, בחלקים ──
   הגרסה של תלמיד מורכבת מחלקים, וכל חלק נכתב לפי הרמה של עצמו:
   · טקסט הסיפור (הנרטיב, דברי ד"ר הולו, הבחירות והסיומים): לפי רמת הטקסט של התלמיד.
   · כל אתגר: לפי הרמה של התלמיד בסוג האתגר הזה, והניסוח שלו ברמת הקריאה של אותה רמה.
   חלק שנכתב לרמה מסוימת מתאים לכל תלמיד באותה רמה, ולכן הוא נכתב פעם אחת ומשותף
   (השיתוף והמטמון: lib/variantShare.ts). כאן: מה תלמיד צריך, כתיבה של חלק אחד, וההרכבה. */
export type TextPart = Record<string, string>
export type PuzzlePart = Record<string, unknown>
export interface VariantLevels { textLevel: number; perPuzzleLevel: Record<string, number>; moralLevel: number }

/* אתגר אחד בגרסה של תלמיד */
export interface PuzzleNeed {
  sceneId: string
  type: string
  /* הרמה שהאתגר ישוחק בה. null: לסוג הזה אין רמה בפרופיל, והאתגר נשאר כמו בשיעור */
  level: number | null
  /* צריך תוכן שנכתב לרמה הזאת. false: האתגר של השיעור משמש כמו שהוא (פאזל התמונה, שיש לו רק רמה;
     או אתגר שכבר כתוב בשיעור בדיוק ברמה הזאת) */
  regen: boolean
  fqCount: number
}

export function puzzleNeeds(base: GameData, lv: VariantLevels): PuzzleNeed[] {
  const out: PuzzleNeed[] = []
  for (const sc of base.scenes as unknown as LooseScene[]) {
    const p = sc.puzzle
    if (!p?.type) continue
    const type = normType(p.type)
    if (type === 'tileSwap') {
      /* אין תוכן לכתוב: הרשת נגזרת מהרמה בצד הלקוח */
      const l = lv.perPuzzleLevel[type]
      out.push({ sceneId: sc.id, type, level: typeof l === 'number' ? clampLevel(l) : null, regen: false, fqCount: 0 })
      continue
    }
    const level = clampLevel(type === 'moralDilemma' ? lv.moralLevel : (lv.perPuzzleLevel[type] ?? Math.round((lv.textLevel / 16) * 10)))
    const sameAsLesson = typeof p.difficulty === 'number' && clampLevel(p.difficulty) === level
    out.push({ sceneId: sc.id, type, level, regen: !sameAsLesson, fqCount: type === 'finalQuiz' ? (p.questions?.length ?? 5) : 0 })
  }
  return out
}

/* טקסט הסיפור של שיעור: כל מה שהתלמיד קורא מחוץ לאתגרים */
export function storyTextOf(gd: GameData): TextPart {
  return collectVariantText(gd, { puzzles: false })
}

/* עותק של השיעור בלי האתגרים, ואם ניתן טקסט סיפור: איתו. כל מה שנאסף מהעותק, נכתב אליו או נבדק בו הוא טקסט הסיפור בלבד */
export function storyOnly(base: GameData, text?: TextPart): GameData {
  const work = clone(base)
  for (const sc of work.scenes as unknown as { puzzle?: unknown }[]) delete sc.puzzle
  if (text) applyVariantText(work, text)
  return work
}

/* הרמה שבה השיעור עצמו כתוב (נקבעת ביצירה). null: שיעור ישן בלי רמה שמורה */
export function baseTextLevel(gd: GameData): number | null {
  const r = (gd as unknown as { readingScale?: unknown }).readingScale
  return typeof r === 'number' && Number.isFinite(r) ? clampLevel(r) : null
}

/* שדות הטקסט של אתגר אחד שעוברים ניסוח וניקוד (השאלה, ההסברים, המשפט, שאלות המבחן, הדילמה) */
export function puzzleTextOf(puzzle: PuzzlePart): Record<string, string> {
  return collectVariantText({ scenes: [{ id: 'p', puzzle }] } as unknown as GameData, { puzzles: true })
}

/* שדות הטקסט של אתגר להגהה: כל מה שהתלמיד קורא באתגר, כולל אפשרויות התשובה, הזוגות והפריטים.
   בלי מה שהמשחק נבנה ממנו אות אחרי אות (מילות התפזורת, המילה של זיהוי הקוד, התשובות של השלמת המילים),
   ובלי "נכון" / "לא נכון" של חידת נכון/לא נכון. */
type ProofPuzzle = {
  type?: string; question?: string; explanationCorrect?: string; explanationIncorrect?: string; retryHint?: string; sentence?: string; situation?: string
  choices?: { id: string; text: string }[]
  questions?: { question?: string; options?: string[]; explanationCorrect?: string; explanationIncorrect?: string }[]
  pairs?: { a: string; b: string }[]
  items?: { id: string; text: string }[]
  moralChoices?: { text: string; consequence: string }[]
}
const PROOF_FIELDS = ['question', 'explanationCorrect', 'explanationIncorrect', 'retryHint', 'sentence', 'situation'] as const

export function puzzleProofText(puzzle: PuzzlePart): Record<string, string> {
  const p = puzzle as ProofPuzzle
  const out: Record<string, string> = {}
  const put = (k: string, v: unknown) => { if (typeof v === 'string' && v.trim()) out[k] = v }
  for (const f of PROOF_FIELDS) put(f, p[f])
  if (normType(p.type) !== 'trueFalse') (p.choices ?? []).forEach((c) => put(`choice:${c.id}`, c.text))
  ;(p.questions ?? []).forEach((q, i) => {
    put(`quiz${i}:question`, q.question)
    ;(q.options ?? []).forEach((o, j) => put(`quiz${i}:option${j}`, o))
    put(`quiz${i}:explanationCorrect`, q.explanationCorrect)
    put(`quiz${i}:explanationIncorrect`, q.explanationIncorrect)
  })
  ;(p.pairs ?? []).forEach((pr, i) => { put(`pair${i}:a`, pr.a); put(`pair${i}:b`, pr.b) })
  ;(p.items ?? []).forEach((it) => put(`item:${it.id}`, it.text))
  ;(p.moralChoices ?? []).forEach((c, i) => { put(`moral${i}:text`, c.text); put(`moral${i}:consequence`, c.consequence) })
  return out
}

/* עותק של האתגר עם שדות טקסט מתוקנים (המפתחות של puzzleProofText). מפתח לא מוכר או ערך ריק לא משנים דבר,
   והמבנה, המזהים והתשובה המסומנת לא משתנים. משפט של השלמת מילים חייב לשמור על מספר החללים שלו. */
export function withPuzzleProofText(puzzle: PuzzlePart, fix: Record<string, string>): PuzzlePart {
  const copy = clone(puzzle)
  const p = copy as ProofPuzzle
  const known = puzzleProofText(copy)
  const get = (k: string): string | null => (k in known && typeof fix[k] === 'string' && fix[k].trim() ? fix[k].trim() : null)
  const blanks = (s: string): number => s.split('___').length - 1
  for (const f of PROOF_FIELDS) {
    const v = get(f)
    if (!v) continue
    if (f === 'sentence' && blanks(v) !== blanks(p.sentence ?? '')) continue
    p[f] = v
  }
  ;(p.choices ?? []).forEach((c) => { const v = get(`choice:${c.id}`); if (v) c.text = v })
  ;(p.questions ?? []).forEach((q, i) => {
    const qq = get(`quiz${i}:question`); if (qq) q.question = qq
    ;(q.options ?? []).forEach((_, j) => { const v = get(`quiz${i}:option${j}`); if (v && q.options) q.options[j] = v })
    const ec = get(`quiz${i}:explanationCorrect`); if (ec) q.explanationCorrect = ec
    const ei = get(`quiz${i}:explanationIncorrect`); if (ei) q.explanationIncorrect = ei
  })
  ;(p.pairs ?? []).forEach((pr, i) => { const a = get(`pair${i}:a`); if (a) pr.a = a; const b = get(`pair${i}:b`); if (b) pr.b = b })
  ;(p.items ?? []).forEach((it) => { const v = get(`item:${it.id}`); if (v) it.text = v })
  ;(p.moralChoices ?? []).forEach((c, i) => { const t = get(`moral${i}:text`); if (t) c.text = t; const co = get(`moral${i}:consequence`); if (co) c.consequence = co })
  return copy
}

export interface PuzzleJob { sceneId: string; type: string; level: number; fqCount: number }

const LOW_ANCHOR = `• **אתגר שרמת היעד שלו 5 ומטה — קריטי**: שאל על **הרעיון הכי בסיסי בתוך הנושא**, לא על אותו רעיון מתוחכם עם מסיחים מטופשים. רמה 1 = עובדה/הגדרה יסודית יחידה; **אפס הפשטה, אפס ניואנס**. מוטב פשוט מדי מאשר קשה מדי.`
const HIGH_ANCHOR = `• **אתגר שרמת היעד שלו 17 ומעלה (מעל בית הספר) — קריטי**: הקושי בא מ**עומק מושגי**, לא מאוצר מילים. שאלה שדורשת הסקה רב-שלבית/הפשטה/ניואנס/קישור בין רעיונות — לא עובדה ישירה. מסיחים כמעט-נכונים. אם פישוט הניסוח הופך אותה לקלה — העמק את הרעיון במקום.`

/* כתיבה מחדש של אתגרים לרמת היעד של כל אחד (Sonnet, קריאה אחת לכל האתגרים שביקשו).
   שומר על אותו נושא/מושג ותשובה נכונה, אך מתאים מספר מסיחים/זוגות/פריטים/חללים, עומק מושגי ורמת תעתוע
   לפי הרמה. הניסוח ברמת הקריאה של רמת היעד, ולכן התוצאה לא תלויה בתלמיד: היא מתאימה לכל מי שבאותה רמה.
   מחזיר רק אתגרים שעברו ולידציה; מי שלא עבר נשאר אצל הקורא כמו בשיעור. */
export async function buildPuzzleParts(base: GameData, jobs: PuzzleJob[]): Promise<Map<string, PuzzlePart>> {
  const made = new Map<string, PuzzlePart>()
  const scenes = base.scenes as unknown as LooseScene[]
  /* כל האתגרים שיש להם תוכן, בסדר קבוע: החלק הזה של הפרומפט זהה בכל הקריאות לאותו שיעור */
  const all = scenes.filter((sc) => sc.puzzle?.type && normType(sc.puzzle.type) !== 'tileSwap')
  const indexOf = new Map(all.map((sc, n) => [sc.id, n]))
  const asked = jobs.filter((j) => indexOf.has(j.sceneId)).map((j) => ({ ...j, level: clampLevel(j.level) }))
  if (asked.length === 0) return made

  /* ── system (cache_control): כללי הזהב הקבועים + האתגרים המקוריים. זהה בכל הקריאות לאותו שיעור,
     כך שהקריאה השנייה ואילך (רמה אחרת, אתגר אחר) פוגעת במטמון של המודל. ── */
  const originalsBlock = all
    .map((sc, n) => `### אתגר ${n} (type="${normType(sc.puzzle?.type)}")\n${JSON.stringify(sc.puzzle, null, 0)}`)
    .join('\n\n')
  const cachedSystem = `אתה מתאים אתגרים בשיעור חינוכי בעברית לרמת קושי נתונה, לפי הכללים והאתגרים המקוריים הבאים.

## כללי הזהב (קבועים)
• **שמור על אותו נושא/תחום לימוד** (למשל: השקעות, מלחמת סיני, מחזור המים) — אך **שנה את עומק השאלה עצמה לפי הרמה**, לא רק את המסיחים. אל תמציא נושא חדש, אבל כן שנה איזו שאלה בתוך הנושא נשאלת.
• **הורדת רמה = שאלה על רעיון בסיסי יותר בתוך הנושא** — לא אותו רעיון מתוחכם עם תשובות מטופשות. **דוגמה (השקעות)**: רמה גבוהה = "כשהריבית במשק יורדת, אילו נכסים מרוויחים?"; רמה נמוכה ≠ אותה שאלה עם מסיחים אבסורדיים, אלא שאלה יסודית כמו "מניות קונים בעזרת: אבנים / בובות / כסף". הרעיון הנבחן עצמו פשוט יותר.
• **התאם את הקושי לרמת היעד** לפי המפרט: מספר התשובות/המסיחים/הזוגות/הפריטים/החללים, **עומק הרעיון הנבחן**, ורמת התעתוע של המסיחים (נמוך=שגויים בעליל; גבוה=כמעט-נכונים מתעתעים).
• **אסור** לשנות את שדה "type". שמור על המבנה המדויק שהמפרט דורש.
• לאתגרים עם תשובה נכונה — ודא שיש בדיוק תשובה נכונה אחת והיא נכונה עובדתית.
• **השפה תקנית וזורמת תמיד** — פשוטה כמו ספר ילדים איכותי, אך לעולם לא קטועה/טלגרפית ולא דקדוק משובש.
• **אסור לעוות מונחים**: מונח מקצועי (פיננסי/מדעי/היסטורי) חייב להישאר מדויק. אל תפשט מונח לג'יבריש (למשל "נייר ערך לטווח ארוך" → לא "נייר לנשום ארוך"). אם מורכב מדי — השאר את המונח הנכון עם הסבר קצר, או החלף במונח פשוט **ונכון**.
• **שאל רק על מה שהשיעור לימד**: האתגר המקורי וההסברים שלו מראים מה נלמד. אל תשאל על שם, מספר או מונח שלא מופיע בהם.
• ${hardWordsRule('היעד')}

## האתגרים המקוריים (לפי אינדקס — שמור על אותו נושא/מושג ועל אותה תשובה נכונה תוכנית):
${originalsBlock}`

  const avgLevel = Math.round(asked.reduce((a, j) => a + j.level, 0) / asked.length)
  const levels = [...new Set(asked.map((j) => j.level))].sort((a, b) => a - b)
  const anchors = [asked.some((j) => j.level <= 5) ? LOW_ANCHOR : '', asked.some((j) => j.level >= 17) ? HIGH_ANCHOR : ''].filter(Boolean)
  /* ── user (משתנה): אילו אתגרים, ולאיזו רמה כל אחד ── */
  const user = `${difficultyHeader(avgLevel)}
${STUDENT_ADDRESS_RULE}
${anchors.join('\n')}

## רמת הקריאה: כל אתגר מנוסח ברמת הקריאה של רמת היעד שלו
${levels.map((l) => `• רמת יעד ${l}/20: ${readingLevelDescriptor(l)}`).join('\n')}

## האתגרים להתאמה (רק אלה; האינדקס הוא של האתגר המקורי שב-system):
${asked.map((j) => `### אתגר ${indexOf.get(j.sceneId)} → רמת יעד ${j.level}/20. מפרט: ${specForPuzzle(j.type, j.level, j.fqCount)}`).join('\n')}

החזר **מערך JSON בלבד** באורך ${asked.length} בדיוק (באותו סדר של הרשימה הזאת), כל איבר הוא אובייקט ה-puzzle המלא והמחודש (כולל "type"). ללא טקסט נוסף וללא עטיפת markdown.`

  try {
    const t0 = Date.now()
    debug('[variant:puzzles] calling model (explicit cache), jobs:', asked.length, 'levels:', asked.map((j) => `${j.type}:${j.level}`).join(','))
    const out = engineFor('variantPuzzles') === 'gemini' ? await callGeminiJSONCached(cachedSystem, user, 12000) : await callClaude([{ role: 'user', content: user }], cachedSystem)
    const parsed = extractJson(out)
    if (!Array.isArray(parsed)) { logError('[variant:puzzles] התגובה אינה מערך'); return made }
    asked.forEach((j, n) => {
      const cand: unknown = parsed[n]
      if (!cand || typeof cand !== 'object') return
      const res = puzzleObjectSchema.safeParse({ ...(cand as object), type: j.type })
      if (!res.success || !puzzleValidForType(res.data, j.fqCount)) return
      const merged: PuzzlePart = { ...res.data, type: j.type, difficulty: j.level }
      if (j.type === 'hangman') merged.maxWrong = scaleHangman(j.level).maxWrong
      made.set(j.sceneId, merged)
    })
    debug('[variant:puzzles] done', Date.now() - t0, 'ms, made:', made.size, '/', asked.length)
  } catch (err) {
    logError('[variant:puzzles] נכשל:', err instanceof Error ? err.message : err)
    return made
  }

  /* ערבוב מיקומי התשובות, כמו ביצירת שיעור: המודל נוטה לשים את התשובה הנכונה באותו מקום.
     נעשה פעם אחת, בכתיבה, ולכן כל מי שמקבל את האתגר הזה רואה את אותו סדר */
  shuffleAnswerPositions({ scenes: [...made].map(([id, puzzle]) => ({ id, puzzle })) } as unknown as GameData)

  /* ולידציית ניסוח: כל אתגר מול רמת הקריאה של הרמה שלו (קריאה אחת לכל רמה שיש בה משפט ארוך מדי) */
  for (const level of levels) {
    const group = asked.filter((j) => j.level === level && made.has(j.sceneId))
    if (group.length === 0) continue
    const tmp = { scenes: group.map((j) => ({ id: j.sceneId, puzzle: made.get(j.sceneId) })) } as unknown as GameData
    await enforceNarrativePhrasing(tmp, level, 'plural') /* משנה את האתגרים שב-made במקום */
  }
  return made
}

/* אורך המשפט הארוך ביותר (במילים) בקטע טקסט — לוולידציית ניסוח */
function longestSentenceWords(text: string): number {
  const sentences = text.split(/[.!?\n]+/).map((s) => s.trim()).filter(Boolean)
  let max = 0
  for (const s of sentences) {
    const w = s.split(/\s+/).filter(Boolean).length
    if (w > max) max = w
  }
  return max
}

/* ולידציית ניסוח: סורק מקטעי טקסט שחורגים מאורך המשפט המותר לרמה, ומריץ מעבר haiku ממוקד
   שמפשט **ניסוח בלבד** (שומר משמעות/עובדות/עומק). scaleLevel = 1-10. best-effort, מחזיר כמה תוקנו. */
export async function enforceNarrativePhrasing(gd: GameData, scaleLevel: number, form: FormOfAddress): Promise<number> {
  const limit = maxSentenceWords(scaleLevel)
  const tolerance = Math.ceil(limit * 1.4) /* רק חריגה ניכרת מפעילה תיקון */
  const all = collectVariantText(gd, { puzzles: true })
  const offending: Record<string, string> = {}
  for (const [k, v] of Object.entries(all)) {
    if (longestSentenceWords(v) > tolerance) offending[k] = v
  }
  const keys = Object.keys(offending)
  if (keys.length === 0) { debug('[phrasing:enforce] level', scaleLevel, 'limit', limit, '— הכל תקין'); return 0 }
  const genderLine = STUDENT_ADDRESS_RULE
  const instruction = `המקטעים הבאים (JSON של key→טקסט) מנוסחים מורכב מדי לרמת הקריאה הנדרשת. פשט **רק את הניסוח** (אורך משפט, תחביר, אוצר מילים):
${narrativeStyleSpec(scaleLevel)}
${genderLine}
שמור על אותה משמעות, אותן עובדות ואותו עומק תוכן — אל תשמיט רעיונות, רק פצל ופשט משפטים. עברית תקנית וזורמת (לא קטועה/טלגרפית). אל תעוות מונחים מקצועיים, ואל תמחק הסבר של מונח.
החזר JSON תקין עם אותם keys בדיוק. ללא טקסט נוסף.

${JSON.stringify(offending, null, 0)}`
  try {
    const out = engineFor('phrasing') === 'gemini' ? await callGeminiText(instruction, 8000, true) : await callHaiku([{ role: 'user', content: instruction }], 8000)
    const rew = extractJson(out)
    if (rew && typeof rew === 'object') applyVariantText(gd, rew as Record<string, string>)
    debug('[phrasing:enforce] level', scaleLevel, 'limit', limit, 'fixed', keys.length, '/', Object.keys(all).length)
    return keys.length
  } catch (err) {
    logError('[phrasing:enforce] נכשל:', err instanceof Error ? err.message : err)
    return 0
  }
}

/* כתיבה מחדש של טקסט הסיפור (הנרטיב, דברי ד"ר הולו, הבחירות והסיומים) לרמת קריאה אחת.
   נכתב ב-Sonnet: הטקסט נכתב פעם אחת לרמה ומגיע לכל התלמידים באותה רמה, ולכן שווה את המודל שכותב עברית טובה
   (כשהטקסט נכתב לכל תלמיד בנפרד הוא נכתב ב-haiku, ובבדיקה יצאו ממנו שגיאות כמו "מול אתכם" ו"זורחת אור").
   התוצאה לא תלויה בתלמיד: היא מתאימה לכל מי שברמת הטקסט הזאת. בלי ניקוד (הניקוד הוא צעד נפרד, niqqudTextPart).
   null: הכתיבה נכשלה או לא שינתה דבר, והקורא נשאר עם הטקסט של השיעור. */
export async function buildTextPart(base: GameData, textLevel: number): Promise<TextPart | null> {
  const texts = storyTextOf(base)
  const srcKeys = Object.keys(texts)
  if (srcKeys.length === 0) return null

  /* ── system קבוע לשיעור (Explicit Context Cache ב-Gemini): כללי הכתיבה + מקטעי הסיפור המקוריים.
     בייצוא כיתתי למספר רמות קריאה, הקלט הקבוע נשמר פעם אחת במטמון של Gemini (TTL 60 דק׳). ── */
  const fixedRules = `אתה מתאים את הנרטיב של שיעור חינוכי בעברית לרמת קריאה נתונה.
${STUDENT_ADDRESS_RULE}

כללים מחייבים לשכתוב כל ערך ב-JSON:
• שמור על אותן עובדות, שמות ומשמעות — אל תוסיף, אל תשמיט. הסבר קצר של מילה לא מוכרת אינו תוספת: הוא חובה.
${hardWordsRule('היעד')}
• **אל תאריך:** מספר המילים של כל ערך לא יעלה על המקור (הטקסט חייב להיכנס במסך אחד של התלמיד, בלי גלילה). אם הניסוח הפשוט יותר ארוך יותר — קצר משפטים ושמור על הרעיון.
• התאם את מורכבות השפה **בפועל** לרמת הקריאה המבוקשת — ברמה נמוכה מילים יסודיות ומשפטים קצרים, לא רק "ניסוח קל" של טקסט מורכב.
• **קריטי**: השפה חייבת להישאר עברית **תקנית, זורמת וטבעית** — פשוטה כמו ספר ילדים איכותי, **לא** קטועה, לא "טלגרפית", בלי דקדוק משובש או ניסוח עילג. עדיף משפט שלם ופשוט על פני כמה מילים מקוטעות.
• **אסור לעוות מונחים**: מונח מקצועי (פיננסי/מדעי/היסטורי וכו') חייב להישאר מדויק. אל "תפשט" מונח לג'יבריש (למשל "נייר ערך לטווח ארוך" → לעולם לא "נייר לנשום ארוך"). אם מונח מורכב מדי — השאר את המונח הנכון והוסף הסבר קצר ופשוט לידו, או החלף במונח פשוט **ונכון** במשמעותו. בשום אופן לא ביטוי חסר-משמעות.
• שנה רק רמת הניסוח ושמור על פנייה בלשון רבים בלבד — לא תוכן, לא שמות, לא עובדות.`

  const cachedSystem = `${fixedRules}

מקטעי הסיפור המקוריים (JSON של key→טקסט):
${JSON.stringify(texts, null, 0)}`

  /* שכתוב מפה של key→טקסט. בקריאה המלאה ב-Gemini: שימוש ב-Explicit Context Cache על הסיפור המקורי. */
  const rewriteBatch = async (batch: Record<string, string>, isFullBatch: boolean): Promise<Record<string, string>> => {
    const keysList = Object.keys(batch)
    let out: string
    if (engineFor('variantText') === 'gemini') {
      if (isFullBatch) {
        const user = `**רמת הקריאה הנדרשת: ${readingLevelDescriptor(textLevel)}**
שכתב את כל ${keysList.length} ה-keys מהסיפור המקורי לרמת הקריאה הזו.
החזר JSON תקין עם **כל ${keysList.length} ה-keys בדיוק** (אל תשמיט אף אחד). ללא טקסט נוסף.`
        out = await callGeminiJSONCached(cachedSystem, user, 12000, { thinkingBudget: 0 })
      } else {
        const user = `**רמת הקריאה הנדרשת: ${readingLevelDescriptor(textLevel)}**
שכתב רק את ${keysList.length} ה-keys הבאים והחזר JSON תקין עם אותם keys בדיוק (ללא טקסט נוסף):
${JSON.stringify(batch, null, 0)}`
        out = await callGeminiText(`${fixedRules}\n\n${user}`, 12000, true)
      }
    } else {
      const instruction = `${fixedRules}

**רמת הקריאה: ${readingLevelDescriptor(textLevel)}**

החזר JSON תקין עם **כל ${keysList.length} ה-keys בדיוק** (אל תשמיט אף אחד). ללא טקסט נוסף.

${JSON.stringify(batch, null, 0)}`
      out = await callClaude([{ role: 'user', content: instruction }])
    }
    const rew = extractJson(out)
    return rew && typeof rew === 'object' && !Array.isArray(rew) ? (rew as Record<string, string>) : {}
  }

  const work = storyOnly(base)

  try {
    const t0 = Date.now()
    debug('[variant:text] calling model, level:', textLevel, 'promptLen:', JSON.stringify(texts).length)
    const rew = await rewriteBatch(texts, true)
    if (Object.keys(rew).length > 0) applyVariantText(work, rew)

    /* מעבר שני ממוקד: רק מקטעים שהושמטו מהתשובה. מקטע שחזר זהה למקור נשאר: משפט קצר ופשוט לא צריך ניסוח אחר */
    const leftover: Record<string, string> = {}
    for (const k of srcKeys) {
      const r = rew[k]
      if (typeof r !== 'string' || !r.trim()) leftover[k] = texts[k]
    }
    if (Object.keys(leftover).length > 0) {
      debug('[variant:text] retry leftover:', Object.keys(leftover).length, '/', srcKeys.length)
      const rew2 = await rewriteBatch(leftover, false)
      if (Object.keys(rew2).length > 0) applyVariantText(work, rew2)
    }
    debug('[variant:text] done', Date.now() - t0, 'ms')
  } catch (err) {
    logError('[variant] שכתוב טקסט נכשל:', err instanceof Error ? err.message : err)
    return null
  }

  const written = storyTextOf(work)
  if (!srcKeys.some((k) => written[k] !== texts[k])) return null /* שום דבר לא השתנה: זו לא גרסה של הרמה */

  /* ולידציית ניסוח — מתקן מקטעים שעדיין מורכבים מדי לרמת הקריאה */
  await enforceNarrativePhrasing(work, textLevel, 'plural')
  return storyTextOf(work)
}

/* ── ניקוד (Dicta, בלי עלות) לקוראים מתחילים: צעד נפרד מהכתיבה, כדי שטקסט שנכתב לא ילך לאיבוד כש-Dicta לא זמין ── */
const POINT_MARKS = /[ְ-ׇֽֿׁׂ]/g
const HEBREW_LETTERS = /[א-ת]/g

/* האם הטקסט מנוקד בפועל (ניקוד מלא נותן כמעט סימן לכל אות; סימן בודד שהמודל הוסיף לא נחשב) */
export function isPointed(texts: Record<string, string>): boolean {
  const all = Object.values(texts).join(' ')
  const letters = (all.match(HEBREW_LETTERS) ?? []).length
  if (letters === 0) return false
  return (all.match(POINT_MARKS) ?? []).length / letters >= 0.3
}

async function niqqudMap(texts: Record<string, string>): Promise<Record<string, string>> {
  const keys = Object.keys(texts)
  const out: Record<string, string> = {}
  let i = 0
  const worker = async () => {
    while (i < keys.length) {
      const k = keys[i++]
      out[k] = await nakdan(texts[k])
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, keys.length) }, worker))
  return out
}

const stripPoints = (texts: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(texts).map(([k, v]) => [k, v.replace(POINT_MARKS, '')]))

export async function niqqudTextPart(part: TextPart): Promise<TextPart> {
  return niqqudMap(part)
}

const withPuzzleText = (puzzle: PuzzlePart, texts: Record<string, string>): PuzzlePart => {
  const tmp = { scenes: [{ id: 'p', puzzle: clone(puzzle) }] } as unknown as GameData
  applyVariantText(tmp, texts)
  return (tmp.scenes[0] as unknown as { puzzle: PuzzlePart }).puzzle
}

export async function niqqudPuzzlePart(puzzle: PuzzlePart): Promise<PuzzlePart> {
  return withPuzzleText(puzzle, await niqqudMap(puzzleTextOf(puzzle)))
}

/* הצורה הלא מנוקדת של חלק מנוקד (כשרק הצורה המנוקדת נשמרה) */
export function stripTextNiqqud(part: TextPart): TextPart {
  return stripPoints(part)
}
export function stripPuzzleNiqqud(puzzle: PuzzlePart): PuzzlePart {
  return withPuzzleText(puzzle, stripPoints(puzzleTextOf(puzzle)))
}

export function usablePart(part: PuzzlePart, type: string, count: number, level: number | null) {
  const checked = puzzleObjectSchema.safeParse({ ...part, difficulty: level ?? part.difficulty })
  return checked.success && normType(checked.data.type) === type && puzzleValidForType(checked.data, count)
}

/* הרכבת הגרסה של תלמיד: השיעור, עם רמת הקושי של כל אתגר, האתגרים שנכתבו לרמות שלו, והטקסט של רמת הטקסט שלו.
   אתגר שאין לו חלק נשאר כמו בשיעור (עם רמת הקושי של התלמיד); text=null: הטקסט של השיעור. תמונות לא משתנות. */
export function composeVariant(
  base: GameData,
  lv: VariantLevels,
  text: TextPart | null,
  puzzles: Map<string, { part: PuzzlePart; level: number | null }>,
): GameData {
  const variant = clone(base)
  applyDifficultyOverrides(variant, lv.perPuzzleLevel)
  for (const sc of variant.scenes as unknown as { id: string; puzzle?: PuzzlePart }[]) {
    const got = puzzles.get(sc.id)
    if (!got || !sc.puzzle) continue
    // Cache entries may have been generated before these checks existed.
    // Keep the teacher's puzzle if this particular replacement is invalid.
    const count = Array.isArray(sc.puzzle.questions) ? sc.puzzle.questions.length : 0
    if (!usablePart(got.part, normType(sc.puzzle.type), count, got.level)) continue
    const p = clone(got.part)
    if (got.level !== null) {
      p.difficulty = got.level
      if (normType(p.type) === 'hangman') p.maxWrong = scaleHangman(got.level).maxWrong
    }
    sc.puzzle = p
  }
  if (text) applyVariantText(variant, text)
  /* רמת הקריאה של התלמיד (1-20) */
  ;(variant as unknown as { readingScale?: number }).readingScale = lv.textLevel
  return variant
}
