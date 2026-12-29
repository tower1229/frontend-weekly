// Use a clean Chrome context and intercept every request in local mode.
import assert from 'node:assert/strict'
import { readFile, realpath } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const preview = 'http://127.0.0.1:4173'
const primary = 'https://frontend-weekly.com'
const secondary = 'https://www.frontend-weekly.com'
const media = 'https://static.frontend-weekly.com'
export const types = new Map(Object.entries({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm',
}))

export function openChrome() {
  const packagePath = process.env.PLAYWRIGHT_CORE
  const fallback = join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core')
  let playwright
  if (packagePath) {
    playwright = require(packagePath)
  } else {
    try {
      playwright = require('playwright-core')
    } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') throw error
      playwright = require(fallback)
    }
  }
  return playwright.chromium.launch({ channel: 'chrome', headless: true })
}

function fileName(pathname) {
  const path = decodeURIComponent(pathname)
  return path.endsWith('/') ? path + 'index.html' : path
}

async function readCandidateFile(root, path) {
  const candidate = resolve(root, '.' + path)
  if (!candidate.startsWith(root + sep)) return undefined
  try {
    const file = await realpath(candidate)
    if (file.startsWith(root + sep)) return await readFile(file)
  } catch (error) {
    if (!['ENOENT', 'EISDIR', 'ENOTDIR'].includes(error.code)) throw error
  }
}

// Serve candidate bytes directly through browser interception. This leaves the
// build output intact and also keeps assets, WASM and scripts off the network.
export async function localContext(browser, directory, { fixtures = new Map(), ...options } = {}) {
  const root = await realpath(directory)
  const missing = await readFile(join(root, '404.html'))
  const context = await browser.newContext({ ...options, baseURL: preview, serviceWorkers: 'block' })

  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== preview && url.origin !== media) return route.abort('blockedbyclient')

    const path = fileName(url.pathname)
    const fixture = url.origin === preview ? fixtures.get(path) : undefined
    const body = fixture ?? await readCandidateFile(root, path)
    if (body === undefined) {
      return route.fulfill({ status: 404, contentType: types.get('.html'), body: missing })
    }
    return route.fulfill({
      status: 200,
      contentType: types.get(extname(path)) ?? 'application/octet-stream',
      body,
    })
  })
  return context
}

export async function waitForSearch(page, term, expectedPath) {
  await page.getByRole('button', { name: '搜索周刊', exact: true }).click()
  const search = page.getByRole('dialog', { name: '搜索周刊' })
  await search.getByRole('searchbox').fill(term)
  await search.getByRole('status').filter({ hasText: '相关内容' }).waitFor()
  await search.locator(`a[href*="${expectedPath}"]`).first().waitFor()
  await page.keyboard.press('Escape')
  await search.waitFor({ state: 'hidden' })
}

async function latestFromHome(page) {
  await page.getByRole('link', { name: /ICP/ }).waitFor()
  const read = page.getByRole('link', { name: '阅读本期', exact: true })
  const href = await read.getAttribute('href')
  assert.match(href ?? '', /^\/\d{4}\/(?:phase-\d+|\d{4}-\d{2}-\d{2})\.html$/)
  await read.click()
  await page.waitForURL((url) => url.pathname === href)
  return href
}

async function checkCover(page, expectedSource, edgeSite = false) {
  const images = page.locator('main img')
  const cover = images.first()
  await cover.waitFor({ state: 'visible' })
  const rendered = await cover.evaluate(async (image) => {
    await image.decode()
    const choices = image.srcset.split(', ').filter(Boolean).map(item => new URL(item.split(' ')[0], image.baseURI).href)
    return { src: image.src, width: image.naturalWidth, selected: image.currentSrc, choices }
  })
  assert(rendered.width > 0)
  assert(rendered.choices.includes(rendered.selected), '封面没有选用已验证的资源')
  assert.equal(new URL(rendered.selected).origin, new URL(rendered.src).origin)
  const share = edgeSite ? expectedSource.replace(secondary, primary) : expectedSource
  assert.equal(await page.locator('meta[property="og:image"]').getAttribute('content'), share ?? rendered.src.replace(preview, primary))
  if (expectedSource) {
    assert.equal(rendered.src, expectedSource)
    for (const image of await images.all()) {
      // Only decode managed media. An illustration hosted by a third party is
      // deliberately blocked in this isolated browser, even during readback.
      const url = new URL(await image.getAttribute('src'), page.url())
      if (![primary, secondary, media].includes(url.origin)) continue
      const src = await image.evaluate(async (element) => {
        element.loading = 'eager'
        await element.decode()
        return element.src
      })
      assert.equal(new URL(src).origin, edgeSite ? new URL(page.url()).origin : media)
    }
  }
}

