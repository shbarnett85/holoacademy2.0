import { wordSearchTargets } from '../../../src/shared/lib/wordTargets.js'
import type { GameData } from './questSchemas.js'
import { PUZZLE_TYPE_NAMES, type QuestGenerationParams } from '../prompts/questPrompt.js'
import { requestedChallenges, selectedKeys } from '../../../src/shared/lib/branchRules.js'

type Request = Pick<QuestGenerationParams, 'questLength' | 'puzzlePreferences'>

function supported(type: string) {
  return type === 'finalQuiz' || (type !== 'itemUsage' && Object.hasOwn(PUZZLE_TYPE_NAMES, type))
}

/** Reject unknown selections before reserving paid work. Disabled legacy keys are harmless. */
export function unsupportedSelection(prefs: Request['puzzlePreferences']) {
  return Object.entries(prefs?.types ?? {}).some(([type, enabled]) =>
    enabled && type !== 'itemUsage' && !supported(type))
}

/** Only new lessons, before pagination. Legacy saves can have optional or detached scenes. */
export function checkPlan(params: Request, slots: (string | undefined)[]): string | undefined {
  if (slots.length !== params.questLength)
    return `נדרשו ${params.questLength} סצנות, התקבלו ${slots.length}.`
  const prefs = params.puzzlePreferences
  if (slots.some(type => type && type !== 'none' && !supported(type)))
    return 'התוכנית מכילה סוג אתגר לא נתמך.'
  if (!prefs?.types) return
  const expected = requestedChallenges(prefs)
  if (prefs.types.finalQuiz) expected.push('finalQuiz')
  const actual = slots.filter((t): t is string => !!t && t !== 'none')
  const diff: string[] = []
  for (const type of new Set([...expected, ...actual])) {
    const wanted = expected.filter(t => t === type).length
    const got = actual.filter(t => t === type).length
    if (wanted !== got) diff.push(`${type}: נדרשו ${wanted}, התקבלו ${got}`)
  }
  if (diff.length) return 'מספר האתגרים אינו תואם לבחירה. ' + diff.join('. ')
}

export function checkNewLesson(params: Request, lesson: GameData): string | undefined {
  const { scenes, entrySceneId } = lesson
  if (scenes.some(s => !s.id.trim()) || new Set(scenes.map(s => s.id)).size !== scenes.length)
    return 'לכל סצנה נדרש מזהה נפרד שאינו ריק.'
  const issue = checkPlan(params, scenes.map(s => s.puzzle?.type))
  if (issue) return issue
  if (!selectedKeys(params.puzzlePreferences)) {
    // A connected graph can still skip a scene or loop. Follow the actual links.
    const byId = new Map(scenes.map(s => [s.id, s]))
    const seen = new Set<string>()
    let id: string | null | undefined = entrySceneId
    while (id) {
      const scene = byId.get(id)
      if (!scene || seen.has(id) || scene.choices?.length || scene.requiresItemId)
        return 'נדרש רצף ליניארי דרך כל הסצנות פעם אחת, ללא בחירות, מנעולים או לולאות.'
      seen.add(id)
      id = scene.nextSceneId
    }
    if (seen.size !== scenes.length) return 'המסלול הליניארי אינו עובר בכל הסצנות.'
  }
  for (const s of scenes) {
    const p = s.puzzle
    if (!p) continue
    if (!p.type || !supported(p.type))
      return `בסצנה "${s.title}" חסר סוג אתגר נתמך.`
    if (p.type === 'multipleChoice' || p.type === 'trueFalse') {
      const choices = p.choices ?? []
      if (p.type === 'trueFalse' && choices.length !== 2) return 'בשאלת נכון או לא נכון נדרשות שתי אפשרויות.'
      if (choices.filter(c => c.isCorrect).length !== 1)
        return `בסצנה "${s.title}" נדרשת תשובה נכונה אחת בלבד.`
      if (choices.some(c => !c.id.trim()) || new Set(choices.map(c => c.id)).size !== choices.length || !distinct(choices.map(c => c.text)))
        return `בסצנה "${s.title}" נדרשים מזהים ותשובות שונים.`
    }
    if (p.type === 'wordSearch' && wordSearchTargets(p.words ?? []).length < 3)
      return 'בתפזורת נדרשות לפחות שלוש מילים שונות בעברית שמתאימות לרשת.'
    if (p.type === 'sequenceOrder' && new Set(p.items?.map(item => item.id)).size !== p.items?.length)
      return 'לכל פריט בסידור רצף נדרש מזהה ייחודי.'
    if (p.type === 'finalQuiz') {
      const count = Math.min(10, Math.max(3, params.puzzlePreferences?.counts?.finalQuiz ?? 5))
      if (s.nextSceneId || s.choices?.length) return 'מבחן הסיכום חייב להופיע בסוף השיעור.'
      if (params.puzzlePreferences?.types?.finalQuiz && p.questions?.length !== count)
        return `נדרשות ${count} שאלות במבחן הסיכום.`
      if (p.questions?.some(q => !distinct(q.options))) return 'אפשרויות המענה במבחן חייבות להיות שונות ולא ריקות.'
    }
  }
}

export function distinct(options: string[]) {
  const values = options.map(t => t.trim().normalize('NFC').replace(/\s+/g, ' '))
  return values.length >= 2 && !values.includes('') && new Set(values).size === values.length
}
