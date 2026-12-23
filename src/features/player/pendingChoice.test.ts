import { expect, it } from 'vitest'
import { choiceVersion, pendingOption } from './pendingChoice'

const puzzle = { question: 'A?', type: 'multipleChoice', choices: [
  { id: 'a', isCorrect: false, text: 'One' }, { id: 'b', isCorrect: true, text: 'Two' },
] }
const saved = { sceneId: 'one', optionId: 'a', version: choiceVersion(puzzle) }
it('keeps the first miss across shuffling, never across an edit or a new scene', () => {
  expect(pendingOption(saved, 'one', { ...puzzle, choices: [...puzzle.choices].reverse() })).toBe('a')
  expect(pendingOption(saved, 'one', { ...puzzle, question: 'Another?' })).toBeNull()
  expect(pendingOption(saved, 'one', { ...puzzle, choices: puzzle.choices.map(c => ({ ...c, text: c.text + '!' })) })).toBeNull()
  expect(pendingOption(saved, 'two', puzzle)).toBeNull()
  expect(pendingOption(undefined, 'one', puzzle)).toBeNull()
  expect(pendingOption({ ...saved, optionId: 'b' }, 'one', puzzle)).toBeNull()
})
