import { describe, expect, it } from 'vitest'
import { alternateByNarration } from './quests.js'

describe('alternateByNarration — שיעור עם קריינות / בלי קריינות לסירוגין', () => {
  it('משבץ אחד עם קריינות ואחד בלי קריינות תוך שמירה על סדר העדיפות בכל קבוצה', () => {
    const items = [
      { id: 'n1', hasNarration: true, thumbUrl: '/a.jpg' },
      { id: 'n2', hasNarration: true, thumbUrl: '/b.jpg' },
      { id: 'n3', hasNarration: true, thumbUrl: '/c.jpg' },
      { id: 's1', hasNarration: false, thumbUrl: '/d.jpg' },
      { id: 's2', hasNarration: false, thumbUrl: '/e.jpg' },
      { id: 's3', hasNarration: false, thumbUrl: '/f.jpg' },
    ]
    const out = alternateByNarration(items)
    expect(out.map((q) => q.id)).toEqual(['n1', 's1', 'n2', 's2', 'n3', 's3'])
    expect(out.map((q) => q.hasNarration)).toEqual([true, false, true, false, true, false])
  })

  it('מצרף עודפים בסוף ושומר על חלוקה תקינה גם כשיש פריטים בלי תמונה', () => {
    const items = [
      { id: 's0', hasNarration: false, thumbUrl: null },
      { id: 'n1', hasNarration: true, thumbUrl: '/a.jpg' },
      { id: 'n2', hasNarration: true, thumbUrl: '/b.jpg' },
      { id: 'n3', hasNarration: true, thumbUrl: '/c.jpg' },
      { id: 's1', hasNarration: false, thumbUrl: '/d.jpg' },
    ]
    const out = alternateByNarration(items)
    expect(out.map((q) => q.id)).toEqual(['n1', 's1', 'n2', 'n3', 's0'])
  })
})
