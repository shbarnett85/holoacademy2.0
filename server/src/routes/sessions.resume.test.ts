import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { challengeRecord } from '../../../src/shared/lib/sessionProgress.js'
import { errorHandler } from '../middleware/errors.js'
import { writeAnswerTelemetry } from '../lib/answerWriter.js'
import { sessionsRouter } from './sessions.js'

type Row = Record<string, unknown>
const h = vi.hoisted(() => {
  const db: Record<string, Row[]> = {}
  const flags = { migrated: true }
  const calibrate = vi.fn(async () => null)
  class Query {
    filters: ((row: Row) => boolean)[] = []
    changes?: Row
    added?: Row[]
    one = false
    constructor(readonly table: string) {}
    select() { return this }
    order() { return this }
    limit() { return this }
    single() { this.one = true; return this }
    maybeSingle() { return this.single() }
    eq(key: string, value: unknown) { this.filters.push(r => r[key] === value); return this }
    is(key: string, value: unknown) { return this.eq(key, value) }
    lt(key: string, value: number) { this.filters.push(r => Number(r[key]) < value); return this }
    update(changes: Row) { this.changes = changes; return this }
    insert(rows: Row[]) { this.added = rows; return this }
    then(resolve: (result: unknown) => void) {
      const rows = db[this.table].filter(r => this.filters.every(f => f(r)))
      if (this.changes) rows.forEach(row => Object.assign(row, this.changes))
      if (this.added) db[this.table].push(...this.added)
      resolve({ data: this.added ? [] : this.one ? rows[0] : rows, error: null })
    }
  }
  return { db, flags, calibrate, client: { from: (table: string) => new Query(table) } }
})
vi.mock('../lib/supabase.js', () => ({ supabaseAdmin: h.client, supabaseAnon: {} }))
vi.mock('../middleware/studentAuth.js', () => ({
  requireStudent: (req: { student?: unknown }, _res: unknown, next: () => void) => { req.student = { userId: 'student' }; next() },
}))
vi.mock('../lib/answerWriter.js', async (orig) => ({
  ...await orig<Record<string, unknown>>(), writeAnswerTelemetry: vi.fn(),
}))
vi.mock('../lib/profileCalibration.js', () => ({ recalibrateProfile: h.calibrate }))
vi.mock('../lib/activeColumn.js', async (orig) => ({
  ...await orig<Record<string, unknown>>(), hasSessionProgress: async () => h.flags.migrated,
  hasSessionGems: async () => true, hasClassEffects: async () => false, hasSessionCrystals: async () => true,
  hasQuestVariants: async () => false, hasQuestSubjectId: async () => false,
}))
const questId = '1acfb186-ef1c-4ba6-91da-e4fc984efdb8'
let server: Server
let base = ''
beforeAll(async () => {
  const app = express()
  app.use(express.json(), sessionsRouter, errorHandler)
  await new Promise<void>(ok => { server = app.listen(0, '127.0.0.1', () => ok()) })
  base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
})
afterAll(async () => { await new Promise<void>(ok => server.close(() => ok())) })
beforeEach(() => {
  h.flags.migrated = true
  h.calibrate.mockClear()
  h.db.sessions = [{ id: 'session', user_id: 'student', quest_id: questId, completed_at: null, resume_revision: 0 }]
  h.db.events = []
  h.db.quests = []
})

const send = (url: string, payload: unknown, method = 'POST') => fetch(base + url, {
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
})
const patch = (payload: unknown) => send('/session/progress', payload, 'PATCH')
const session = () => h.db.sessions[0]
const results = ['a','b','c','d','e'].map((sceneId, i) => ({
  sceneId, sceneTitle: sceneId, puzzleType: 'multipleChoice', correct: i < 3, score: i < 3 ? 1 : 0,
  gemPoints: i < 3 ? 1 : 0, solveTimeMs: 5432, difficulty: 10,
}))
const visits = results.map(r => ({ sceneId: r.sceneId, dwellMs: 6000 }))
const progress = {
  revision: 7, currentSceneId: 'd', visitedScenes: ['a','b','c','d'], inventory: [], crystals: 3,
  challengeResults: results.slice(0, 3), sceneTimes: visits.slice(0, 4),
  telemetry: { gate: [], seqs: { a: 1 }, moral: [{ sceneId: 'a', optionId: 'm1' }], answers: [{
    localId: 'a:0:1', sceneId: 'a', itemIndex: 0, puzzleType: 'multipleChoice', selectedOptionId: 'a',
    selectedPosition: 0, correctPosition: 0, displayedOrder: ['a','b'], isCorrect: true, attemptNo: 1,
    responseMs: 1200, outcome: 'correct', interaction: { events: [{ k: 'click', t: 1200 }] },
  }] },
}
const complete = {
  totalScore: 0, finished: true, gemPossible: 5, gemPoints: 0, crystalsFull: 0,
  challenges: results.slice(3).map(challengeRecord), sceneTimes: visits,
  summary: { totalChallenges: 2, correctChallenges: 0, successRate: 0, avgSceneMs: 2000,
    scenesVisited: 5, crystalsEarned: 0, completed: true, durationMs: 4000 },
}

