import { describe, expect, it } from 'vitest'
import { completionTiles, wordSearchTargets } from './wordTargets'

describe('playable words', () => {
  it('counts each selectable target once and ignores unusable entries', () => {
    expect(wordSearchTargets(['מים', 'מַיִם', 'ענן', 'ענן!', 'abc', 'מ', 'א'.repeat(17), 'גשם'])).toEqual(['מים', 'ענן', 'גשם'])
  })
  it('supplies two tiles for two identical answers without modifying saved content', () => {
    const original = ['כן', 'לא']
    const answers = ['כן', 'כן']
    const bank = completionTiles(original, answers)
    expect(bank).toEqual(['כן', 'לא', 'כן'])
    expect(original).toEqual(['כן', 'לא'])
    expect(completionTiles(bank, answers)).toEqual(bank)
    expect(completionTiles(undefined, answers)).toBeUndefined()
    expect(completionTiles([], answers)).toEqual([])
  })
})
