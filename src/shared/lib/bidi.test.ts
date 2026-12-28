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

describe('bidi — תרגילים במתמטיקה מוצגים משמאל לימין', () => {
  const ltr = (t: string) => {
    const parts = splitBidiSpans(t)
    expect(parts.map((p) => p.text).join('')).toBe(t) /* הטקסט עצמו לא משתנה */
    return parts.filter((p) => p.kind === 'ltr').map((p) => p.text)
  }

  it.each([
    ["נועה שואלת: 'כמה שווה 3 + 4 × 2, לפי סדר פעולות החשבון?'", ['3 + 4 × 2']],
    ["יוסי שואל: 'כמה שווה 2 × (5 + 3) − 4 בשקלים?'", ['2 × (5 + 3) − 4']],
    ['(5 + 2) × 3', ['(5 + 2) × 3']],
    ['20 − 4 × 2', ['20 − 4 × 2']],
    ['כפל קודם לחיבור: 4 × 2 = 8 ואז 3 + 8 = 11. מי שחישב', ['4 × 2 = 8', '3 + 8 = 11']],
    ['השינוי הוא 160 שקלים. 160 ÷ 640 = 0.25, כלומר 25%', ['160 ÷ 640 = 0.25']],
    ['100 שקלים: +25% = 125, ואז −25% מ-125 = 93.75 שקלים.', ['+25% = 125', '−25%']],
    ['2/6 גדול יותר מ-5/6. בדקו: 1/2 + 1/3 = 5/6', ['1/2 + 1/3 = 5/6']],
    ['המשוואה x² + 4 = 0 היא משוואה ממעלה שנייה', ['x² + 4 = 0']],
    ['תחשבו על ax² + bx + c = 0 כמו מתכון', ['ax² + bx + c = 0']],
    ['כשמפרקים x² - 7x + 10, מחפשים שני מספרים', ['x² - 7x + 10']],
    ['שתי נקודות: B=(3, 7) ו-C=(3, −7). מה ההבדל?', ['B=(3, 7)', 'C=(3, −7)']],
    ['הנקודה (3, −2) אומרת', ['(3, −2)']],
    ['הטמפרטורה ירדה ל -5 מעלות', ['-5']],
    ['כמה הם 8 : 2 + 1?', ['8 : 2 + 1']],
    ['פתרו: 3 + ___ = 7', ['3 + ___ = 7']],
    ['3 × 4 = ?', ['3 × 4 = ?']],
    ['לוחשת: אם נחשב 5 + 2 × (10 − 4)?', ['5 + 2 × (10 − 4)']],
    ['מחלקים ב-10: 200 ÷ 10 = 20', ['200 ÷ 10 = 20']],
    ['25% מ-80 = 80÷4 = 20', ['80÷4 = 20']],
    ['השלימו (כלומר 3 + 4 = 7) והמשיכו', ['3 + 4 = 7']],
    ['חשבו 3x4 וגם 2(5+3)=16', ['3x4', '2(5+3)=16']],
    ['5 > 3 וגם √16 = 4', ['5 > 3', '√16 = 4']],
    ['הַשֶּׁבֶר 3 + 4 שָׁוֶה', ['3 + 4']],
  ])('%s', (text, expected) => { expect(ltr(text)).toEqual(expected) })

  it.each([
    'מלחמת העולם השנייה (1939-1945) הסתיימה', 'המלחמה (431–404 לפנה״ס)', 'בשעה 6:30 בבוקר', 'ב-12/5/2024 יצאנו',
    'קיבלתי רק 1/6 ואתה קיבלת 3/6!', 'ל-10 שבטים ו-20 כפרים', 'התשובה היא 90 שקלים, נכון?', 'בשנים 1914, 1939 ו-1948',
    'רמת ה-pH היא 7.35–7.45', 'יש 25% הנחה', 'נכון? 3 ילדים', '', '?', '5 שקלים × 3 = 15 שקלים', '35% מ-240 = 84', '80 חלקי 4 = 20',
  ])('לא נוגע בטקסט רגיל: %s', (text) => { expect(ltr(text)).toEqual([]) })

  it('תרגיל בתוך משפט באנגלית נשאר חלק מהמשפט', () => {
    expect(ltr('He has 3 + 4 apples.')).toEqual(['He has 3 + 4 apples.'])
  })
  it('טקסט ארוך מאוד מפוענח מהר (בלי backtracking)', () => {
    const t = performance.now()
    for (const s of ['1 '.repeat(4000), '('.repeat(4000), '1+'.repeat(4000), '1,'.repeat(4000), '1/'.repeat(4000)]) splitBidiSpans(s)
    expect(performance.now() - t).toBeLessThan(1500)
  })
})
