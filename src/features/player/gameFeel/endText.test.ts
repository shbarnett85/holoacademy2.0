import { describe, expect, it } from 'vitest'
import { END_TEXT } from './text'

/* שיעור קלאסי הוא שיעור בלי סיפור: אף ניסוח שלו במסך הסיום לא מדבר על סיפור או פרק */
describe('ניסוחי הסיום של שיעור קלאסי', () => {
  it('בלי "סיפור", "פרק" או "סיור"', () => {
    for (const t of Object.values(END_TEXT.classic)) expect(t).not.toMatch(/סיפור|פרק|סיור/)
  })
  it('כל ניסוח מחליף ניסוח קיים של הרפתקה', () => {
    const story = END_TEXT as unknown as Record<string, unknown>
    for (const k of Object.keys(END_TEXT.classic)) expect(typeof story[k], k).toBe('string')
  })
})
