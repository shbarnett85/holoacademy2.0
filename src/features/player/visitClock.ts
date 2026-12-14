import { joinVisits, type SceneTime } from '../../shared/lib/sessionProgress'

/* A fresh clock starts on every mount. Only elapsed milliseconds are saved,
   so even a resume on another computer cannot add the time between visits. */
export function createVisitClock(saved: SceneTime[] = []) {
  const visits: SceneTime[] = []
  let last = 0
  let hidden = false
  let page = 0
  let activeMs = 0
  function tick(now: number) {
    const current = visits.at(-1)
    const ms = Math.max(0, now - last)
    last = Math.max(last, now)
    if (current && !hidden) {
      activeMs += ms
      current.dwellMs += ms
      current.closedDwellMs = current.dwellMs
      const times = current.pageMs ??= []
      while (times.length <= page) times.push(0)
      times[page] += ms
      current.pages = times.length
    }
    return activeMs
  }
  return {
    tick,
    enter(sceneId: string, now: number) {
      tick(now)
      page = 0
      visits.push({ sceneId, dwellMs: 0, closedDwellMs: 0 })
    },
    setPage(index: number, now: number) {
      tick(now)
      page = index
    },
    visibility(isHidden: boolean, now: number) {
      tick(now)
      hidden = isHidden
    },
    snapshot(now: number) {
      tick(now)
      const recent = visits.map(v => ({ ...v, pageMs: v.pageMs?.slice() }))
      return joinVisits(saved, recent)
    },
  }
}
