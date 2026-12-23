/** A word found in the grid consumes one Set entry, even with different vowel marks. */
export function wordSearchTargets(words: readonly string[]): string[] {
  return Array.from(new Set(words.map(w => w.replace(/[^א-ת]/g, ''))
    .filter(w => w.length >= 2 && w.length <= 16)))
}

export function normalizedWord(s: string): string {
  return s.trim().replace(/\s+/g, ' ').replace(/[.,;:!?"'׳״]+$/g, '')
}

/** A word tile can be used only once. Repeat tiles already in the bank as needed.
 * An omitted bank still means typing and the saved lesson is never mutated. */
export function completionTiles(bank: string[] | undefined, answers: string[]) {
  if (!bank?.length) return bank
  const available = new Map<string, number>()
  for (const w of bank) {
    const key = normalizedWord(w)
    available.set(key, (available.get(key) ?? 0) + 1)
  }
  const tiles = [...bank]
  for (const answer of answers) {
    const key = normalizedWord(answer)
    const left = available.get(key)
    if (!key || left === undefined) continue
    if (left > 0) available.set(key, left - 1)
    else tiles.push(answer)
  }
  return tiles
}
