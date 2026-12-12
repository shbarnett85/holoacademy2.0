import { describe, expect, it } from 'vitest'
import { computeViewportPlan, desktopViewportWidth, isMobileTouchEnv } from './mobileViewport'

describe('mobileViewport', () => {
  it('leaves desktop monitors and Windows touch laptops untouched', () => {
    expect(isMobileTouchEnv({ screenWidth: 1920, screenHeight: 1080, isPortrait: false, isCoarsePointer: false })).toBe(false)
    expect(isMobileTouchEnv({ screenWidth: 1440, screenHeight: 900, isPortrait: true, isCoarsePointer: false })).toBe(false)
    expect(computeViewportPlan({ screenWidth: 1920, screenHeight: 1080, isPortrait: false, isCoarsePointer: false }).mode).toBe('desktop')
  })

  it('activates mobile-portrait RotateGate on phones held vertically', () => {
    const plan = computeViewportPlan({ screenWidth: 390, screenHeight: 844, isPortrait: true, isCoarsePointer: true })
    expect(plan.mode).toBe('mobile-portrait')
    expect(plan.content).toContain('width=device-width')
  })

  it('computes a scaled-down desktop viewport on phones held horizontally (iOS & Android)', () => {
    /* iOS keeps screenWidth=390, screenHeight=844 even in landscape; Android swaps to 844x390 */
    const iosLandscape = computeViewportPlan({ screenWidth: 390, screenHeight: 844, isPortrait: false, isCoarsePointer: true })
    const androidLandscape = computeViewportPlan({ screenWidth: 844, screenHeight: 390, isPortrait: false, isCoarsePointer: true })

    expect(iosLandscape).toEqual(androidLandscape)
    expect(iosLandscape.mode).toBe('mobile-landscape')
    expect(iosLandscape.targetWidth).toBeGreaterThanOrEqual(1280)
    expect(iosLandscape.scale).toBeCloseTo(844 / (iosLandscape.targetWidth ?? 1), 2)
    /* גובה אפקטיבי >= 695px כך שכל מסך הבית והשיעורים נכנסים בלי חיתוך */
    const effectiveHeight = (iosLandscape.targetWidth ?? 1280) * (390 / 844)
    expect(effectiveHeight).toBeGreaterThanOrEqual(695)
    expect(iosLandscape.content).toContain(`width=${iosLandscape.targetWidth}`)
  })

  it('scales compact tablets in landscape up to full 1280px desktop width', () => {
    const ipad = computeViewportPlan({ screenWidth: 1024, screenHeight: 768, isPortrait: false, isCoarsePointer: true })
    expect(ipad.mode).toBe('mobile-landscape')
    expect(ipad.targetWidth).toBe(1280)
    expect(ipad.scale).toBe(0.8)
  })

  it('caps virtual desktop width cleanly on ultra-wide phones', () => {
    expect(desktopViewportWidth(932, 430)).toBeLessThanOrEqual(1600)
    expect(desktopViewportWidth(667, 375)).toBe(1280)
  })
})
