/* זיהוי ובידוד קטעי אנגלית/לטינית (LTR) בתוך ממשק עברי (RTL), כדי שסימני פיסוק
   בסוף משפט באנגלית (., ?, !) יופיעו בצד ימין של המשפט ולא יקפצו לצד שמאל. */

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

export function splitBidiSpans(text: string): BidiPart[] {
  if (!HAS_LATIN.test(text)) return [{ kind: 'text', text }]
  if (isLtrText(text)) return [{ kind: 'ltr', text }]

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
