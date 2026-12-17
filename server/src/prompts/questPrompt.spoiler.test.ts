import { describe, expect, it } from 'vitest'
import {
  ANTI_SPOILER_RULE,
  GENERATION_SYSTEM,
  buildQuestPrompt,
  buildScenePrompt,
  type QuestGenerationParams,
  type QuestSkeleton,
} from './questPrompt.js'

const sampleParams: QuestGenerationParams = {
  title: 'מסע בין כוכבים — מערכת השמש',
  subjectName: 'מדעים',
  curriculum: 'הבדל בין כוכב לכוכב לכת וכוכבי הלכת במערכת השמש',
  questLength: 5,
  includeDrHolo: true,
  difficultySettings: { writingLevel: 9, puzzleDifficulty: 9 },
}

describe('כלל אנטי-ספוילר בפרומפט היצירה', () => {
  it('כלול ב-GENERATION_SYSTEM וב-buildQuestPrompt (כולל ב-drHoloVoiceInstructions)', () => {
    expect(GENERATION_SYSTEM).toContain(ANTI_SPOILER_RULE)
    const full = buildQuestPrompt(sampleParams)
    expect(full.system).toContain(ANTI_SPOILER_RULE)
    expect(full.user).toContain('בסצנה שיש בה אתגר — אסור ש-"drHoloDialog" יגלה את התשובה!')
  })

  it('כלול ב-buildScenePrompt רק בסצנות עם חידה', () => {
    const skel: QuestSkeleton = {
      isHistorical: false,
      mission: 'לתקן את מנוע הניווט',
      scenes: [
        { id: 'scene_lab', title: 'מעבדה', role: 'פתיחה', characters: 'ד"ר הולו', beat: 'פתיחה', puzzleType: 'none' },
        { id: 'scene_sun', title: 'השמש', role: 'ביניים', characters: 'ד"ר תמר', beat: 'בדיקת השמש', puzzleType: 'multipleChoice' },
      ],
      endingGood: 'הצלחה במסע',
      endingBad: 'סיום פתוח',
    }
    expect(buildScenePrompt(sampleParams, skel, 0)).not.toContain(ANTI_SPOILER_RULE)
    expect(buildScenePrompt(sampleParams, skel, 1)).toContain(ANTI_SPOILER_RULE)
  })
})
