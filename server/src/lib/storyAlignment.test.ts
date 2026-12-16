import { describe, expect, it } from 'vitest'
import {
  GENERATION_SYSTEM,
  TOPIC_STORY_ALIGNMENT_RULE,
  buildQuestPrompt,
  buildSkeletonPrompt,
  buildStoryAlignmentRetryMessage,
  type QuestGenerationParams,
} from '../prompts/questPrompt.js'
import { buildAlignmentDigest, parseAlignmentResponse } from './storyAlignment.js'
import type { GameData } from './questSchemas.js'

const sampleParams = (extra: Partial<QuestGenerationParams> = {}): QuestGenerationParams => ({
  title: 'הקואליציה בכנסת',
  subjectName: 'אזרחות',
  curriculum: 'איך מוקמת קואליציה בכנסת, תפקיד האופוזיציה, משא ומתן קואליציוני ורוב פרלמנטרי של 61 חברי כנסת.',
  questLength: 5,
  includeDrHolo: true,
  difficultySettings: { writingLevel: 12, puzzleDifficulty: 12 },
  ...extra,
})

describe('התאמה בין סיפור ההרפתקה לנושא השיעור', () => {
  it('כולל את כלל ההתאמה ב-GENERATION_SYSTEM, ב-buildQuestPrompt וב-buildSkeletonPrompt', () => {
    expect(GENERATION_SYSTEM).toContain(TOPIC_STORY_ALIGNMENT_RULE)
    expect(TOPIC_STORY_ALIGNMENT_RULE).toContain('הקואליציה בכנסת')
    expect(TOPIC_STORY_ALIGNMENT_RULE).toContain('עירייה')

    const full = buildQuestPrompt(sampleParams())
    expect(full.system).toContain(TOPIC_STORY_ALIGNMENT_RULE)
    expect(full.user).toContain('זרע העלילה כפוף לנושא השיעור')
    expect(full.user).toContain('אסור להחליף לזירה מקבילה או מוקטנת')

    const skel = buildSkeletonPrompt(sampleParams())
    expect(skel).toContain(TOPIC_STORY_ALIGNMENT_RULE)
  })

  it('בונה תקציר נקי לבדיקת התאמה הכולל נושא, סצנות, סיום ושאלות', () => {
    const gameData = {
      entrySceneId: 'scene_lab',
      scenes: [
        {
          id: 'scene_lab',
          title: 'מעבדת ד"ר הולו',
          narrative: 'יוצאים למשימה דחופה בבחירות לראשות העירייה.',
          nextSceneId: 'scene_1',
        },
        {
          id: 'scene_1',
          title: 'בניין העירייה',
          narrative: 'ראש העיר מבקש לבדוק איך מקימים קואליציה.',
          puzzle: {
            type: 'multipleChoice',
            question: 'כמה חברי כנסת נדרשים לרוב קואליציוני בכנסת?',
            choices: [
              { id: 'a', text: '61', isCorrect: true },
              { id: 'b', text: '40', isCorrect: false },
            ],
          },
        },
      ],
      endingGood: {
        title: 'המשימה הושלמה',
        narrative: 'חזרתם למעבדה אחרי שהצלתם את בחירות העירייה.',
      },
    } as unknown as GameData

    const digest = buildAlignmentDigest(gameData, {
      title: 'הקואליציה בכנסת',
      subjectName: 'אזרחות',
      curriculum: 'הקמת קואליציה בכנסת ואופוזיציה',
    })

    expect(digest).toContain('כותרת השיעור: הקואליציה בכנסת')
    expect(digest).toContain('מקצוע: אזרחות')
    expect(digest).toContain('בניין העירייה')
    expect(digest).toContain('כמה חברי כנסת נדרשים לרוב קואליציוני בכנסת?')
    expect(digest).toContain('[סיום] המשימה הושלמה')
  })

  it('מפענח תשובת בדיקת התאמה — תקין, לא מתואם ופלט שבור (fail-open)', () => {
    expect(parseAlignmentResponse('{"aligned": true}')).toEqual({ aligned: true })
    expect(
      parseAlignmentResponse(
        '```json\n{"aligned": false, "reason": "השיעור עוסק בקואליציה בכנסת אך הסיפור מתרחש בבחירות לעירייה", "suggestedSetting": "מליאת הכנסת וחדרי הסיעות בירושלים"}\n```',
      ),
    ).toEqual({
      aligned: false,
      reason: 'השיעור עוסק בקואליציה בכנסת אך הסיפור מתרחש בבחירות לעירייה',
      suggestedSetting: 'מליאת הכנסת וחדרי הסיעות בירושלים',
    })
    expect(parseAlignmentResponse('not json')).toEqual({ aligned: true })
  })

  it('בונה הודעת retry ממוקדת עם הסיבה, הזירה הנדרשת ושמירת מבנה המפתחות', () => {
    const msg = buildStoryAlignmentRetryMessage(
      'הסיפור עוסק בבחירות לעירייה במקום בקואליציה בכנסת',
      'מליאת הכנסת וועדות הכנסת',
      2,
    )
    expect(msg).toContain('הסיפור עוסק בבחירות לעירייה במקום בקואליציה בכנסת')
    expect(msg).toContain('מליאת הכנסת וועדות הכנסת')
    expect(msg).toContain('2')
    expect(msg).toContain('יחס 1:1')
  })
})
