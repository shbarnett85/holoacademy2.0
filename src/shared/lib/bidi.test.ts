import { describe, expect, it } from 'vitest'
import { isLtrText, splitBidiSpans } from './bidi'

describe('bidi — בידוד משפטים באנגלית בתוך ממשק RTL', () => {
  it('מזהה משפט באנגלית שלם כ-LTR כולל סימני פיסוק בסופו', () => {
    expect(isLtrText('Excuse me, where is the museum?')).toBe(true)
    expect(isLtrText('First, go ___ toward the bridge, and then turn ___ at the corner.')).toBe(true)
    expect(splitBidiSpans('Give me the museum now!')).toEqual([
      { kind: 'ltr', text: 'Give me the museum now!' },
    ])
  })

  it('מבודד משפט באנגלית המשולב בתוך הסבר או שאלה בעברית', () => {
    const parts = splitBidiSpans("על הלוח כתוב: 'The train leaves at ten in the morning.' האם המשפט נכון?")
    expect(parts).toEqual([
      { kind: 'text', text: "על הלוח כתוב: '" },
      { kind: 'ltr', text: 'The train leaves at ten in the morning.' },
      { kind: 'text', text: "' האם המשפט נכון?" },
    ])
  })

  it('מבודד שאלה באנגלית בתוך משפט הסבר בעברית עם סימן שאלה בסופה', () => {
    const parts = splitBidiSpans('התשובה הנכונה היא Excuse me, where is the museum? כי תמיד פותחים בנימוס.')
    expect(parts).toEqual([
      { kind: 'text', text: 'התשובה הנכונה היא ' },
      { kind: 'ltr', text: 'Excuse me, where is the museum?' },
      { kind: 'text', text: ' כי תמיד פותחים בנימוס.' },
    ])
  })

  it('לא משנה עברית רגילה או ערבית', () => {
    expect(isLtrText('התשובה הנכונה היא 90 שקלים.')).toBe(false)
    expect(splitBidiSpans('התשובה הנכונה היא 90 שקלים.')).toEqual([
      { kind: 'text', text: 'התשובה הנכונה היא 90 שקלים.' },
    ])
    expect(splitBidiSpans('בערבית אומרים مرحبا לשלום.')).toEqual([
      { kind: 'text', text: 'בערבית אומרים مرحبا לשלום.' },
    ])
  })
})
