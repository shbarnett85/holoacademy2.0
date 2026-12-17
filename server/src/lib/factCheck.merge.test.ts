import { describe, expect, it } from 'vitest'
import { mergeFactCheckResult } from './factCheck.js'
import type { GameData } from './questSchemas.js'

describe('mergeFactCheckResult — מניעת דריסת תמונות, קריינות ועריכות מורה', () => {
  it('משמר imageUrl, audioUrl, cover ועריכות מורה מקבילות תוך החלת תיקוני fact-check', () => {
    const before = {
      entrySceneId: 's1',
      scenes: [
        { id: 's1', title: 'פתיחה', narrative: 'טקסט מקורי עם שגיאה', drHoloDialog: 'שלום' },
        { id: 's2', title: 'סצנה 2', narrative: 'טקסט שמורה ערך', drHoloDialog: 'דיאלוג ישן' },
      ],
      endingGood: { title: 'סוף', narrative: 'סיכום ישן', drHoloDialog: 'כל הכבוד' },
    } as unknown as GameData

    /* בזמן ש-factCheck רץ ברקע: נוצרו תמונה, קריינות, cover, והמורה ערך את הנרטיב של s2 */
    const fresh = {
      ...structuredClone(before),
      cover: { imageUrl: 'https://supa.co/cover.png' },
      scenes: [
        { ...before.scenes[0], imageUrl: 'https://supa.co/s1.png', audioUrl: 'https://supa.co/s1.wav' },
        { ...before.scenes[1], narrative: 'טקסט חדש שהמורה כתב ידנית', imageUrl: 'https://supa.co/s2.png' },
      ],
    } as unknown as GameData

    /* factCheck תיקן את s1.narrative, ניסה לשנות את s2.narrative, ועדכן מטא factCheck */
    const after = {
      ...structuredClone(before),
      scenes: [
        { ...before.scenes[0], narrative: 'טקסט מתוקן עובדתית' },
        { ...before.scenes[1], narrative: 'תיקון רקע על s2', drHoloDialog: 'דיאלוג מתוקן' },
      ],
      factCheck: { status: 'done', warnings: [], correctedSceneIds: ['s1'] },
    } as unknown as GameData

    const merged = mergeFactCheckResult(fresh, before, after) as unknown as {
      cover?: { imageUrl?: string }
      factCheck?: { status: string; correctedSceneIds: string[] }
      scenes: { id: string; narrative?: string; drHoloDialog?: string; imageUrl?: string; audioUrl?: string }[]
    }

    /* תמונות, אודיו ו-cover נשמרו */
    expect(merged.cover?.imageUrl).toBe('https://supa.co/cover.png')
    expect(merged.scenes[0].imageUrl).toBe('https://supa.co/s1.png')
    expect(merged.scenes[0].audioUrl).toBe('https://supa.co/s1.wav')
    expect(merged.scenes[1].imageUrl).toBe('https://supa.co/s2.png')
    /* תיקון s1 התקבל; עריכת המורה ב-s2.narrative לא נדרסה; תיקון s2.drHoloDialog (שלא נערך) כן התקבל */
    expect(merged.scenes[0].narrative).toBe('טקסט מתוקן עובדתית')
    expect(merged.scenes[1].narrative).toBe('טקסט חדש שהמורה כתב ידנית')
    expect(merged.scenes[1].drHoloDialog).toBe('דיאלוג מתוקן')
    expect(merged.factCheck?.status).toBe('done')
  })
})
