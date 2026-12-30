/**
 * Run against a built client with node e2e/portalOrientation.ts.
 * All traffic stays local. SwiftShader exercises the WebGL -> image handoff in CI.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright-core'

const origin = 'https://holo.test'
const dist = process.env.HOLO_TEST_DIST ?? 'dist'
const quests = ['comic', 'anime'].map(id => ({
  id, title: id, thumbUrl: '/style-previews/' + id + '.jpg', sceneCount: 3,
}))
const landscape = { width: 844, height: 390 }
const portrait = { width: 390, height: 844 }
const browser = await chromium.launch({
  headless: true, executablePath: process.env.CHROME_PATH,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
try {
  for (const mode of ['cors', 'lost', 'slow', 'no-webgl', 'direct', 'rotate', 'reduced', 'desktop']) {
    const mobile = !['desktop', 'cors', 'lost'].includes(mode)
    const externalImage = 'https://images.test/anime.jpg'
    const showcase = mode === 'cors' ? [quests[0], { ...quests[1], thumbUrl: externalImage }] : quests
    const page = await browser.newPage({
      viewport: mobile ? mode === 'direct' ? landscape : portrait : { width: 1366, height: 768 },
      isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1,
      reducedMotion: mode === 'reduced' ? 'reduce' : 'no-preference',
      serviceWorkers: 'block',
    })
    page.setDefaultTimeout(10000)
    const errors: string[] = []
    page.on('pageerror', e => errors.push(e.message))
    const pending = Promise.withResolvers<void>()
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (mode === 'cors' && url.href === externalImage)
        return route.fulfill({ path: path.join('public', quests[1].thumbUrl), headers: { 'access-control-allow-origin': 'https://other.test' } })
      if (url.origin !== origin) return route.abort()
      if ((mode === 'slow' || mode === 'lost') && url.pathname === quests[1].thumbUrl) await pending.promise
      if (url.pathname.startsWith('/api/'))
        return route.fulfill({ json: url.pathname === '/api/quests/showcase' ? { quests: showcase } : {} })
      for (const base of [dist, 'public']) {
        const file = path.resolve(base, '.' + url.pathname)
        if (file.startsWith(path.resolve(base) + path.sep) && fs.statSync(file, { throwIfNoEntry: false })?.isFile())
          return route.fulfill({ path: file })
      }
      return route.request().isNavigationRequest() ? route.fulfill({ path: path.join(dist, 'index.html') }) : route.abort()
    })
    await page.addInitScript(() => sessionStorage.setItem('holo_splash_seen', '1'))
    if (mode === 'no-webgl') await page.addInitScript(() => {
      HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
        apply: (fn, canvas, args) => args[0] === 'webgl' ? null : Reflect.apply(fn, canvas, args),
      })
    })
    await page.goto(origin, { waitUntil: 'domcontentloaded' })
    const portal = page.locator('.lab-portal')
    const image = portal.locator('.lab-portal__img--in')
    const live = page.locator('[data-lab-hologram="on"]')
    async function visibleImage() {
      await page.waitForFunction(() => {
        const img = document.querySelector<HTMLImageElement>('.lab-portal__img--in')
        if (!img?.complete || !img.naturalWidth || !img.getBoundingClientRect().width) return false
        const parent = img.closest('.lab-portal')
        return parent && !parent.hasAttribute('data-holo-live') && Number(getComputedStyle(img).opacity) > 0.95
      })
      assert.equal(await live.count(), 0)
    }
    await image.waitFor()
    const next = page.getByRole('button', { name: 'השיעור הבא', exact: true }).first()
    if (mode === 'rotate' || !mobile || mode === 'slow') {
      await live.waitFor()
      await page.locator('.lab-portal[data-holo-live]').waitFor()
    }
    if (mode === 'lost') {
      try {
        await next.click()
        await portal.locator(`img[src="${quests[1].thumbUrl}"]`).waitFor({ state: 'attached' })
        await live.evaluate(canvas => {
          const gl = (canvas as HTMLCanvasElement).getContext('webgl')
          gl!.getExtension('WEBGL_lose_context')!.loseContext()
        })
        await live.waitFor({ state: 'detached' })
      } finally {
        pending.resolve()
      }
      await visibleImage()
      assert.equal(await image.getAttribute('src'), quests[1].thumbUrl)
    }
    if (mode === 'cors') {
      await next.click()
      await page.waitForFunction(url => {
        const img = document.querySelector<HTMLImageElement>('.lab-portal__img--in')
        return img?.src === url && !img.crossOrigin && img.naturalWidth > 0
      }, externalImage)
      await live.waitFor({ state: 'detached' })
      await visibleImage()
      await next.click()
      await live.waitFor()
    }
    if (mobile) {
      if (mode === 'reduced' || mode === 'no-webgl') await visibleImage()
      await page.setViewportSize(landscape)
      await page.locator('html[data-mobile-mode="mobile-landscape"]').waitFor()
      await live.waitFor({ state: 'detached' })
      assert.equal(await page.locator('[data-lab-hologram]').count(), 0)
      await visibleImage()
      const first = await image.getAttribute('src')
      if (mode === 'rotate' && process.env.PORTAL_SCREENSHOT)
        await page.screenshot({ path: process.env.PORTAL_SCREENSHOT, scale: 'css' })
      await next.click()
      await page.waitForFunction(old => document.querySelector('.lab-portal__img--in')?.getAttribute('src') !== old, first)
      if (mode === 'slow') {
        try {
          // Hold the second image through a full rotation and beyond the 320ms fade.
          await page.setViewportSize(portrait)
          await page.locator('html[data-mobile-mode="mobile-portrait"]').waitFor()
          await page.setViewportSize(landscape)
          await page.locator('html[data-mobile-mode="mobile-landscape"]').waitFor()
          await page.waitForTimeout(550)
          assert.equal(await image.evaluate(el => (el as HTMLImageElement).complete), false)
          const previous = portal.locator('.lab-portal__img:not(.lab-portal__img--in)')
          assert.equal(await previous.count(), 1, 'Keep the loaded image until the next one arrives')
          assert.equal(await previous.getAttribute('src'), first)
          assert.ok(await previous.evaluate(el => (el as HTMLImageElement).naturalWidth && Number(getComputedStyle(el).opacity) > .95))
          await next.click()
          await visibleImage()
          assert.equal(await image.getAttribute('src'), first)
          await next.click()
          await page.waitForFunction(old => document.querySelector('.lab-portal__img--in')?.getAttribute('src') !== old, first)
        } finally {
          pending.resolve()
        }
      }
      await visibleImage()
      assert.notEqual(await image.getAttribute('src'), first)
      await portal.locator('.lab-portal__img:not(.lab-portal__img--in)').waitFor({ state: 'detached' })
      if (mode === 'rotate') {
        await page.setViewportSize(portrait)
        await live.waitFor()
        await page.setViewportSize(landscape)
        await page.locator('html[data-mobile-mode="mobile-landscape"]').waitFor()
        await visibleImage()
      }
    }
    assert.deepEqual(errors, [])
    console.log(mode + ' OK')
    await page.close()
  }
} finally {
  await browser.close()
}
