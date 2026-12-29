// All requests, including both primary hosts and the media host, stay offline.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { load } from 'cheerio'
import { baseline, inventory, sha, split, tree, verifyEdge } from './weekly-edge.mjs'
import { openChrome, productionSmoke, types, waitForSearch } from './weekly-smoke.mjs'

const [dist, candidate, mode] = process.argv.slice(2)
assert(dist && candidate && (!mode || mode === '--browser'))
const origin = 'https://static.frontend-weekly.com'
const receipt = JSON.parse(readFileSync(join(dist, 'weekly-edge.json')))
const { source, edge, summary } = split(dist, receipt.commit, origin)
const manifest = { ...summary, edge: inventory(edge) }
const local = async url => {
  const file = edge.get(decodeURIComponent(new URL(url).pathname.slice(1)))
  return file ? new Response(file) : new Response('', { status: 404 })
}
assert.equal(await verifyEdge(manifest, manifest, local), summary.media * 2)
const bytes = Buffer.from('an earlier edition')
const key = 'media/' + sha(bytes) + '/img/old.jpg'
const previous = { ...manifest, media: 1, edge: inventory(new Map([[key, bytes], ['img/old.jpg', bytes]])) }
edge.set(key, bytes)
edge.set('img/old.jpg', bytes)
assert.equal(await verifyEdge(manifest, previous, local), summary.media * 2 + 2)
edge.delete(key)
await assert.rejects(verifyEdge(manifest, previous, local), /old.jpg/)
edge.delete('img/old.jpg')
console.log('历史和当期媒体的内容摘要、原路径、不可变路径与缺图拦截通过')

async function checkHosts(browser) {
  const aliyun = tree(candidate)
  const marker = JSON.parse(aliyun.get('weekly-release.json'))
  const current = load(aliyun.get(marker.issue + '.html'))
  const count = current('main .edition-content').length
    ? current('main .edition-entry').length : current('main li > a:first-child').length
  const missing = []
  let offline = false
  let edgeSite = false
  async function transport(route) {
    const url = new URL(route.request().url())
    const path = decodeURIComponent(url.pathname.slice(1)) || 'index.html'
    let body
    if (url.origin === origin) {
      if (offline) return route.abort('blockedbyclient')
      body = edge.get(path)
    } else if (baseline.hosts.includes(url.hostname)) {
      body = (edgeSite ? edge : aliyun).get(path)
      if (path.startsWith('img/')) body ??= source.get(path)
    } else return route.abort('blockedbyclient')
    if (!body) {
      missing.push(path)
      return route.fulfill({ status: 404, body: aliyun.get('404.html'), contentType: types.get('.html') })
    }
    return route.fulfill({ body, contentType: types.get(extname(path)) ?? 'application/octet-stream' })
  }
  await productionSmoke(browser, marker.issue, join(candidate, 'weekly-release.json'), count, transport)
  edgeSite = true
  await productionSmoke(browser, marker.issue, join(candidate, 'weekly-release.json'), count, transport, 'edge')
  edgeSite = false
  const context = await browser.newContext({ serviceWorkers: 'block' })
  await context.route('**/*', transport)
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  page.on('pageerror', error => missing.push(error.message))
  for (const host of baseline.hosts) {
    const root = 'https://' + host
    await page.goto(root + '/2026/phase-4.html')
    const image = page.locator('main figure img').first()
    const share = await page.locator('meta[property="og:image"]').getAttribute('content')
    assert.equal(await image.getAttribute('src'), share)
    assert(share.startsWith(origin + '/media/') && share.endsWith('/img/bing/20261214.jpg'))
    await image.evaluate(img => img.decode())
    await waitForSearch(page, 'Dijkstra', '/2026/phase-4.html')
    const oldSize = await page.evaluate(async () => (await (await fetch('/img/bing/20261214.jpg')).arrayBuffer()).byteLength)
    assert.equal(oldSize, source.get('img/bing/20261214.jpg').length)
    offline = true
    await page.reload()
    assert((await page.locator('main').innerText()).includes('RFC 6151'))
    assert(await image.evaluate(img => img.complete && !img.naturalWidth))
    await waitForSearch(page, '写作技巧', '/2022/phase-13.html')
    offline = false
    await page.goto(root + '/2022/phase-13.html')
    const href = await page.locator('main a[href$=".pdf"]').first().getAttribute('href')
    assert(href.startsWith(origin + '/media/'))
    assert(edge.get(decodeURIComponent(new URL(href).pathname.slice(1))).equals(source.get('img/a/最实用的10个写作技巧.pdf')))
  }
  assert.deepEqual(missing, [])
  await context.close()
  console.log('两域离线模拟通过 · 历史媒体、中文 PDF、静态域中断后正文和搜索可用')
}
if (mode === '--browser') {
  const browser = await openChrome()
  try {
    await checkHosts(browser)
  } finally {
    await browser.close()
  }
}
