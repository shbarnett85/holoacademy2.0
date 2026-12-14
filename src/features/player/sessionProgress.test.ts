import { afterEach, describe, expect, it, vi } from 'vitest'
import { challengeRecord, challengeSummary, firstByScene, restoreResults, visitSummary } from '../../shared/lib/sessionProgress'
import { calibrate, defaultProfileForGrade, perTypeFromChallenges } from '../../shared/lib/difficultyCalibration'
import { wholeGems } from '../../shared/lib/gemModel'
import { createVisitClock } from './visitClock'
import { latestResume, saveResumeLocal } from './sessionTracker'

const scenes = ['a','b','c','d','e'].map(id => ({ id, title: id, puzzle: { type: 'multipleChoice', difficulty: 10 } }))
const results = scenes.map(({ id }, i) => ({
  sceneId: id, sceneTitle: id, correct: i < 3, score: i < 3 ? 1 : 0, gemPoints: i < 3 ? 1 : 0, solveTimeMs: i + 200,
}))

describe('one summary for the whole lesson', () => {
  it('preserves first attempts, calibration and gems at every resume boundary', () => {
    const whole = restoreResults(results, scenes).map(challengeRecord)
    for (let i = 0; i <= results.length; i++) {
      const stored = JSON.parse(JSON.stringify(results.slice(0, i)))
      const all = restoreResults([...stored, ...results.slice(Math.max(0, i - 1))], scenes).map(challengeRecord)
      expect(all).toEqual(whole)
      expect(challengeSummary(all)).toEqual({ totalChallenges: 5, correctChallenges: 3, successRate: .6 })
      expect(wholeGems(all.reduce((n, r) => n + r.gemPoints!, 0), 5)).toBe(3)
      const prev = defaultProfileForGrade()
      const { profile } = calibrate(prev, { perType: perTypeFromChallenges(all), avgSceneMs: 9000 })
      expect(profile.textLevel).toBe(10)
      expect(profile.perPuzzleLevel.multipleChoice).toBe(10)
    }
  })

  it('counts a retry only once, keeps its half point and never inflates first-try success', () => {
    const result = { ...results[4], gemPoints: .5 }
    const unique = firstByScene([result, { ...result, correct: true, score: 1, gemPoints: 1 }])
    expect(unique.map(challengeRecord)).toMatchObject([{ correct: false, shards: 0, gemPoints: .5 }])
    expect(challengeSummary(unique).successRate).toBe(0)
    expect(challengeRecord({ ...result, score: .5, gemPoints: .75, puzzleType: 'finalQuiz' }))
      .toMatchObject({ puzzleType: 'finalQuiz', shards: .5, gemPoints: .75 })
  })

  it('restores a legacy bookmark without guessing how an unrecorded scene was answered', () => {
    expect(restoreResults(undefined, scenes)).toEqual([])
    const old = { sceneId: 'a', sceneTitle: 'a', score: 1, correct: true }
    expect(restoreResults([old, { ...old, sceneId: 'removed' }], scenes).map(challengeRecord))
      .toEqual([{ sceneId: 'a', puzzleType: 'multipleChoice', difficulty: 10, correct: true, attempts: 1,
        solveTimeMs: null, shards: 1, gemPoints: 1 }])
  })

  it('adds active time across two pauses, keeping true revisits and ignoring hidden time', () => {
    const a = createVisitClock()
    a.enter('hub', 0)
    a.enter('key', 4000)
    a.setPage(1, 5000)
    a.visibility(true, 6000)
    a.visibility(false, 66000)
    const save = a.snapshot(68000)
    expect(a.snapshot(68000)).toEqual(save)
    const b = createVisitClock(save)
    b.enter('key', 900000)
    const c = createVisitClock(b.snapshot(902000))
    c.enter('key', 10)
    c.enter('hub', 2010)
    const visits = c.snapshot(6010)
    expect(visits.map(v => v.sceneId)).toEqual(['hub', 'key', 'hub'])
    expect(visits[1]).toMatchObject({ pageMs: [5000, 3000], closedDwellMs: 8000 })
    expect(visitSummary(visits)).toEqual({ durationMs: 16000, avgSceneMs: 5333 })
    expect(save[1].dwellMs).toBe(4000)
  })
})

afterEach(() => vi.unstubAllGlobals())

it('selects the latest bookmark only for the matching playthrough, regardless of device clock', () => {
  const memory = new Map<string, string>()
  vi.stubGlobal('localStorage', { setItem: memory.set.bind(memory), getItem: memory.get.bind(memory) })
  const snapshot = { sessionId: 'one', currentSceneId: 'b', inventory: [], visitedScenes: ['a','b'], crystals: 1, revision: 2 }
  saveResumeLocal('quest', snapshot)
  const remote = { ...snapshot, currentSceneId: 'c', resumed: true, revision: 3 }
  expect(latestResume('quest', remote)?.currentSceneId).toBe('c')
  expect(latestResume('quest', { ...remote, revision: 1 })?.currentSceneId).toBe('b')
  expect(latestResume('quest', { ...remote, sessionId: 'other', resumed: false })).toBeNull()
})
