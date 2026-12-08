import { describe, it, expect } from 'vitest'
import { generateJoinCode, isValidJoinCode, normalizeJoinCode } from './liveRooms.js'
import { extractSourceSchema, parseExtractedSource } from './ai.js'

describe('liveRooms: קודי הצטרפות מהירים', () => {
  it('מנקה מקפים ורווחים ומאמת 6 ספרות', () => {
    expect(normalizeJoinCode(' 482-915 ')).toBe('482915')
    expect(isValidJoinCode(normalizeJoinCode('482 915'))).toBe(true)
    expect(isValidJoinCode('12345')).toBe(false)
    expect(isValidJoinCode('abcdef')).toBe(false)
  })

  it('מנפיק קוד 6 ספרות תקין', () => {
    for (let i = 0; i < 20; i++) {
      const code = generateJoinCode()
      expect(isValidJoinCode(code)).toBe(true)
    }
  })
})

describe('extract-source: חילוץ PDF וצילום ספר', () => {
  it('מאשר PDF ותמונות ודוחה סוגים לא נתמכים', () => {
    const validPdf = extractSourceSchema.safeParse({
      mimeType: 'application/pdf',
      dataBase64: 'A'.repeat(64),
      fileName: 'chapter1.pdf',
    })
    expect(validPdf.success).toBe(true)

    const badMime = extractSourceSchema.safeParse({
      mimeType: 'application/zip',
      dataBase64: 'A'.repeat(64),
    })
    expect(badMime.success).toBe(false)
  })

  it('מנרמל פלט חילוץ ומסנן קוד מקצוע לא תקין', () => {
    const ok = parseExtractedSource({
      title: 'מחזור המים בטבע',
      subjectCode: 'science',
      curriculum: 'התאדות, התעבות, משקעים וחלחול.',
      objectives: ['התלמיד יסביר את שלב ההתאדות', '', 'התלמיד יתאר עננים'],
    })
    expect(ok).toEqual({
      title: 'מחזור המים בטבע',
      subjectCode: 'science',
      curriculum: 'התאדות, התעבות, משקעים וחלחול.',
      objectives: ['התלמיד יסביר את שלב ההתאדות', 'התלמיד יתאר עננים'],
    })

    const badSub = parseExtractedSource({ title: 'נושא', subjectCode: 'unknown_xyz', curriculum: 'תוכן' })
    expect(badSub.subjectCode).toBeNull()
  })
})
