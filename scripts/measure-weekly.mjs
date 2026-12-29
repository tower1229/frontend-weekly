// Same browser, viewports and local transport for old and new content.
// These are lab observations. No private traffic, third-party code, or production URLs are fetched.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname } from 'node:path'
import { archivedSite } from './verify-legacy.mjs'
import { split } from './weekly-edge.mjs'
import { openChrome, types } from './weekly-smoke.mjs'

const { source } = JSON.parse(readFileSync('docs/astro-migration-baseline.json'))
const receipt = JSON.parse(readFileSync('dist/weekly-edge.json'))
const { edge, aliyun } = split('dist', receipt.commit, source.mediaOrigin)
const archive = process.env.WEEKLY_PREVIOUS_ARCHIVE || '.weekly-local/' + source.releaseCommit + '/release.zip'
const current = process.argv.includes('--current')
const versions = current ? { astro: aliyun } : { legacy: archivedSite(archive, true), astro: aliyun }
const viewports = current ? [[390, 1], [390, 2], [390, 3], [1440, 1], [1440, 2]] : [[390, 1], [1440, 1]]
const pages = ['index.html', '2026/phase-6.html', 'program.html', 'tools.html', 'archive.html']
const browser = await openChrome()
const data = { browser: browser.version(), legacy: current ? undefined : source.releaseCommit, build: receipt.build, runs: 3, samples: [] }

async function measure(site, name, width, deviceScaleFactor) {
  const context = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 900 },
    serviceWorkers: 'block', deviceScaleFactor, colorScheme: 'light',
  })
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(6000)
    const missing = new Set()
    const metric = { requests: 0, resourceKiB: 0, imageKiB: 0, jsKiB: 0, fontKiB: 0 }
    await context.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      const file = decodeURIComponent(url.pathname.slice(1)) || 'index.html'
      if (![source.mediaOrigin, source.origin].includes(url.origin)) return route.abort('blockedbyclient')
      const bytes = (url.origin === source.mediaOrigin ? edge : site).get(file) ??
        (file.startsWith('img/') ? edge.get(file) : undefined)
      if (!bytes) {
        missing.add(file)
        return route.fulfill({ status: 404 })
      }
      metric.requests++
      metric.resourceKiB += bytes.length / 1024
      if (request.resourceType() === 'image') metric.imageKiB += bytes.length / 1024
      if (request.resourceType() === 'script') metric.jsKiB += bytes.length / 1024
      if (request.resourceType() === 'font') metric.fontKiB += bytes.length / 1024
      return route.fulfill({ body: bytes, contentType: types.get(extname(file)) ?? 'application/octet-stream' })
    })
    await page.addInitScript(() => {
      window.lab = { lcpMs: 0, layoutShift: 0 }
      for (const type of ['largest-contentful-paint', 'layout-shift']) {
        const observer = new PerformanceObserver(list => {
          for (const entry of list.getEntries()) {
            if (entry.entryType === 'largest-contentful-paint') window.lab.lcpMs = entry.startTime
            if (entry.entryType === 'layout-shift' && !entry.hadRecentInput) window.lab.layoutShift += entry.value
          }
        })
        observer.observe({ type, buffered: true })
      }
    })
    await page.goto(source.origin + (name === 'index.html' ? '/' : '/' + name), { waitUntil: 'networkidle' })
    const result = { ...metric, ...await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0]
      return { ...window.lab, loadMs: nav.loadEventEnd, fcpMs: performance.getEntriesByName('first-contentful-paint')[0]?.startTime }
    }) }
    if (current && await page.locator('.cover-image').count()) {
      const cover = await page.locator('.cover-image').evaluate(async img => {
        await img.decode()
        return { path: new URL(img.currentSrc).pathname.slice(1), rendered: img.clientWidth }
      })
      result.coverKiB = edge.get(decodeURIComponent(cover.path)).length / 1024
      result.coverWidth = cover.rendered
      result.coverPath = cover.path
    }
    assert.deepEqual([...missing], [], '缺少首屏资源 ' + [...missing].join(','))
    assert(result.lcpMs > 0 && result.fcpMs > 0)
    // Include the time from keyboard input to one painted frame of the search UI.
    await page.evaluate(() => { window.started = performance.now() })
    await page.keyboard.press('Control+k')
    await page.locator(site === aliyun ? '#weekly-search[open]' : '.VPLocalSearchBox input').first().waitFor()
    result.searchOpenMs = await page.evaluate(() => new Promise(done => {
      requestAnimationFrame(() => requestAnimationFrame(() => done(performance.now() - window.started)))
    }))
    return result
  } finally {
    await context.close()
  }
}

try {
  for (const [width, dpr] of viewports) {
    for (const name of dpr === 1 ? pages : pages.slice(0, 2)) {
      for (const [version, files] of Object.entries(versions)) {
        if (!files.has(name)) continue
        const samples = []
        for (let i = 0; i < data.runs; i++) samples.push(await measure(files, name, width, dpr))
        const median = Object.fromEntries(Object.keys(samples[0]).filter(key => typeof samples[0][key] === 'number').map(key => [
          key, +samples.map(r => r[key]).sort((a, b) => a - b)[1].toFixed(3),
        ]))
        data.samples.push({ width, dpr, name, version, median, samples })
        console.log(width, dpr, name, version, JSON.stringify(median))
      }
    }
  }
  mkdirSync('.weekly-review', { recursive: true })
  writeFileSync(current ? '.weekly-review/performance-current.json' : '.weekly-review/performance.json', JSON.stringify(data, null, 2) + '\n')
} finally {
  await browser.close()
}
