import { describe, expect, it } from 'vitest'
import { reorderUnlocked } from './SequenceOrderChallenge'

describe('SequenceOrderChallenge — reorderUnlocked', () => {
  it('ללא פריטים נעולים: מזיז פריט למיקום החדש כרגיל', () => {
    expect(reorderUnlocked(['a', 'b', 'c', 'd'], new Set(), 'a', 2)).toEqual(['b', 'c', 'a', 'd'])
    expect(reorderUnlocked(['a', 'b', 'c', 'd'], new Set(), 'd', 0)).toEqual(['d', 'a', 'b', 'c'])
  })

  it('עם פריטים ירוקים (נעולים): מדלג מעליהם בלי להזיז אותם ממקומם', () => {
    const locked = new Set(['L1', 'L3'])
    // פנויים: אינדקסים 0 (a), 2 (b), 4 (c)
    expect(reorderUnlocked(['a', 'L1', 'b', 'L3', 'c'], locked, 'a', 2)).toEqual(['b', 'L1', 'a', 'L3', 'c'])
    expect(reorderUnlocked(['a', 'L1', 'b', 'L3', 'c'], locked, 'a', 4)).toEqual(['b', 'L1', 'c', 'L3', 'a'])
    expect(reorderUnlocked(['a', 'L1', 'b', 'L3', 'c'], locked, 'c', 0)).toEqual(['c', 'L1', 'a', 'L3', 'b'])
  })

  it('לא מאפשר להזיז פריט נעול או להפיל לתוך משבצת נעולה', () => {
    const locked = new Set(['L1'])
    const orig = ['a', 'L1', 'b', 'c']
    expect(reorderUnlocked(orig, locked, 'L1', 0)).toBe(orig)
    expect(reorderUnlocked(orig, locked, 'a', 1)).toBe(orig)
  })
})
