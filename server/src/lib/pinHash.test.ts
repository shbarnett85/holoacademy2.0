import { describe, it, expect } from 'vitest'
import { hashPin, isHashedPin, verifyPin } from './pinHash.js'

describe('pinHash: גיבוב ואימות PIN תלמידים', () => {
  it('מגבב עם salt אקראי (אותו PIN מייצר שני hashes שונים) ומאמת בהצלחה', () => {
    const h1 = hashPin('4821')
    const h2 = hashPin('4821')
    expect(isHashedPin(h1)).toBe(true)
    expect(h1).not.toBe(h2)
    expect(h1).not.toContain('4821')
    expect(verifyPin('4821', h1)).toBe(true)
    expect(verifyPin('4821', h2)).toBe(true)
    expect(verifyPin('0000', h1)).toBe(false)
  })

  it('שומר על תאימות לאחור ל-PIN גלוי ישן עד שדרוג אוטומטי', () => {
    expect(isHashedPin('1234')).toBe(false)
    expect(verifyPin('1234', '1234')).toBe(true)
    expect(verifyPin('1235', '1234')).toBe(false)
  })

  it('דוחה קלט ריק או null', () => {
    expect(verifyPin('', hashPin('1234'))).toBe(false)
    expect(verifyPin('1234', null)).toBe(false)
    expect(verifyPin('1234', 'scrypt$bad')).toBe(false)
  })
})