async function localSmoke(browser, directory) {
  const context = await localContext(browser, directory)
  try {
    const page = await context.newPage()
    await page.goto('/')
    const issue = await latestFromHome(page)
    await page.getByRole('heading', { level: 1 }).waitFor()
    await checkCover(page)
    await waitForSearch(page, '写作技巧', '/2022/phase-13.html')
    await page.goto('/2020/phase-6.html')
    assert(await page.locator('[id="前端周刊-2020-6期"]').count() === 1)
    const rss = await page.evaluate(async () => {
      const response = await fetch('/rss.xml')
      const xml = new DOMParser().parseFromString(await response.text(), 'application/xml')
      return {
        status: response.status,
        root: xml.documentElement.localName,
        entries: xml.querySelectorAll('item, entry').length,
        errors: xml.querySelectorAll('parsererror').length,
      }
    })
    assert.equal(rss.status, 200)
    assert(['rss', 'feed'].includes(rss.root) && rss.entries > 0 && rss.errors === 0)
    assert.equal((await page.goto('/缺页浏览器检查.html')).status(), 404)
    await page.getByRole('heading', { name: '找不到此页' }).waitFor()
    console.log(`本地 Chrome 冒烟通过 · ${issue}、封面、搜索、旧锚点、RSS、404`)
  } finally {
    await context.close()
  }
}

export async function productionSmoke(browser, issue, marker, count, localRoute, provider = 'aliyun') {
  assert(['edge', 'aliyun'].includes(provider))
  const { edge } = JSON.parse(await readFile(marker, 'utf8'))
  assert(typeof edge?.image === 'string' && new URL(edge.image).origin === media, '发布回执缺少静态域封面')
  const context = await browser.newContext({ serviceWorkers: 'block' })
  await context.route('**/*', localRoute ?? ((route) => {
    const origin = new URL(route.request().url()).origin
    return [primary, secondary, media].includes(origin) ? route.continue() : route.abort('blockedbyclient')
  }))
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(20_000)
    await page.goto(primary + '/')
    const modern = await page.locator('.home-lead').count() > 0
    const target = '/' + issue + '.html'

    if (modern) {
      assert.equal(await latestFromHome(page), target)
    } else {
      await page.getByRole('link', { name: /ICP/ }).waitFor()
      await page.getByRole('link', { name: issue, exact: true }).click()
    }

    const title = issue.replace('/phase-', '-')
    const check = async () => {
      const heading = page.getByRole('heading', { level: 1 })
      await heading.waitFor()
      if (!modern) assert.match(await heading.innerText(), new RegExp(title + ' 期'))
      const onEdge = provider === 'edge'
      const path = new URL(edge.image).pathname.replace(/^\/media\/[a-f0-9]{64}/, '')
      assert(path.startsWith('/img/bing/'))
      await checkCover(page, onEdge ? new URL(path, page.url()).href : edge.image, onEdge)
      const edition = (await page.locator('main .edition-content').count()) > 0
      const entries = page.locator(edition ? 'main .edition-entry' : 'main li > a:first-child')
      assert.equal(await entries.count(), count)
    }

    await check()
    if (modern) {
      await waitForSearch(page, (await page.getByRole('heading', { level: 1 }).innerText()).trim(), target)
    } else {
      await page.getByRole('button', { name: 'Search', exact: true }).click()
      await page.getByRole('searchbox').fill('前端周刊：' + title + ' 期')
      await page.getByRole('option', { name: new RegExp(title + ' 期') }).first().waitFor()
    }
    await page.goto(secondary + target)
    await check()
    console.log((localRoute ? '本地模拟' : '正式') + '双域 Chrome 冒烟通过 · 备案、导航、正文、搜索、图片与分享图')
  } finally {
    await context.close()
  }
}

async function main([mode, input, count, ...extra]) {
  const online = /^\d{4}\/phase-[1-9]\d*$/.test(mode ?? '') && Boolean(input) && /^\d+$/.test(count ?? '')
  const local = mode === '--local' && Boolean(input) && count === undefined
  const check = mode === '--check' && input === undefined
  if (extra.length || (!online && !local && !check)) {
    throw new Error('用法：weekly-smoke.mjs --check | --local <构建目录> | <YYYY/phase-N> <发布回执> <推荐数>')
  }

  const browser = await openChrome()
  try {
    if (local) await localSmoke(browser, input)
    if (online) await productionSmoke(browser, mode, input, Number(count), undefined, process.env.WEEKLY_TARGET)
    if (check) console.log('Chrome 可启动')
  } finally {
    await browser.close()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main(process.argv.slice(2))
}
