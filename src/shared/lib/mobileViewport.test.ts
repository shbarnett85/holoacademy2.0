import { describe, expect, it } from 'vitest'
import { computeViewportPlan, DESKTOP_TARGET_WIDTH, isMobileTouchEnv, shouldSkipLandscapeUpdate } from './mobileViewport'

describe('mobileViewport', () => {
  it('leaves desktop monitors and Windows touch laptops untouched', () => {
    expect(isMobileTouchEnv({ screenWidth: 1920, screenHeight: 1080, usableWidth: 1920, isPortrait: false, isCoarsePointer: false })).toBe(false)
    expect(isMobileTouchEnv({ screenWidth: 1440, screenHeight: 900, usableWidth: 1440, isPortrait: true, isCoarsePointer: false })).toBe(false)
    expect(computeViewportPlan({ screenWidth: 1920, screenHeight: 1080, usableWidth: 1920, isPortrait: false, isCoarsePointer: false }).mode).toBe('desktop')
  })

  it('activates mobile-portrait RotateGate on phones held vertically', () => {
    const plan = computeViewportPlan({ screenWidth: 390, screenHeight: 844, usableWidth: 390, isPortrait: true, isCoarsePointer: true })
    expect(plan.mode).toBe('mobile-portrait')
    expect(plan.content).toContain('width=device-width')
  })

  it('fits strictly inside Android usable browser width (never overflows past nav bar/cutout)', () => {
    /* Android phone 915x412 physical, but usable Chrome window is only 820px wide due to nav bar + camera cutout */
    const android = computeViewportPlan({ screenWidth: 915, screenHeight: 412, usableWidth: 820, isPortrait: false, isCoarsePointer: true })
    expect(android.mode).toBe('mobile-landscape')
    expect(android.targetWidth).toBe(DESKTOP_TARGET_WIDTH)
    /* rendered width must NEVER exceed usableWidth (820px) */
    expect((android.targetWidth ?? 0) * (android.scale ?? 1)).toBeLessThanOrEqual(820)
    expect(android.content).not.toContain('viewport-fit=cover')
    expect(android.content).toContain('minimum-scale=0.25')
  })

  it('produces identical target width on iOS (unswapped screen) and Android landscape', () => {
    const iosLandscape = computeViewportPlan({ screenWidth: 390, screenHeight: 844, usableWidth: 844, isPortrait: false, isCoarsePointer: true })
    const androidLandscape = computeViewportPlan({ screenWidth: 844, screenHeight: 390, usableWidth: 844, isPortrait: false, isCoarsePointer: true })
    expect(iosLandscape).toEqual(androidLandscape)
    expect(iosLandscape.targetWidth).toBe(1280)
    expect(iosLandscape.scale).toBe(0.659)
  })

  it('scales compact tablets in landscape up to full 1280px desktop width', () => {
    const ipad = computeViewportPlan({ screenWidth: 1024, screenHeight: 768, usableWidth: 1024, isPortrait: false, isCoarsePointer: true })
    expect(ipad.mode).toBe('mobile-landscape')
    expect(ipad.targetWidth).toBe(1280)
    expect(ipad.scale).toBe(0.8)
  })

  it('ignores subpixel/1-10px visualViewport jitter in landscape to prevent Android resize flicker loops', () => {
    expect(shouldSkipLandscapeUpdate('mobile-landscape', 'mobile-landscape', 820, 819)).toBe(true)
    expect(shouldSkipLandscapeUpdate('mobile-landscape', 'mobile-landscape', 820, 825)).toBe(true)
    expect(shouldSkipLandscapeUpdate('mobile-landscape', 'mobile-landscape', 820, 910)).toBe(false)
    expect(shouldSkipLandscapeUpdate('mobile-portrait', 'mobile-landscape', null, 820)).toBe(false)
    expect(shouldSkipLandscapeUpdate('mobile-landscape', 'mobile-portrait', 820, 390)).toBe(false)
  })
})
