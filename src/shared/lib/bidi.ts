/* זיהוי ובידוד קטעים שנקראים משמאל לימין (LTR) בתוך ממשק עברי (RTL):
   - אנגלית: כדי שסימני פיסוק בסוף משפט באנגלית (., ?, !) יופיעו בצד ימין של המשפט ולא יקפצו לצד שמאל.
   - תרגילים: ספרות וסימני פעולה אינם "אותיות חזקות", ולכן בלי בידוד הדפדפן מציג "3 + 4 × 2" כ-"2 × 4 + 3". */

const HAS_LATIN = /[A-Za-z]/
const HAS_RTL = /[\u0590-\u05FF\u0600-\u06FF]/

/* משפט/ביטוי שלם בשפה לטינית (אנגלית/צרפתית) ללא עברית או ערבית */
export function isLtrText(text: string): boolean {
  return HAS_LATIN.test(text) && !HAS_RTL.test(text)
}

export interface BidiPart {
  kind: 'text' | 'ltr'
  text: string
}

/* משפט/צירוף באנגלית בתוך טקסט עברי (2+ מילים לטיניות, או מילה לטינית עם פיסוק סופי .!?) */
const EMBEDDED_LTR =
  /[A-Za-z](?:[A-Za-z0-9'’,\-/:]*[ \t]+[A-Za-z0-9'’,\-/:]+)+[.!?]*|[A-Za-z][A-Za-z0-9'’,\-]*[.!?]+/g

/* ── תרגילים ─────────────────────────────────────────────────────────────────
   איבר = מספר / משתנה / שבר / חלל (___) / "?", עם סימן, סוגריים, חזקה ואחוז. תרגיל = איברים וביניהם סימני פעולה. */
const SP = '[ \\t\\u00a0]*'
const VULGAR = '[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅐⅛⅜⅝⅞⅑⅒]'
const POWER = '(?:[⁰¹²³⁴-⁹ⁿ]+|\\^-?[0-9a-z]+)?'
const VAR = '[∠△]?(?:[A-Z]{1,4}|[A-Za-zα-ω]{1,2})(?![A-Za-zα-ω])'
const NUM = `[₪$€]?\\d+(?:[.,]\\d+)*(?:[ ]\\d+/\\d+|${VULGAR})?(?:${VAR}(?!${SP}\\d))?`
const ATOM = `√?(?:${NUM}|${VULGAR}|${VAR}|_{3,}|\\?)${POWER}[%₪$€°]?`
const TERM = `[+\\-−]?(?:√?[(\\[]${SP}[+\\-−]?)*${ATOM}(?:${SP}[)\\]]${POWER}[%₪]?)*`
const OP = '(?:[=≠≈≤≥<>×÷·∙*±+\\-−–⋅/]|(?<=[ ]):(?=[ ])|(?<![ ]):(?![ ])|(?<=\\d[ ]?)[xX](?=[ ]?[\\d(]))'
/* תחילת תרגיל: לא באמצע מילה/מספר. מקף שצמוד לאות עברית ("ב-6") שייך למילה ואינו סימן מינוס */
const START = '(?<![A-Za-zα-ω\\d_])(?<!\\d[.,/:])(?![+\\-−](?<=[\\u0590-\\u05FF)\\]%][+\\-−]))'
const EXPRESSION = new RegExp(`${START}${TERM}(?:${SP}${OP}${SP}${TERM}|(?=[(])${TERM}|(?<=[)])${TERM})*`, 'g')
/* נקודה במערכת צירים: (3, −7), B=(3, 7). עד 3 ספרות, כדי לא לתפוס זוג שנים בסוגריים */
const POINT = /(?:(?<![A-Za-z])[A-Za-z][ ]*=?[ ]*)?\([ ]*[+\-−]?(?:\d{1,3}(?:\.\d+)?|[a-z])[ ]*[,;][ ]*[+\-−]?(?:\d{1,3}(?:\.\d+)?|[a-z])[ ]*\)/g

/* סימן פעולה מובהק. מקף/קו/נקודתיים/לוכסן צמודים אינם מספיקים לבדם: "1939-1945", "6:30", "12/5/2024" */
const STRONG_OP = /[=≠≈≤≥<>×÷·∙*±+−⋅]|[ ][-/:][ ]|\d[ ]?[xX][ ]?[\d(]|^-/

/* סוגר בלי בן זוג בקצה התרגיל שייך למשפט: "(כלומר 3 + 4 = 7)" */
function trimParens(s: string): [number, number] {
  let from = 0
  let to = s.length
  const count = (re: RegExp) => (s.slice(from, to).match(re) ?? []).length
  while (/[)\]]/.test(s[to - 1] ?? '') && count(/[)\]]/g) > count(/[([]/g)) { to--; while (s[to - 1] === ' ') to-- }
  while (/[([]/.test(s[from] ?? '') && count(/[([]/g) > count(/[)\]]/g)) { from++; while (s[from] === ' ') from++ }
  return [from, to]
}

function mathRanges(text: string): [number, number][] {
  const out: [number, number][] = []
  for (const m of text.matchAll(EXPRESSION)) {
    const [from, b] = trimParens(m[0].replace(/(?<=[)\]])\?$/, ''))
    let a = from
    /* "25% מ-80 = 20": האגף שלפני ה-"=" מתחיל במילים בעברית, ולכן הוא וה-"=" נשארים מימין לשמאל, ומבודד רק תרגיל שאחריהם */
    if (/[\u0590-\u05FF][ ]*[-־]?[ ]*$/.test(text.slice(0, m.index + a))) {
      a += /^(?:[₪$€]?\d+(?:[.,]\d+)*[%₪$€]?[ ]*=[ ]*)*/.exec(m[0].slice(a, b))![0].length
    }
    const s = text.slice(m.index + a, m.index + b)
    if (!STRONG_OP.test(s) || !/[\d_½-⅞A-Za-zα-ω]/.test(s) || /^\?$/.test(s)) continue
    const before = text.slice(0, m.index + a)
    const after = text.slice(m.index + b)
    /* מילה באנגלית צמודה: זה חלק ממשפט באנגלית, והוא מבודד שלם */
    if (/[A-Za-z]{2,}[ ]*$/.test(before) || /^[ ]*[A-Za-z]{2,}/.test(after)) continue
    /* המשך של תרגיל שיש בו מילים בעברית ("5 שקלים × 3 = 15") נקרא כולו מימין לשמאל; בידוד של חלק ממנו היה מערבב כיוונים */
    if (/(?:[×÷*]|[ ][+−xX])[ ]*$/.test(before) || /^[ ]*(?:[×÷*]|[+−xX][ ])/.test(after)) continue
    out.push([m.index + a, m.index + b])
  }
  for (const m of text.matchAll(POINT)) {
    const from = m.index
    const to = from + m[0].length
    if (!out.some(([a, b]) => a <= from && b >= to)) {
      const rest = out.filter(([a, b]) => b <= from || a >= to)
      out.length = 0
      out.push(...rest, [from, to])
    }
  }
  return out.sort((x, y) => x[0] - y[0])
}

