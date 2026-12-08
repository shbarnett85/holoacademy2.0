import { describe, expect, it } from 'vitest'
import { validateHubStructure } from './hubValidation.js'

describe('validateHubStructure — 1:1 keys-to-doors rule', () => {
  it('מאשר קווסט תקין עם מפתח 1 ודלת 1', () => {
    const res = validateHubStructure(
      {
        entrySceneId: 'lab',
        scenes: [
          { id: 'lab', title: 'מעבדה', nextSceneId: 'hub' },
          {
            id: 'hub',
            title: 'הכיכר',
            choices: [
              { id: 'c1', text: 'למסלול 1', nextSceneId: 'p1' },
              { id: 'c2', text: 'לדלת 1', nextSceneId: 'door1' },
            ],
          },
          { id: 'p1', title: 'סדנה', collectableItem: { id: 'k1', name: 'מפתח 1' }, nextSceneId: 'hub' },
          {
            id: 'door1',
            title: 'שער 1',
            choices: [
              { id: 'u1', text: 'פתח שער 1', requiredItemIds: ['k1'], nextSceneId: 'climax' },
              { id: 'b1', text: 'חזרה', nextSceneId: 'hub' },
            ],
          },
          { id: 'climax', title: 'שיא' },
        ],
      },
      1,
    )
    expect(res.ok).toBe(true)
    expect(res.errors).toEqual([])
  })

  it('מאשר קווסט תקין עם 2 מפתחות ו-2 דלתות (מפתח אחד בכל דלת)', () => {
    const res = validateHubStructure(
      {
        entrySceneId: 'lab',
        scenes: [
          { id: 'lab', title: 'מעבדה', nextSceneId: 'hub' },
          {
            id: 'hub',
            title: 'האגורה',
            choices: [
              { id: 'c1', text: 'לסוקרטס', nextSceneId: 'p1' },
              { id: 'c2', text: 'לדלת הארכיון', nextSceneId: 'door1' },
              { id: 'c3', text: 'לשער האקרופוליס', nextSceneId: 'door2' },
            ],
          },
          { id: 'p1', title: 'סוקרטס', collectableItem: { id: 'k1', name: 'מגילה' }, nextSceneId: 'hub' },
          {
            id: 'door1',
            title: 'דלת הארכיון',
            choices: [
              { id: 'u1', text: 'כניסה לארכיון', requiredItemIds: ['k1'], nextSceneId: 'p2' },
              { id: 'b1', text: 'חזרה', nextSceneId: 'hub' },
            ],
          },
          { id: 'p2', title: 'חדר הארכיון', collectableItem: { id: 'k2', name: 'אסימון' }, nextSceneId: 'hub' },
          {
            id: 'door2',
            title: 'שער האקרופוליס',
            choices: [
              { id: 'u2', text: 'כניסה לאקרופוליס', requiredItemIds: ['k2'], nextSceneId: 'climax' },
              { id: 'b2', text: 'חזרה', nextSceneId: 'hub' },
            ],
          },
          { id: 'climax', title: 'אולם המועצה' },
        ],
      },
      2,
    )
    expect(res.ok).toBe(true)
    expect(res.errors).toEqual([])
  })

  it('פוסל דלת שדורשת יותר ממפתח אחד (המבנה הישן של 2 מפתחות בדלת אחת)', () => {
    const res = validateHubStructure(
      {
        entrySceneId: 'lab',
        scenes: [
          { id: 'lab', title: 'מעבדה', nextSceneId: 'hub' },
          {
            id: 'hub',
            title: 'צומת',
            choices: [
              { id: 'c1', text: 'מסלול 1', nextSceneId: 'p1' },
              { id: 'c2', text: 'מסלול 2', nextSceneId: 'p2' },
              { id: 'c3', text: 'שער', nextSceneId: 'door' },
            ],
          },
          { id: 'p1', title: 'חדר 1', collectableItem: { id: 'k1', name: 'מפתח 1' }, nextSceneId: 'hub' },
          { id: 'p2', title: 'חדר 2', collectableItem: { id: 'k2', name: 'מפתח 2' }, nextSceneId: 'hub' },
          {
            id: 'door',
            title: 'השער',
            choices: [
              { id: 'u1', text: 'פתח שער', requiredItemIds: ['k1', 'k2'], nextSceneId: 'climax' },
              { id: 'b1', text: 'חזרה', nextSceneId: 'hub' },
            ],
          },
          { id: 'climax', title: 'שיא' },
        ],
      },
      2,
    )
    expect(res.ok).toBe(false)
    expect(res.errors.some((e) => e.includes('דורשת 2 מפתחות'))).toBe(true)
    expect(res.errors.some((e) => e.includes('מספר הדלתות הנעולות (1) אינו זהה למספר המפתחות (2)'))).toBe(true)
  })

  it('פוסל נעילה מעגלית (דלת 1 דורשת מפתח 2 ודלת 2 דורשת מפתח 1)', () => {
    const res = validateHubStructure(
      {
        entrySceneId: 'lab',
        scenes: [
          { id: 'lab', title: 'מעבדה', nextSceneId: 'hub' },
          {
            id: 'hub',
            title: 'צומת',
            choices: [
              { id: 'c1', text: 'דלת 1', nextSceneId: 'door1' },
              { id: 'c2', text: 'דלת 2', nextSceneId: 'door2' },
            ],
          },
          {
            id: 'door1',
            title: 'דלת 1',
            choices: [
              { id: 'u1', text: 'פתח 1', requiredItemIds: ['k2'], nextSceneId: 'p1' },
              { id: 'b1', text: 'חזרה', nextSceneId: 'hub' },
            ],
          },
          { id: 'p1', title: 'חדר 1', collectableItem: { id: 'k1', name: 'מפתח 1' }, nextSceneId: 'hub' },
          {
            id: 'door2',
            title: 'דלת 2',
            choices: [
              { id: 'u2', text: 'פתח 2', requiredItemIds: ['k1'], nextSceneId: 'p2' },
              { id: 'b2', text: 'חזרה', nextSceneId: 'hub' },
            ],
          },
          { id: 'p2', title: 'חדר 2', collectableItem: { id: 'k2', name: 'מפתח 2' }, nextSceneId: 'climax' },
          { id: 'climax', title: 'שיא' },
        ],
      },
      2,
    )
    expect(res.ok).toBe(false)
    expect(res.errors.some((e) => e.includes('אינו נגיש מהפתיחה'))).toBe(true)
  })

  it('פוסל דלת נעולה שיושבת ישירות על סצנת Hub', () => {
    const res = validateHubStructure(
      {
        entrySceneId: 'hub',
        scenes: [
          {
            id: 'hub',
            title: 'צומת',
            choices: [
              { id: 'c1', text: 'מסלול 1', nextSceneId: 'p1' },
              { id: 'c2', text: 'מסלול 2', nextSceneId: 'p2' },
              { id: 'u1', text: 'דלת על הצומת', requiredItemIds: ['k1'], nextSceneId: 'climax' },
            ],
          },
          { id: 'p1', title: 'חדר 1', collectableItem: { id: 'k1', name: 'מפתח 1' }, nextSceneId: 'hub' },
          { id: 'p2', title: 'חדר 2', nextSceneId: 'hub' },
          { id: 'climax', title: 'שיא' },
        ],
      },
      1,
    )
    expect(res.ok).toBe(false)
    expect(res.errors.some((e) => e.includes('יושבת על סצנת צומת/Hub'))).toBe(true)
  })
})
