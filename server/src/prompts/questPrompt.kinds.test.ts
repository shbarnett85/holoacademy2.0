/* הרפתקה מול שיעור קלאסי, ורמה של ילדים אמיתיים: מה חייב להופיע בפרומפט ומה אסור */
import { describe, expect, it } from 'vitest'
import { CLASSIC_SYSTEM, GENERATION_SYSTEM, OPENING_FLAVORS, TEACH_FIRST_RULE, TOPIC_STORY_ALIGNMENT_RULE, buildQuestPrompt, type QuestGenerationParams } from './questPrompt.js'

const build = (questType: string, level = 10, keys = false) => {
  const p = buildQuestPrompt({
    title: 'מחזור המים', curriculum: 'התאדות ומשקעים', questLength: keys ? 8 : 5, includeDrHolo: true, questType,
    difficultySettings: { writingLevel: level, puzzleDifficulty: level },
    puzzlePreferences: { types: { multipleChoice: true, ...(keys ? { itemUsage: true } : {}) }, counts: keys ? { itemUsage: 1, multipleChoice: 2 } : {} },
  } as QuestGenerationParams)
  return { ...p, text: `${p.system}\n${p.user}` }
}

describe('שני סוגי השיעור', () => {
  it('הרפתקה: סיפור אחד, חומר מוסתר, זרע עלילה', () => {
    const { system, text } = build('adventure')
    expect(system).toBe(GENERATION_SYSTEM)
    expect(text).toContain('וחומר הלימוד מסתתר בתוכו')
    expect(text).toContain('זרע העלילה')
    expect(text).toContain(TOPIC_STORY_ALIGNMENT_RULE)
  })
  it.each([false, true])('שיעור קלאסי: בלי עלילה, זרע, שיא או שומרים (מפתחות: %s)', (keys) => {
    const { system, text } = build('tour', 10, keys)
    expect(system).toBe(CLASSIC_SYSTEM)
    expect(text).toContain('מבנה "שיעור קלאסי"')
    for (const t of ['זרע העלילה', 'ADVENTURE NARRATIVE STRUCTURE', TOPIC_STORY_ALIGNMENT_RULE, 'דמויות וחיות בכל סצנת תוכן', 'הסיפור נסגר', 'שומר שדורש']) expect(text, t).not.toContain(t)
    expect(text).not.toContain('סיור')
  })
  it('שום זרע עלילה אינו מבחן', () => {
    for (const f of OPENING_FLAVORS) expect(f).not.toMatch(/מבחן|הוכחת הבנה/)
  })
})

describe('רמה של ילדים אמיתיים', () => {
  it.each(['adventure', 'tour'])('%s: אין מילה לא מוכרת בלי הסבר, וקודם מלמדים ואז שואלים', (t) => {
    const { text } = build(t)
    expect(text).toContain('אין מילה לא מוכרת בלי הסבר')
    expect(text).toContain(TEACH_FIRST_RULE)
    expect(text).toContain('תלמיד אמיתי בשכבת ו׳')
  })
  it('כיתה ו׳ מקבלת 4 תשובות ולא 5, ומשפטים של עד 12 מילים', () => {
    const { text } = build('adventure', 10)
    expect(text).toContain('עד 12 מילים במשפט')
    expect(text).toMatch(/בדיוק 4/)
    expect(text).not.toMatch(/בדיוק 5 /)
  })
})
