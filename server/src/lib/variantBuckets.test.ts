import { describe, expect, it } from 'vitest'
import type { GameData } from './questSchemas.js'
import { bucketClassProfiles, questPuzzleTypes } from './variantBuckets.js'

const sampleQuest = {
  scenes: [
    { id: 's1', title: 'פתיחה' },
    { id: 's2', title: 'שאלה', puzzle: { type: 'multipleChoice' } },
    { id: 's3', title: 'זיכרון', puzzle: { type: 'memory' } },
    { id: 's4', title: 'פאזל', puzzle: { type: 'slidingPuzzle' } },
  ],
} as unknown as GameData

describe('variantBuckets — קיבוץ פרופילי כיתה לייצוא מהיר', () => {
  it('מזהה רק את סוגי האתגרים שבשיעור ומנרמל slidingPuzzle ל-tileSwap', () => {
    expect(questPuzzleTypes(sampleQuest)).toEqual(['memory', 'multipleChoice', 'tileSwap'])
  })

  it('מקבץ תלמידים זהים בשיעור הנוכחי גם אם רמתם בסוגי אתגרים אחרים שונה', () => {
    const plan = bucketClassProfiles(
      [
        { studentId: 's1', levels: { textLevel: 8, moralLevel: 8, perPuzzleLevel: { multipleChoice: 6, memory: 5, tileSwap: 4, hangman: 2 } } },
        { studentId: 's2', levels: { textLevel: 8, moralLevel: 8, perPuzzleLevel: { multipleChoice: 6, memory: 5, tileSwap: 4, hangman: 10 } } },
        { studentId: 's3', levels: { textLevel: 8, moralLevel: 8, perPuzzleLevel: { multipleChoice: 6, memory: 5, tileSwap: 4, wordSearch: 9 } } },
        { studentId: 's4', levels: { textLevel: 5, moralLevel: 5, perPuzzleLevel: { multipleChoice: 4, memory: 4, tileSwap: 4 } } },
      ],
      sampleQuest,
    )
    expect(plan.totalStudents).toBe(4)
    expect(plan.uniqueBuckets).toBe(2)
    expect(plan.savedPercent).toBe(50)
    /* דלי גדול יותר מדורג ראשון */
    expect(plan.buckets[0].studentIds).toEqual(['s1', 's2', 's3'])
    expect(plan.buckets[1].studentIds).toEqual(['s4'])
  })
})
