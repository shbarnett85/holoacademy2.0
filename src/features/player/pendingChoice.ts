import type { Puzzle } from './useGameEngine'

// Local to the existing resume snapshot. No question text or answer key is persisted.
export type PendingChoice = { sceneId: string; optionId: string; version: number }

// A content change invalidates the pending choice. Display order alone does not.
export function choiceVersion(puzzle: Puzzle): number {
  const options = puzzle.choices?.map(c => JSON.stringify([c.id, c.text, c.isCorrect])).sort()
  const content = JSON.stringify([puzzle.type, puzzle.question, options])
  let value = 0
  for (let i = 0; i < content.length; i++) value = (Math.imul(value, 31) + content.charCodeAt(i)) | 0
  return value
}

export function pendingOption(saved: PendingChoice | undefined, sceneId: string, puzzle: Puzzle) {
  if (!saved || saved.sceneId !== sceneId || saved.version !== choiceVersion(puzzle)) return null
  return puzzle.choices?.some(c => c.id === saved.optionId && !c.isCorrect) ? saved.optionId : null
}
