import { describe, expect, it } from 'vitest'
import { isStudentRoute, normalizePixelId } from './metaPixel'

describe('metaPixel helpers', () => {
  it('validates numeric pixel IDs and rejects invalid or injection strings', () => {
    expect(normalizePixelId('123456789012345')).toBe('123456789012345')
    expect(normalizePixelId('  9876543210  ')).toBe('9876543210')
    expect(normalizePixelId('')).toBeNull()
    expect(normalizePixelId('1234')).toBeNull()
    expect(normalizePixelId('12345<script>')).toBeNull()
    expect(normalizePixelId(undefined)).toBeNull()
  })

  it('blocks Meta Pixel on student-facing routes while allowing marketing & teacher routes', () => {
    expect(isStudentRoute('/class/ABC123')).toBe(true)
    expect(isStudentRoute('/join')).toBe(true)
    expect(isStudentRoute('/join/123456')).toBe(true)
    expect(isStudentRoute('/student')).toBe(true)
    expect(isStudentRoute('/student/home')).toBe(true)

    expect(isStudentRoute('/')).toBe(false)
    expect(isStudentRoute('/staff/signup')).toBe(false)
    expect(isStudentRoute('/billing')).toBe(false)
    expect(isStudentRoute('/creator')).toBe(false)
    expect(isStudentRoute('/play/leonardo')).toBe(false)
  })
})
