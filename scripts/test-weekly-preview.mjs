// Run only on a local test fixture. Keep dynamic draft previews out of public builds.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { load } from 'cheerio'
import { isNext, readEditions, publishedYears, canonicalPaths } from './editions.mjs'

const [key, phase] = process.argv.slice(2)
const latest = readEditions().at(-1).key
const built = key === '--static'
assert(built || (isNext(latest, key) && ['empty', 'full', 'draft'].includes(phase)))
const host = '127.0.0.1'

async function checkFonts(get, html) {
  const style = load(html)('style[data-weekly-serif]').text()
  const urls = [...style.matchAll(/url\("([^"]+)"\)/g)].map(match => match[1])
  assert(urls.length > 0)
  for (const url of urls) {
    assert.match(url, built ? /^\/_astro\/serif\.[a-f0-9]{16}\.woff2$/ : /^\/_weekly-preview\/fonts\/serif\.[a-f0-9]{16}\.woff2$/)
    const response = await get(url)
    assert.equal(response.status, 200, url)
    assert.match(response.headers.get('content-type'), /^font\/woff2/)
    const bytes = Buffer.from(await response.arrayBuffer())
    assert.equal(bytes.toString('ascii', 0, 4), 'wOF2')
    if (built) assert.deepEqual(bytes, readFileSync('dist' + url))
    else assert.equal(response.headers.get('cache-control'), 'no-store')
  }
}

async function checkStatic(get, home) {
  await checkFonts(get, await home.clone().text())
  const records = readEditions()
  const expect = async (path, file, status = 200) => {
    const response = path === '/' ? home : await get(path)
    const bytes = Buffer.from(await response.arrayBuffer())
    assert.equal(response.status, status, path + ' ' + response.headers.get('location'))
    assert.equal(bytes.equals(readFileSync('dist/' + file)), true, path)
    if (file.endsWith('.html')) assert.match(response.headers.get('content-type'), /text\/html/)
  }
  for (const path of canonicalPaths(records)) await expect(path, path === '/' ? 'index.html' : path.slice(1))
  for (const year of publishedYears(records)) {
    for (const suffix of ['/', '/index.html']) await expect('/' + year + suffix, year + '/index.html')
  }
  await expect('/index.html', 'index.html')
  await expect('/' + latest + '.html?source=acceptance', latest + '.html')
  for (const path of ['rss.xml', 'sitemap.xml', 'robots.txt', 'llms.txt', 'noto-serif-sc-license.txt']) await expect('/' + path, path)
  await expect('/weekly-preview-missing-219.html', '404.html', 404)
  console.log('HTTP 本地验收通过 · 主网址、年份两种写法、带参访问、端点、真实 404')
}

async function start(preview) {
  const socket = createServer().listen(0, host)
  await once(socket, 'listening')
  const { port } = socket.address()
  socket.close()
  await once(socket, 'close')
  const commands = built ? ['node_modules/astro/bin/astro.mjs', 'preview'] : ['scripts/dev.mjs']
  const child = spawn(process.execPath, [...commands, '--ignore-lock', '--port', String(port), ...(preview ? ['--draft', key] : [])], {
    env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { log = (log + chunk).slice(-2300) })
  const close = once(child, 'close')
  try {
    const url = 'http://' + host + ':' + port
    const get = path => fetch(url + path, { redirect: 'manual', signal: AbortSignal.timeout(25000) })
    let home
    for (let attempt = 0; attempt < 90 && child.exitCode === null; attempt++) {
      try {
        home = await get('/')
        break
      } catch (error) {
        if (error.cause?.code !== 'ECONNREFUSED') throw error
        await delay(120)
      }
    }
    assert.equal(home?.status, 200, log)
    if (built) return await checkStatic(get, home)
    const html = await home.text()
    await checkFonts(get, html)
    const $ = load(html)
    const href = '/' + (preview ? key : latest) + '.html'
    assert.equal($('.home-lead .primary-link').attr('href'), href)
    assert.equal($('meta[name=robots][content=noindex]').length, Number(preview))
    for (const path of [href, '/archive.html', '/tools.html', '/program.html', '/rss.xml', '/robots.txt']) {
      const response = await get(path)
      const body = await response.text()
      assert.equal(response.status, 200, path + ' ' + response.status + ' ' + log)
      if (path === href) await checkFonts(get, body)
      if (path === href && phase === 'full') {
        assert.equal(body.includes('AmberBibliography'), preview)
        assert(!body.includes('MarigoldConfidential'))
      }
    }
    if (!preview) {
      for (const path of ['/' + key + '.html', '/img/bing/20270104.jpg']) {
        const hit = await get(path)
        assert.equal(hit.status, 404, path + ' ' + hit.status)
        await hit.body?.cancel()
      }
    }
    console.log('本机预览 ·', phase, preview ? '仅指定草稿' : '已发清单', href)
  } finally {
    if (child.exitCode === null) child.kill('SIGTERM')
    await close
  }
}

if (!built) await start(true)
await start(false)
