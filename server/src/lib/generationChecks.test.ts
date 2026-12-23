import { describe, expect, it } from 'vitest'
import { checkNewLesson, checkPlan, unsupportedSelection } from './generationChecks.js'
import { type GameData, validateGameData } from './questSchemas.js'
import { buildSkeletonPrompt, buildScenePrompt, buildClimaxPrompt } from '../prompts/questPrompt.js'
import { lessonLengthSettings } from '../../../src/shared/lib/branchRules.js'
import { extractSafetyJson, safetyCheckContent } from './contentSafety.js'
import { reviewContextBlock } from './weakConcepts.js'

const prefs = { types: { multipleChoice: true }, counts: { multipleChoice: 5 } }
const req = { questLength: 7, puzzlePreferences: prefs }
function example(mask = 31) {
  const scenes = Array.from({ length: 7 }, (_, i) => ({
    id: 's' + i, title: 'תחנה ' + i, narrative: 'הדפסה', nextSceneId: i === 6 ? null : 's' + (i+1),
    puzzle: i >= 1 && i <= 5 && (mask & (1 << (i-1))) ? {
      type: 'multipleChoice', question: 'כמה?', choices: [{ id: 'a', text: 'א', isCorrect: true }, { id: 'b', text: 'ב', isCorrect: false }],
      explanationCorrect: 'כן', explanationIncorrect: 'לא',
    } : undefined,
  }))
  const v = validateGameData({ scenes, entrySceneId: 's0' }, 0)
  if (!v.ok) throw Error(v.reason)
  return v.data
}

describe('new lesson acceptance (separate from legacy reading)', () => {
  it('checks all 32 omissions at planning and assembly, even with valid navigation', () => {
    for (let mask = 0; mask < 32; mask++) {
      const data = example(mask)
      expect(!checkPlan(req, data.scenes.map(s => s.puzzle?.type ?? 'none'))).toBe(mask === 31)
      expect(!checkNewLesson(req, data)).toBe(mask === 31)
    }
  })
  it('rejects extra pages, substituted puzzle types, ambiguous answers and loops', () => {
    expect(checkNewLesson({ ...req, questLength: 5 }, example())).toBeTruthy()
    const gd = example()
    gd.scenes[1].puzzle!.type = 'trueFalse'
    expect(checkNewLesson(req, gd)).toContain('trueFalse')
    const bad = example()
    const choices = bad.scenes[2].puzzle!.choices!
    choices[1].isCorrect = true
    expect(checkNewLesson(req, bad)).toContain('אחת')
    choices[1].isCorrect = false
    choices[1].text = ' א '
    expect(checkNewLesson(req, bad)).toContain('שונים')
    const cycle = example()
    cycle.scenes[6].nextSceneId = 's0'
    expect(checkNewLesson(req, cycle)).toContain('לולאות')
  })
  it('counts a final quiz once but checks its question count', () => {
    const quiz = { types: { finalQuiz: true }, counts: { finalQuiz: 4 } }
    const rq = { questLength: 7, puzzlePreferences: quiz }
    const gd = example(0)
    const question = { question: 'q', options: ['a','b'], correctIndex: 0 }
    gd.scenes[6].puzzle = { type: 'finalQuiz', question: 'quiz', questions: Array(3).fill(question) }
    expect(checkNewLesson(rq, gd)).toContain('4')
    gd.scenes[6].puzzle.questions!.push(question)
    expect(checkNewLesson(rq, gd)).toBeUndefined()
    expect(lessonLengthSettings(4, prefs).value).toBe(6)
    expect(lessonLengthSettings(4, { types: { ...prefs.types, ...quiz.types }, counts: { ...prefs.counts, ...quiz.counts } }).value).toBe(7)
  })
  it('passes the learning objective and review context through every parallel prompt', () => {
    const params = { ...req, title: 'תרגול', curriculum: 'אנגלית', objectives: [{ id: 'obj_1', text: 'OBJECTIVE_MARKER' }], reviewContext: 'REVIEW_MARKER' }
    const scenes = example().scenes.map(s => ({ ...s, puzzleType: s.puzzle?.type ?? 'none', characters: '', role: '', beat: '' }))
    const skel = { scenes, isHistorical: false, mission: 'review', endingGood: 'yes', endingBad: 'no' }
    for (const prompt of [buildSkeletonPrompt(params), ...scenes.slice(0,-1).map((_, i) => buildScenePrompt(params, skel, i)), buildClimaxPrompt(params, skel, [])]) {
      expect(prompt).toContain('OBJECTIVE_MARKER')
      expect(prompt).toContain('REVIEW_MARKER')
    }
  })
  it('does not turn a misconception into an invented rate and retains zero', () => {
    const r = reviewContextBlock('lesson', [{ text: 'A', details: [] }, { text: 'B', details: [], successRate: 0 }])
    expect(r).not.toContain('40%')
    expect(r).toContain('0%')
    expect(r.match(/הצלחה כיתתית/g)).toHaveLength(1)
  })
  it('requires explicit boolean decisions and collects student-facing content', () => {
    for (const s of ['{}','{"blocked":"false"}','{"blocked":null}']) expect(() => extractSafetyJson(s)).toThrow()
    expect(extractSafetyJson('{"blocked":false}\nOK').blocked).toBe(false)
    const gd = { scenes: [{ title: 'one', puzzle: { sentence: 'sentence1', items: [{ text: 'sequence1' }], wordBank: ['bank1'], words: ['word1'], questions: [{ explanationCorrect: 'good1', explanationIncorrect: 'wrong1' }] } }] } as unknown as GameData
    for (const token of ['sentence1','sequence1','bank1','word1','good1','wrong1']) expect(safetyCheckContent(gd)).toContain(token)
  })
})

it('rejects word searches with fewer than three playable targets', () => {
  const r = { questLength: 7, puzzlePreferences: { types: { wordSearch: true } } }
  for (const words of [['ילד','יֶלֶד','בית'], ['cat','dog','bird'], ['  ','גשם','ענן']]) {
    const gd = example(0)
    gd.scenes[1].puzzle = { type: 'wordSearch', question: 'מצאו', words }
    expect(checkNewLesson(r, gd)).toContain('תפזורת')
  }
})

it('stops unsupported requests and plans before generating scene text', () => {
  expect(unsupportedSelection({ types: { missing: true } })).toBe(true)
  expect(unsupportedSelection({ types: { itemUsage: true, finalQuiz: true, missing: false } })).toBe(false)
  expect(unsupportedSelection(undefined)).toBe(false)
  expect(checkPlan({ questLength: 3 }, ['none', 'missing', 'none'])).toBeTruthy()
  expect(checkPlan({ questLength: 3 }, ['none', 'multipleChoice', 'none'])).toBeUndefined()
  const gd = example()
  gd.scenes[6].id = ' '
  gd.scenes[5].nextSceneId = ' '
  expect(checkNewLesson(req, gd)).toContain('מזהה')
})
