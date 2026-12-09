import { describe, expect, it } from 'vitest'
import type { ClassSubmissionView } from '../../../../src/shared/types/resultsV1.js'
import {
  analyzeSubmissionMisconceptions,
  buildAnonymizedMisconceptionInput,
  parseMisconceptionsResponse,
} from './misconceptionsAi.js'

function sampleView(): ClassSubmissionView {
  return {
    head: {
      id: 'sub-1',
      questId: 'q-1',
      title: 'מחזור הדם והלב',
      thumbUrl: null,
      subject: { code: 'science', nameHe: 'מדעים' },
      classId: 'cls-1',
      className: 'ו׳2',
      gradeLabel: 'ו׳2',
      sentAt: '2026-10-20T08:00:00Z',
      counts: { total: 24, completed: 20, inProgress: 2, notStarted: 2 },
    },
    summary: 'הכיתה סיימה את השיעור.',
    detailAvailableFrom: null,
    hasAnswerDetail: true,
    successBands: { basis: 20, low: 6, mid: 6, high: 8, enough: true },
    roster: {
      completed: [
        { id: 'u1', name: 'תמר כהן', status: 'completed', attention: false, attentionReasons: [] },
        { id: 'u2', name: 'נועם לוי', status: 'completed', attention: true, attentionReasons: ['low_success'] },
      ],
      inProgress: [],
      notStarted: [],
    },
    challenges: [
      {
        sceneId: 's2',
        order: 2,
        title: 'עורקים וורידים',
        type: 'multipleChoice',
        typeLabel: 'בחירה מרובה',
        attempted: 20,
        solved: 10,
        gaveUp: 1,
        gaveUpStudents: [{ id: 'u2', name: 'נועם לוי' }],
        commonError: null,
        items: [
          {
            itemIndex: 0,
            prompt: 'לאן מובילים העורקים את הדם?',
            attempted: 20,
            solved: 10,
            commonError: null,
            options: [
              { optionId: 'a', text: 'מהלב אל הגוף', isCorrect: true, count: 10, errorTag: null, students: [{ id: 'u1', name: 'תמר כהן' }] },
              { optionId: 'b', text: 'מהגוף חזרה אל הלב', isCorrect: false, count: 8, errorTag: null, students: [{ id: 'u2', name: 'נועם לוי' }] },
            ],
          },
        ],
      },
      {
        sceneId: 's4',
        order: 4,
        title: 'השלמת מסלול הדם',
        type: 'wordCompletion',
        typeLabel: 'השלמת משפט',
        attempted: 20,
        solved: 11,
        gaveUp: 0,
        gaveUpStudents: [],
        commonError: null,
        items: [
          {
            itemIndex: 0,
            prompt: 'כלי הדם שמחזירים דם אל הלב נקראים ___',
            attempted: 20,
            solved: 11,
            commonError: null,
            options: [
              { optionId: 'c', text: 'ורידים', isCorrect: true, count: 11, errorTag: null, students: [] },
              { optionId: 'd', text: 'עורקים', isCorrect: false, count: 9, errorTag: null, students: [{ id: 'u2', name: 'נועם לוי' }] },
            ],
          },
        ],
      },
    ],
    commonErrors: [
      {
        id: 'e1',
        title: 'בלבול כיוון זרימת הדם',
        description: 'תלמידים החליפו עורק בווריד',
        studentsCount: 8,
        studentsExposed: 20,
        linkedQuest: null,
        sceneId: 's2',
        itemIndex: 0,
        challengeTitle: 'עורקים וורידים',
        question: 'לאן מובילים העורקים את הדם?',
        wrongText: 'מהגוף חזרה אל הלב',
        correctText: 'מהלב אל הגוף',
        studentIds: ['u2'],
        misconceptionId: null,
      },
    ],
    objectives: [
      { id: 'obj1', text: 'הבחנה בין עורקים לוורידים', level: 'weak', levelText: 'חלש', solved: 10, attempted: 20, weakStudents: [{ id: 'u2', name: 'נועם לוי' }] },
    ],
    review: { weakCount: 1 },
    howWeCalculated: [],
  }
}

describe('misconceptionsAi — פרטיות, פענוח וניתוח סמנטי', () => {
  it('הקלט האנונימי לא כולל שמות תלמידים, מזהים או מספר כיתה', () => {
    const payload = buildAnonymizedMisconceptionInput(sampleView())
    const serialized = JSON.stringify(payload)
    expect(serialized).not.toContain('תמר כהן')
    expect(serialized).not.toContain('נועם לוי')
    expect(serialized).not.toContain('u1')
    expect(serialized).not.toContain('u2')
    expect(serialized).not.toContain('cls-1')
    expect(payload.gradeLayer).toBe('ו׳')
    expect(payload.challenges).toHaveLength(2)
  })

  it('מסנן ניסוח קליני/שיפוטי ושומר רק מספרי אתגרים חוקיים', () => {
    const raw = JSON.stringify({
      summaryLine: 'נצפה בלבול בין תפקיד העורקים לתפקיד הוורידים.',
      misconceptions: [
        {
          title: 'בלבול בין עורקים לוורידים',
          pattern: 'נראה שחלק מהתלמידים הפכו את כיוון הזרימה בשאלות 2 ו-4.',
          teachingTip: 'השתמשו באסוציאציה: עורק יוצא מהלב, וריד חוזר אל הלב.',
          challengeOrders: [2, 4, 99],
          severity: 'high',
        },
        {
          title: 'תלמידים עצלנים עם לקות',
          pattern: 'התלמידים פשוט לא למדו.',
          teachingTip: 'להעניש.',
          challengeOrders: [2],
          severity: 'high',
        },
      ],
    })
    const parsed = parseMisconceptionsResponse(raw, new Set([2, 4]), (s) => s.trim())
    expect(parsed?.misconceptions).toHaveLength(1)
    expect(parsed?.misconceptions[0].challengeOrders).toEqual([2, 4])
  })

  it('במצב AI מחזיר תוצאה סמנטית מובנית ומשתמש במטמון בקריאה חוזרת', async () => {
    let calls = 0
    const res1 = await analyzeSubmissionMisconceptions(
      sampleView(),
      { fresh: true },
      {
        askJson: async () => {
          calls++
          return JSON.stringify({
            summaryLine: 'מהנתונים עולה בלבול עקבי בין עורקים לוורידים.',
            misconceptions: [
              {
                title: 'היפוך תפקיד העורקים והוורידים',
                pattern: 'אותו בלבול הופיע גם באתגר 2 וגם באתגר 4.',
                teachingTip: 'ציירו על הלוח חץ יוצא (עורק) וחץ חוזר (וריד) במשך שתי דקות.',
                challengeOrders: [2, 4],
                severity: 'high',
              },
            ],
          })
        },
      },
    )
    expect(res1.source).toBe('ai')
    expect(res1.misconceptions).toHaveLength(1)
    expect(calls).toBe(1)

    const res2 = await analyzeSubmissionMisconceptions(
      sampleView(),
      {},
      { askJson: async () => { calls++; return '{}' } },
    )
    expect(res2.source).toBe('ai')
    expect(calls).toBe(1) /* פגיעה במטמון */
  })

  it('במצב דמו אורח מחזיר ניתוח דטרמיניסטי בלי קריאת AI', async () => {
    let calls = 0
    const res = await analyzeSubmissionMisconceptions(
      sampleView(),
      { demo: true },
      { askJson: async () => { calls++; return '{}' } },
    )
    expect(calls).toBe(0)
    expect(res.source).toBe('heuristic')
    expect(res.misconceptions.length).toBeGreaterThan(0)
  })
})
