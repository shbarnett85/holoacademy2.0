import { afterEach, describe, expect, it } from 'vitest'
import {
  _resetMetaPixelForTests,
  getMarketingConsent,
  isMarketingTrackingAllowed,
  isStudentRoute,
  normalizePixelId,
  setMarketingConsent,
} from './metaPixel'

describe('metaPixel helpers', () => {
  afterEach(() => {
    _resetMetaPixelForTests()
    if (typeof localStorage !== 'undefined') localStorage.clear()
    if (typeof sessionStorage !== 'undefined') sessionStorage.clear()
  })

  it('validates numeric pixel IDs and rejects invalid or injection strings', () => {
    expect(normalizePixelId('123456789012345')).toBe('123456789012345')
    expect(normalizePixelId('  9876543210  ')).toBe('9876543210')
    expect(normalizePixelId('')).toBeNull()
    expect(normalizePixelId('1234')).toBeNull()
    expect(normalizePixelId('12345<script>')).toBeNull()
    expect(normalizePixelId(undefined)).toBeNull()
  })

  it('blocks Meta Pixel on ALL student-facing routes including /play/:questId', () => {
    expect(isStudentRoute('/class/ABC123')).toBe(true)
    expect(isStudentRoute('/join')).toBe(true)
    expect(isStudentRoute('/join/123456')).toBe(true)
    expect(isStudentRoute('/student')).toBe(true)
    expect(isStudentRoute('/student/home')).toBe(true)
    expect(isStudentRoute('/play/leonardo')).toBe(true)
    expect(isStudentRoute('/play')).toBe(true)

    expect(isStudentRoute('/')).toBe(false)
    expect(isStudentRoute('/staff/signup')).toBe(false)
    expect(isStudentRoute('/billing')).toBe(false)
    expect(isStudentRoute('/creator')).toBe(false)
  })

  it('requires explicit opt-in consent and blocks whenever a student session exists', () => {
    if (typeof window === 'undefined') return
    expect(getMarketingConsent()).toBeNull()
    expect(isMarketingTrackingAllowed('/')).toBe(false)

    setMarketingConsent('denied')
    expect(isMarketingTrackingAllowed('/')).toBe(false)

    setMarketingConsent('granted')
    expect(isMarketingTrackingAllowed('/')).toBe(true)
    expect(isMarketingTrackingAllowed('/play/abc')).toBe(false)

    sessionStorage.setItem('holo_guest_student', '1')
    expect(isMarketingTrackingAllowed('/')).toBe(false)
    sessionStorage.removeItem('holo_guest_student')

    sessionStorage.setItem('holo_live_room_participant', JSON.stringify({
      participantId: 'p1', participantToken: 't1', roomId: 'r1', code: '123456', questId: 'q1', studentName: 'תלמיד',
    }))
    expect(isMarketingTrackingAllowed('/')).toBe(false)
  })
})
