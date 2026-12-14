/* One result per completed challenge. The first try feeds calibration, while
   partial quiz credit and successful retries can earn different gem points. */
export interface ChallengeResult {
  sceneId: string
  sceneTitle: string
  correct: boolean
  score: number
  gemPoints?: number
  // Optional for bookmarks saved before the summary was persisted.
  puzzleType?: string
  difficulty?: number | null
  solveTimeMs?: number | null
}

export interface ChallengeRecord {
  sceneId: string
  puzzleType: string
  difficulty: number | null
  correct: boolean
  attempts: number
  solveTimeMs: number | null
  shards: number
  gemPoints?: number
}

export interface SceneTime {
  sceneId: string
  dwellMs: number
  wordCount?: number
  closedDwellMs?: number
  pages?: number
  pageMs?: number[]
}

export function firstByScene<T extends { sceneId: string }>(rows: T[]): T[] {
  const seen = new Set<string>()
  return rows.filter(row => {
    if (seen.has(row.sceneId)) return false
    seen.add(row.sceneId)
    return true
  })
}

type PuzzleScene = { id: string; title: string; puzzle?: { type?: string; difficulty?: number } }

/* Recover old local results using the actual lesson. A visit on its own is
   never proof of a correct or incorrect answer. */
export function restoreResults(rows: ChallengeResult[] | undefined, scenes: PuzzleScene[]): ChallengeResult[] {
  if (!Array.isArray(rows)) return []
  const byId = new Map(scenes.map(s => [s.id, s]))
  return firstByScene(rows.flatMap(r => {
    const s = byId.get(r?.sceneId)
    if (!s?.puzzle || typeof r.correct !== 'boolean' || !Number.isFinite(r.score)) return []
    return [{
      ...r, sceneTitle: s.title, puzzleType: r.puzzleType ?? s.puzzle.type ?? 'multipleChoice',
      difficulty: r.difficulty === undefined ? s.puzzle.difficulty ?? null : r.difficulty,
    }]
  }))
}

export function challengeRecord(r: ChallengeResult): ChallengeRecord {
  return {
    sceneId: r.sceneId, puzzleType: r.puzzleType ?? 'multipleChoice', difficulty: r.difficulty ?? null,
    correct: r.correct, attempts: 1, solveTimeMs: r.solveTimeMs ?? null,
    shards: r.score, gemPoints: r.gemPoints ?? r.score,
  }
}

export function challengeSummary(rows: { correct: boolean }[]) {
  const totalChallenges = rows.length
  const correctChallenges = rows.filter(c => c.correct).length
  return { totalChallenges, correctChallenges, successRate: totalChallenges ? correctChallenges / totalChallenges : 0 }
}

/* Only the visit split by pausing continues. Genuine later revisits to a
   junction still count separately. Inputs are snapshots, never mutated. */
export function joinVisits(saved: SceneTime[], recent: SceneTime[]): SceneTime[] {
  const a = saved.at(-1)
  const b = recent[0]
  if (!a || !b || a.sceneId !== b.sceneId) return [...saved, ...recent]
  const pages = Math.max(a.pageMs?.length ?? 0, b.pageMs?.length ?? 0)
  const joined: SceneTime = {
    ...a, ...b, dwellMs: a.dwellMs + b.dwellMs,
    closedDwellMs: (a.closedDwellMs ?? a.dwellMs) + (b.closedDwellMs ?? b.dwellMs),
    ...(pages ? { pages, pageMs: Array.from({ length: pages }, (_, i) => (a.pageMs?.[i] ?? 0) + (b.pageMs?.[i] ?? 0)) } : {}),
  }
  return [...saved.slice(0, -1), joined, ...recent.slice(1)]
}

export function visitSummary(visits: SceneTime[]) {
  const durationMs = visits.reduce((sum, v) => sum + v.dwellMs, 0)
  return { durationMs, avgSceneMs: visits.length ? Math.round(durationMs / visits.length) : 0 }
}