describe('session checkpoint and completion', () => {
  it('excludes a disconnected challenge from a restored score, gem total and denominator', async () => {
    h.db.quests = [{ id: questId, game_data: { entrySceneId: 'a', scenes: [
      { id: 'a', puzzle: {}, nextSceneId: 'c' }, { id: 'b', puzzle: {} },
      { id: 'c', puzzle: {}, nextSceneId: 'd' }, { id: 'd', puzzle: {}, nextSceneId: 'e' }, { id: 'e', puzzle: {} },
    ] } }]
    await patch(progress)
    expect((await send('/session/complete', complete)).status).toBe(200)
    expect(session()).toMatchObject({ total_score: 2, max_score: 4, gem_points: 2, resume_state: null })
  })
  it('restores compact results from /start and GET, ignoring stale writes and stripping private fields', async () => {
    expect((await patch(progress)).status).toBe(200)
    await patch({ ...progress, revision: 6, currentSceneId: 'a', challengeResults: [] })
    await patch({ currentSceneId: 'b' })
    const start = await (await send('/start', { questId })).json()
    const snapshot = await (await fetch(base + '/session')).json()
    for (const data of [start, snapshot.session]) {
      expect(data).toMatchObject({ currentSceneId: 'd', revision: 7, crystals: 3, challengeResults: progress.challengeResults,
        sceneTimes: progress.sceneTimes, telemetry: { answers: [{ localId: 'a:0:1', interaction: null }] } })
      expect(data.telemetry).not.toHaveProperty('moral')
    }
  })
  it.each([false,true])('saves 3/5, sends all five to calibration only once, overlapping results = %s', async full => {
    await patch(progress)
    const repeated = { ...progress.telemetry.answers[0], clientEventId: 'session:a:0:1' }
    const body = full ? { ...complete, challenges: results.map(challengeRecord), answers: [repeated] } : complete
    expect((await send('/session/complete', body)).status).toBe(200)
    expect(session()).toMatchObject({ total_score: 3, crystals: 3, gems: 3, gem_points: 3, resume_state: null })
    expect(h.db.events.filter(e => String(e.type).startsWith('puzzle_'))).toHaveLength(5)
    expect(h.db.events.find(e => e.type === 'session_completed')?.payload).toMatchObject({
      totalChallenges: 5, correctChallenges: 3, successRate: .6, perType: { multipleChoice: .6 },
      durationMs: 30000, avgSceneMs: 6000, crystalsEarned: 3,
    })
    await patch({ ...progress, revision: 9, crystals: 0 })
    expect(session()).toMatchObject({ resume_state: null, crystals: 3 })
    expect(await (await send('/session/complete', body)).json()).toMatchObject({ alreadyCompleted: true })
    expect(vi.mocked(writeAnswerTelemetry).mock.lastCall?.[0].answers.map(a => a.clientEventId)).toEqual(['session:a:0:1'])
    expect(h.calibrate).toHaveBeenCalledTimes(1)
    expect(h.calibrate).toHaveBeenCalledWith('student', null, { multipleChoice: { solved: 3, total: 5 } }, 6000, expect.anything())
  })
  it('isolates sessions and rejects invalid checkpoints', async () => {
    expect((await patch({ ...progress, challengeResults: [{ score: 2 }] })).status).toBe(400)
    session().user_id = 'other'
    expect((await patch(progress)).status).toBe(403)
    expect(session()).not.toHaveProperty('resume_state')
  })
  it('allows legacy bookmarks before the migration', async () => {
    h.flags.migrated = false
    expect((await patch(progress)).status).toBe(200)
    expect(session()).toMatchObject({ current_scene_id: 'd', crystals: 3 })
    expect(session()).not.toHaveProperty('resume_state')
  })
  it('keeps partial gem credit on replay without a second calibration', async () => {
    session().is_replay = true
    await patch({ ...progress, challengeResults: [{ ...results[3], gemPoints: .5 }] })
    await send('/session/complete', { ...complete, challenges: results.map(challengeRecord) })
    expect(session()).toMatchObject({ gem_points: 3.5, total_score: 3, resume_state: null })
    expect(h.calibrate).not.toHaveBeenCalled()
    expect(h.db.events).toHaveLength(0)
  })
})
