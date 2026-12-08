import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

/* ── גיבוב ואימות PIN תלמידים (scrypt, מובנה ב-Node בלי תלויות חיצוניות) ────
   פורמט שמור ב-DB: "scrypt$<hexSalt>$<hexKey>".
   תאימות מלאה לאחור: תלמידים ישנים עם PIN טקסט גלוי (4 ספרות) עדיין עוברים אימות
   ומשודרגים אוטומטית ל-hash בכניסה הבאה, בלי לנעול אף כיתה. */

const PREFIX = 'scrypt$'
const KEY_LEN = 32

export function isHashedPin(stored: string | null | undefined): boolean {
  return typeof stored === 'string' && stored.startsWith(PREFIX)
}

export function hashPin(pin: string): string {
  const salt = randomBytes(16).toString('hex')
  const derived = scryptSync(String(pin).trim(), salt, KEY_LEN).toString('hex')
  return `${PREFIX}${salt}$${derived}`
}

export function verifyPin(inputPin: string, stored: string | null | undefined): boolean {
  if (!stored || typeof inputPin !== 'string') return false
  const clean = inputPin.trim()
  if (!clean) return false

  if (isHashedPin(stored)) {
    const parts = stored.split('$')
    if (parts.length !== 3) return false
    const [, salt, expectedHex] = parts
    if (!salt || !expectedHex) return false
    const expected = Buffer.from(expectedHex, 'hex')
    const actual = scryptSync(clean, salt, expected.length)
    return actual.length === expected.length && timingSafeEqual(actual, expected)
  }

  /* תאימות לאחור ל-PIN גלוי ישן (השוואה בזמן קבוע) */
  const a = Buffer.from(clean, 'utf8')
  const b = Buffer.from(String(stored).trim(), 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}
