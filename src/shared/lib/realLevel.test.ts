import { describe, expect, it } from 'vitest'
import { hardWordsRule, realLevel, realStudent } from './realLevel'

const LEVELS = Array.from({ length: 20 }, (_, i) => i + 1)

describe('realLevel', () => {
  it('הקצוות נשמרים, לא יורד לעולם, ואף פעם לא קשה מרמת השכבה', () => {
    expect([realLevel(1), realLevel(20)]).toEqual([1, 20])
    LEVELS.forEach((l) => {
      expect(realLevel(l)).toBeLessThanOrEqual(l)
      if (l > 1) expect(realLevel(l)).toBeGreaterThanOrEqual(realLevel(l - 1))
    })
  })
  it('בשכבות בית הספר הקושי נמוך ממש מרמת השכבה', () => {
    for (let l = 4; l <= 16; l++) expect(realLevel(l)).toBeLessThan(l)
  })
  it('קלט חסר = כיתה ו׳', () => {
    expect(realLevel(undefined)).toBe(realLevel(10))
    expect(realStudent(NaN)).toEqual(realStudent(10))
  })
  it('מספר המונחים החדשים לא יורד עם הגיל', () => {
    LEVELS.slice(1).forEach((l) => expect(realStudent(l).newTerms).toBeGreaterThanOrEqual(realStudent(l - 1).newTerms))
    expect(hardWordsRule('ז׳')).toContain('בשכבת ז׳')
  })
})