/* פירוק טקסט לקטעים רגילים ולקטעים שנקראים משמאל לימין (אנגלית ותרגילים). החיבור של כל הקטעים הוא תמיד הטקסט המקורי */
export function splitBidiSpans(text: string): BidiPart[] {
  if (isLtrText(text)) return [{ kind: 'ltr', text }]
  const math = mathRanges(text)
  if (math.length === 0) return splitLatinSpans(text)
  const out: BidiPart[] = []
  let last = 0
  for (const [from, to] of math) {
    if (from > last) out.push(...splitLatinSpans(text.slice(last, from)))
    out.push({ kind: 'ltr', text: text.slice(from, to) })
    last = to
  }
  if (last < text.length) out.push(...splitLatinSpans(text.slice(last)))
  return out
}

function splitLatinSpans(text: string): BidiPart[] {
  if (!HAS_LATIN.test(text)) return [{ kind: 'text', text }]

  const out: BidiPart[] = []
  let last = 0
  EMBEDDED_LTR.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = EMBEDDED_LTR.exec(text)) !== null) {
    if (m.index > last) out.push({ kind: 'text', text: text.slice(last, m.index) })
    out.push({ kind: 'ltr', text: m[0] })
    last = m.index + m[0].length
  }
  if (last === 0) return [{ kind: 'text', text }]
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) })
  return out
}
