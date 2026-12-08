import { beforeEach, describe, expect, it } from 'vitest'
import { clearStudentSession, getStudentName, getStudentToken, saveStudentSession } from './studentSession'
import { enterGuestStudent } from './guestStudent'

function memoryStorage(): Storage {
  const m = new Map<string, string>()
  return {
    get length() { return m.size },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => { m.delete(k) },
    setItem: (k, v) => { m.set(k, String(v)) },
  }
}

function makeJwt(expOffsetSec: number): string {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload = btoa(JSON.stringify({ userId: 'u1', role: 'student', exp: Math.floor(Date.now() / 1000) + expOffsetSec }))
  return `${header}.${payload}.sig`
}

describe('studentSession: שימור זהות תלמיד בין לשוניות (וואטסאפ)', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'sessionStorage', { value: memoryStorage(), configurable: true })
    Object.defineProperty(globalThis, 'localStorage', { value: memoryStorage(), configurable: true })
  })

  it('מאחזר טוקן ושם מ-localStorage בלשונית חדשה (sessionStorage ריק)', () => {
    const tok = makeJwt(3600)
    saveStudentSession(tok, 'נועה')
    /* מדמה לשונית חדשה שנפתחה מקישור וואטסאפ */
    sessionStorage.clear()
    expect(getStudentToken()).toBe(tok)
    expect(getStudentName()).toBe('נועה')
    expect(sessionStorage.getItem('holo_token')).toBe(tok)
  })

  it('מנקה אוטומטית טוקן שפג תוקפו', () => {
    const expired = makeJwt(-60)
    saveStudentSession(expired, 'יואב')
    sessionStorage.clear()
    expect(getStudentToken()).toBeNull()
    expect(localStorage.getItem('holo_token')).toBeNull()
  })

  it('מכבד מצב אורח בלשונית בלי למשוך טוקן שמור', () => {
    const tok = makeJwt(3600)
    saveStudentSession(tok, 'נועה')
    enterGuestStudent('אורחים')
    expect(getStudentToken()).toBeNull()
  })

  it('clearStudentSession מנקה גם sessionStorage וגם localStorage', () => {
    saveStudentSession(makeJwt(3600), 'דנה')
    clearStudentSession()
    expect(sessionStorage.getItem('holo_token')).toBeNull()
    expect(localStorage.getItem('holo_token')).toBeNull()
  })
})
