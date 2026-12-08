import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { SUBJECTS, legacySubjectToCode, LEGACY_SUBJECT_MAP, isSubjectCode, subjectName, OTHER_SUBJECT_CODE, OTHER_SUBJECT_LABEL, MAX_LESSON_SUBJECTS } from '../../../src/shared/lib/subjects.js'

const migration = readFileSync(resolve(__dirname, '../../migrations/analytics_foundations.sql'), 'utf8')

describe('רשימת המקצועות — מקור יחיד', () => {
  it('16 מקצועות (כולל מחשבים ואחר/שונה), קודים ייחודיים, עד 3 מקצועות במקביל', () => {
    expect(SUBJECTS).toHaveLength(16)
    expect(new Set(SUBJECTS.map((s) => s.code)).size).toBe(16)
    expect(SUBJECTS.some((s) => s.code === 'computers' && s.nameHe === 'מחשבים')).toBe(true)
    expect(MAX_LESSON_SUBJECTS).toBe(3)
  })
  it('זהה לשורות ה-seed שבמיגרציה (קוד + שם + סדר)', () => {
    SUBJECTS.forEach((s, i) => {
      expect(migration).toContain(`('${s.code}'`)
      expect(migration).toContain(`'${s.nameHe}'`)
      expect(migration).toMatch(new RegExp(`\\('${s.code}',\\s+'[^']+',\\s+${i + 1}\\)`))
    })
  })
  it('מיפוי המחרוזות ההיסטוריות זהה לטבלת subject_legacy_map במיגרציה', () => {
    for (const [legacy, code] of Object.entries(LEGACY_SUBJECT_MAP)) {
      expect(migration).toContain(`('${legacy}', '${code}')`)
    }
  })
})

describe('מיפוי מחרוזות היסטוריות', () => {
  it('מחרוזות מוכרות ממופות (כולל מחשבים)', () => {
    expect(legacySubjectToCode('מדעים')).toBe('science')
    expect(legacySubjectToCode('תנ״ך')).toBe('bible')
    expect(legacySubjectToCode('תנ"ך')).toBe('bible')
    expect(legacySubjectToCode('  חינוך גופני ')).toBe('pe')
    expect(legacySubjectToCode('מחשבים')).toBe('computers')
  })
  it('מחרוזת לא מוכרת, ריקה או "לא סווג" → other ("אחר/שונה")', () => {
    expect(legacySubjectToCode('פיזיקה')).toBe(OTHER_SUBJECT_CODE)
    expect(legacySubjectToCode('')).toBe(OTHER_SUBJECT_CODE)
    expect(legacySubjectToCode(null)).toBe(OTHER_SUBJECT_CODE)
    expect(legacySubjectToCode('לא סווג')).toBe(OTHER_SUBJECT_CODE)
  })
  it('subjectName / isSubjectCode', () => {
    expect(isSubjectCode('math')).toBe(true)
    expect(isSubjectCode('computers')).toBe(true)
    expect(isSubjectCode('physics')).toBe(false)
    expect(subjectName('math')).toBe('מתמטיקה')
    expect(subjectName('computers')).toBe('מחשבים')
    expect(subjectName(null)).toBe(OTHER_SUBJECT_LABEL)
  })
})
