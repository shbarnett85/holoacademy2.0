/* סדר ההסברים באתגר התאמת זוגות. rows[שורה] = מספר הזוג שההסבר שלו מוצג בשורה הזאת */

/* ערבוב שלא משאיר אף הסבר מול המושג שלו: אחרת הזוג הזה נפתר בלי לקרוא */
export function shuffledPairOrder(count: number, random: () => number = Math.random): number[] {
  const rows = Array.from({ length: count }, (_, i) => i)
  if (count < 2) return rows
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(random() * i)
    ;[rows[i], rows[j]] = [rows[j], rows[i]]
  }
  return rows
}

/* זוג שנפתר: ההסבר עובר לשורה של המושג, וההסבר שישב שם מתחלף איתו */
export function alignPair(rows: readonly number[], pair: number): number[] {
  const next = [...rows]
  const from = next.indexOf(pair)
  ;[next[from], next[pair]] = [next[pair], next[from]]
  return next
}

/* נתיב SVG חלק (עקומת בזייה אופקית) בין עוגן התחלה לנקודת יעד/עכבר */
export function connectorPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.abs(x2 - x1)
  const bend = Math.max(24, dx * 0.45)
  const dir = x2 >= x1 ? 1 : -1
  const cx1 = x1 + dir * bend
  const cx2 = x2 - dir * bend
  return `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${cx1.toFixed(1)} ${y1.toFixed(1)}, ${cx2.toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`
}
