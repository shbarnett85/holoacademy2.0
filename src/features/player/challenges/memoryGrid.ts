/* לוח משחק הזיכרון: ריבוע (4×4, 6×6) או מלבן מאוזן (יחס צלעות עד 2:1, למשל 3×4, 5×4).
   כשמספר הקלפים לא מתחלק למלבן מאוזן (למשל 14=7×2, 10=5×2, 22=11×2 — שהיו יוצרים קלפים צרים וארוכים
   שחותכים מילים), בוחרים רשת כמעט-ריבועית (4×4 ל-14 קלפים, 4×3 ל-10 קלפים) גם במחיר של תא-שניים ריקים בשורה האחרונה.
   הצד הארוך הוא העמודות, חוץ מחלון שגבוה יותר מרוחבו. */
export function memoryGrid(cards: number, boxW = 1, boxH = 0): { cols: number; rows: number } {
  if (cards <= 1) return { cols: 1, rows: 1 }
  let short = 1
  for (let d = 1; d * d <= cards; d++) if (cards % d === 0) short = d
  let long = cards / short

  /* מניעת רצועות צרות וארוכות (כמו 7×2 או 5×2): מעדיפים רשת מאוזנת קרובה לריבוע */
  if (long / short > 2) {
    const c = Math.ceil(Math.sqrt(cards))
    const r = Math.ceil(cards / c)
    long = Math.max(c, r)
    short = Math.min(c, r)
  }

  return boxH > boxW ? { cols: short, rows: long } : { cols: long, rows: short }
}
