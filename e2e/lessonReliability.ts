/**
 * Run after the client build: CHROME_PATH=... npx tsx e2e/lessonReliability.ts
 * All browser requests are served from disk or synthetic fixtures.
 */
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const origin = 'https://holo.test'
const dist = process.env.HOLO_TEST_DIST ?? 'dist'
const scene = (id: string, nextSceneId: string | null) => ({
  id, title: id, narrative: 'בדיקה', imageUrl: '/style-previews/comic.jpg', nextSceneId,
})
const quest = {
  id: '1acfb186-ef1c-4ba6-91da-e4fc984efdb8', title: 'בדיקת כיתה', status: 'draft', created_at: new Date().toISOString(),
  game_data: {
    entrySceneId: 'scene_lab', genMeta: { warnings: ['אזהרת בדיקה'] }, factCheck: { status: 'pending', startedAt: new Date().toISOString() },
    scenes: [scene('scene_lab', 'problem'), {
      ...scene('problem', 'end'), puzzle: {
        type: 'multipleChoice', question: 'מהו סכום שתיים ועוד שלוש?',
        choices: ['חמש','שתיים','שבע'].map((text, i) => ({ id: String(i), text, isCorrect: i === 0 })),
        explanationCorrect: 'התוצאה חמש', explanationIncorrect: 'נסו שוב',
      },
    }, scene('end', null)],
  },
}
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce', serviceWorkers: 'block', hasTouch: true })
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(5500)
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort()
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: url.pathname === '/api/quests/' + quest.id ? { quest } : {} })
    for (const base of [dist, 'public']) {
      const file = path.resolve(base, '.' + url.pathname)
      if (file.startsWith(path.resolve(base) + path.sep) && fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return route.fulfill({ path: file })
    }
    return route.request().isNavigationRequest() ? route.fulfill({ path: path.join(dist, 'index.html') }) : route.abort()
  })
  await page.addInitScript(() => sessionStorage.setItem('holo_splash_seen', '1'))
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).last()
  await page.goto(origin + '/creator')
  await page.getByRole('textbox', { name: 'נושא השיעור' }).waitFor()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  assert(await page.evaluate(() => document.activeElement?.classList.contains('holo-button--subject')))
  await page.goto(origin + '/creator/quest/' + quest.id)
  await page.getByText('אזהרת בדיקה', { exact: true }).waitFor()
  await page.getByText(/בעת פתיחת השיעור בדיקת העובדות/).waitFor()
  const card = button(/עריכת סצנה 2/)
  await card.focus()
  await page.keyboard.press('Enter')
  const modal = page.getByRole('dialog', { name: 'עריכת סצנה' })
  await modal.waitFor()
  for (const key of ['Shift+Tab','Tab','Tab','Shift+Tab']) {
    await page.keyboard.press(key)
    assert(await modal.evaluate(el => el.contains(document.activeElement)), 'focus left the scene editor')
  }
  await page.keyboard.press('Escape')
  await modal.waitFor({ state: 'hidden' })
  assert(await card.evaluate(el => el === document.activeElement), 'focus not returned')
  console.log('Creator and editor OK')

  await page.addInitScript(() => sessionStorage.setItem('holo_guest_student','1'))
  for (const mode of ['direct','stay','close','refresh']) {
    // Navigate away before clearing: pagehide flushes the previous run.
    await page.goto(origin + '/creator')
    await page.evaluate(() => sessionStorage.clear())
    await page.goto(origin + '/play/' + quest.id)
    await page.locator('[data-hud-page="1"]').waitFor()
    await button('המשך ←').click()
    const open = button(/פתרו את האתגר/)
    await open.click()
    await button('שתיים').waitFor()
    assert.equal(await page.locator('button[title=""]:enabled').count(), 0)
    if (mode !== 'direct') {
      await button('שתיים').click()
      await page.locator('[data-retry-hint]').waitFor()
      if (mode === 'close') {
        await button('סגירה').click()
        await page.locator('[data-puzzle-panel]').waitFor({ state: 'detached' })
        await open.click()
      } else if (mode === 'refresh') {
        await page.reload()
        await open.click()
      }
      await page.locator('[data-retry-hint]').waitFor()
    }
    await button('חמש').click()
    const key = 'holo_resume_' + quest.id
    await page.waitForFunction(k => !!JSON.parse(sessionStorage.getItem(k) ?? '{}').challengeResults?.length, key)
    const snap = await page.evaluate(k => JSON.parse(sessionStorage.getItem(k)!), key)
    assert.equal(snap.challengeResults.length, 1)
    assert.equal(snap.pendingChoice, undefined)
    const result = snap.challengeResults[0]
    assert.equal(result.score, mode === 'direct' ? 1 : 0)
    assert.equal(result.gemPoints, mode === 'direct' ? 1 : 0.5)
    const answers = snap.telemetry.answers.filter((a: { outcome: string }) => a.outcome !== 'closed')
    assert.deepEqual(answers.map((a: { selectedOptionId: string; attemptNo: number; isCorrect: boolean }) =>
      [a.selectedOptionId, a.attemptNo, a.isCorrect]), mode === 'direct'
        ? [['0', 1, true]]
        : [['1', 1, false], ['0', 2, true]])
    console.log(mode, result.score, result.gemPoints)
  }
  for (const width of [360,390,430]) {
    await page.setViewportSize({ width, height: 844 })
    const portrait = button(/המשיכו במצב אנכי/)
    if (await portrait.isVisible()) await portrait.click()
    const exit = button(/יציאה/)
    await exit.waitFor()
    const box = await exit.boundingBox()
    assert(box && box.x >= 0 && box.x + box.width <= width)
    console.log('Exit fits', width)
  }
  // A valid linear lesson can be stored out of order, especially after editing.
  // The end must not loop into the previous page via the array fallback.
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.goto(origin + '/creator')
  await page.evaluate(() => sessionStorage.clear())
  const last = scene('last', null)
  Object.assign(quest.game_data, { scenes: [
    scene('scene_lab', 'middle'), last, scene('middle', 'last'),
  ] })
  await page.goto(origin + '/play/' + quest.id)
  await page.locator('[data-hud-page="1"]').waitFor()
  await button('המשך ←').click()
  await page.locator('[data-hud-page="3"]').waitFor()
  await button('המשך ←').click()
  await page.locator('[data-hud-page="2"]').waitFor()
  await button(/סיום 🏁/).waitFor()
  await button(/סיום 🏁/).click()
  await page.locator('[data-hud-page]').waitFor({ state: 'detached' })
  console.log('Unordered lesson finishes')
  // A repeated word is a single target in a search but needs two tiles in a bank.
  async function openWordPuzzle(puzzle: object) {
    await page.goto(origin + '/creator')
    await page.evaluate(() => sessionStorage.clear())
    Object.assign(quest.game_data, { scenes: [
      scene('scene_lab', 'words'), { ...scene('words', 'last'), puzzle }, last,
    ] })
    await page.goto(origin + '/play/' + quest.id)
    await page.locator('[data-hud-page="1"]').waitFor()
    await button('המשך ←').click()
    await button(/פתרו את האתגר/).click()
  }
  await openWordPuzzle({ type: 'wordSearch', question: 'מצאו', words: ['בית', 'בַּיִת', 'גשם', 'שלג'], difficulty: 1 })
  const targets = page.locator('[data-puzzle-panel] li')
  await targets.first().waitFor()
  assert.deepEqual((await targets.allTextContents()).map(t => t.replace('• ', '')), ['בית', 'גשם', 'שלג'])
  await openWordPuzzle({ type: 'wordCompletion', question: 'השלימו', sentence: '___ ועוד ___', answers: ['אחד', 'אחד'], wordBank: ['אחד', 'שתיים'] })
  const tiles = page.getByRole('button', { name: 'אחד', exact: true })
  await tiles.first().waitFor()
  assert.equal(await tiles.count(), 2)
  await tiles.first().click()
  await tiles.last().click()
  await page.waitForFunction(k => JSON.parse(sessionStorage.getItem(k) ?? '{}').challengeResults?.[0]?.score === 1, 'holo_resume_' + quest.id)
  console.log('Word targets and repeated answer OK')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
