import { describe, expect, it } from 'vitest'
import { holoClipFor, holoStillFor, lessonHasNarration, resolveHoloAnimation } from './drHoloClips'

describe('drHoloClips — אנימציות דיבור רק בשיעור עם קריינות', () => {
  it('בשיעור ללא קריינות (או כברירת מחדל) לעולם לא מוחזרת אנימציית דיבור', () => {
    expect(resolveHoloAnimation('neutral')).toBe('idle')
    expect(resolveHoloAnimation('neutral', undefined, false)).toBe('idle')
    expect(resolveHoloAnimation('neutral', 'welcome', false)).toBe('idle')
    expect(holoClipFor('neutral', undefined, false)).toBe('/dr-holo/v2/idle.mp4')
    expect(holoStillFor('neutral', undefined, false)).toBe('/dr-holo/v2/idle.webp')
  })

  it('בשיעור עם קריינות מותרת אנימציית הדיבור welcome', () => {
    expect(resolveHoloAnimation('neutral', undefined, true)).toBe('welcome')
    expect(resolveHoloAnimation('neutral', 'welcome', true)).toBe('welcome')
    expect(holoClipFor('neutral', undefined, true)).toBe('/dr-holo/v2/welcome.mp4')
    expect(holoStillFor('neutral', undefined, true)).toBe('/dr-holo/v2/welcome.webp')
  })

  it('מצבי רוח ללא דיבור נשמרים בשני המצבים', () => {
    expect(resolveHoloAnimation('happy', undefined, false)).toBe('happy')
    expect(resolveHoloAnimation('happy', undefined, true)).toBe('happy')
    expect(resolveHoloAnimation('sad', undefined, false)).toBe('sad')
    expect(resolveHoloAnimation('celebrating', undefined, false)).toBe('celebrating')
    expect(resolveHoloAnimation('scared', undefined, false)).toBe('scared')
  })

  it('lessonHasNarration מזהה שיעור עם קריינות בסצנה או בסיום', () => {
    expect(lessonHasNarration({ scenes: [{}, {}] })).toBe(false)
    expect(lessonHasNarration({ scenes: [{ audioUrl: '/tts/1.mp3' }] })).toBe(true)
    expect(lessonHasNarration({ scenes: [{}], endingGood: { audioUrl: '/tts/end.mp3' } })).toBe(true)
    expect(lessonHasNarration({ scenes: [{}], endingBad: { audioUrl: '/tts/bad.mp3' } })).toBe(true)
  })
})
