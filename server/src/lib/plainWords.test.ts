/* קריאת השיעור "בעיניים של תלמיד": מה מתקבל, מה נדחה, ושהתשובות לא נוגעים בהן */
import { describe, expect, it } from 'vitest'
import type { GameData } from './questSchemas.js'
import { buildPlainWordsPrompt, fixHardWords } from './plainWords.js'

const lesson = (): GameData => ({
  scenes: [
    { id: 'a', title: 'הכנסת', narrative: 'הקואליציה הצביעה בעד החוק.', nextSceneId: 'b' },
    {
      id: 'b', title: 'ההצבעה', narrative: 'רוב חברי הכנסת הרימו יד.',
      puzzle: {
        type: 'trueFalse', question: 'רוב הקולות קובע אם החוק עובר.',
        choices: [{ id: 't', text: 'נכון', isCorrect: true }, { id: 'f', text: 'לא נכון', isCorrect: false }],
        explanationCorrect: 'נכון! כשהרוב בעד, החוק עובר.', explanationIncorrect: 'זה נכון. כשהרוב בעד, החוק עובר.',
      },
    },
    { id: 'c', title: 'המילה', narrative: 'מה למדנו?', puzzle: { type: 'hangman', question: 'הבית של חברי הכנסת', answer: 'משכן' } },
  ],
  entrySceneId: 'a',
}) as unknown as GameData
const reply = (changes: Record<string, string>, left: string[] = []) => async () => JSON.stringify({ changes, left })

describe('fixHardWords', () => {
  it('מילה קשה מקבלת הסבר בעמוד, ומה שנשאר חוזר כאזהרה', async () => {
    const gd = lesson()
    const next = 'הקואליציה, כלומר המפלגות שעובדות יחד בממשלה, הצביעה בעד החוק.'
    const r = await fixHardWords(gd, { level: 10, call: reply({ 's:a:narrative': next }, ['המילה "משכן" לא הוסברה']) })
    expect(gd.scenes[0].narrative).toBe(next)
    expect(r).toEqual({ changed: 1, rejected: 0, left: ['המילה "משכן" לא הוסברה'], failed: false })
  })
  it('תשובות לא נערכות, וגם לא מפתח שלא קיים', async () => {
    const gd = lesson()
    const before = JSON.stringify(gd)
    const r = await fixHardWords(gd, { level: 10, call: reply({ 's:b:opt:t': 'לא נכון', 's:zz:narrative': 'טקסט' }) })
    expect(JSON.stringify(gd)).toBe(before)
    expect(r.rejected).toBe(2)
  })
  it('נדחים: טקסט ארוך בהרבה, פנייה ביחיד, ורמז שמגלה את המילה הנסתרת', async () => {
    const gd = lesson()
    const before = JSON.stringify(gd)
    const r = await fixHardWords(gd, { level: 10, call: reply({
      's:a:narrative': 'מילה '.repeat(60), 's:b:narrative': 'אתה רואה שרוב חברי הכנסת הרימו יד.', 's:c:q': 'הבית של חברי הכנסת נקרא משכן',
    }) })
    expect(JSON.stringify(gd)).toBe(before)
    expect(r.rejected).toBe(3)
  })
  it('הסבר שהפך סותר לתשובה חוזר לנוסח המקורי', async () => {
    const gd = lesson()
    const r = await fixHardWords(gd, { level: 10, call: reply({ 's:b:ec': 'לא נכון! הרוב לא קובע.', 's:b:ei': 'התשובה הנכונה היא לא נכון.', 's:a:narrative': 'המפלגות שעובדות יחד הצביעו בעד החוק.' }) })
    expect(gd.scenes[1].puzzle?.explanationCorrect).toBe('נכון! כשהרוב בעד, החוק עובר.')
    expect(gd.scenes[0].narrative).toBe('המפלגות שעובדות יחד הצביעו בעד החוק.')
    expect(r.changed).toBe(1)
  })
  it('JSON שבור מקבל ניסיון נוסף אחד, וכשל לא משנה את השיעור', async () => {
    let calls = 0
    const gd = lesson()
    const ok = await fixHardWords(gd, { level: 10, call: async () => (++calls === 1 ? 'לא JSON' : '{"changes":{},"left":[]}') })
    expect([calls, ok.failed]).toEqual([2, false])
    const before = JSON.stringify(gd)
    const bad = await fixHardWords(gd, { level: 10, call: async () => { throw new Error('רשת') } })
    expect(bad.failed).toBe(true)
    expect(JSON.stringify(gd)).toBe(before)
  })
  it('הפרומפט מציג את התשובות לקריאה, ואת השכבה', () => {
    const p = buildPlainWordsPrompt(lesson(), 11)
    expect(p).toContain('בשכבת ז׳')
    expect(p).toContain('"s:a:narrative"')
    expect(p).not.toContain('"s:b:opt:t"')
    expect(p).toContain('משכן')
  })
})
