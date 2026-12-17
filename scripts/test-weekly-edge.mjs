import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {baseline, inventory, sha, split, verifyEdge} from './weekly-edge.mjs'

const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const origin = 'https://edge.test'
const {source, edge, aliyun, summary} = split(process.argv[2], baseline.sourceCommit, origin)
const manifest = {...summary, edge:inventory(edge)}
const fetchLocal = async url => new Response(edge.get(decodeURI(new URL(url).pathname.slice(1))))
assert.equal(await verifyEdge(manifest, manifest, fetchLocal), 216)
const old = Buffer.from('previous fixture')
const key = 'media/' + sha(old) + '/img/old.jpg'
const previous = {...manifest, media:1, edge:[[key,old.length,sha(old)],['img/old.jpg',old.length,sha(old)]]}
edge.set(key,old)
edge.set('img/old.jpg',old)
assert.equal(await verifyEdge(manifest, previous, fetchLocal), 218)
edge.delete(key)
await assert.rejects(verifyEdge(manifest, previous, fetchLocal), /old.jpg/)
const browser = await chromium.launch({channel:'chrome',headless:true})
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(6000)
  let active = aliyun, offline = false
  const failures = []
  const types = {html:'text/html; charset=utf-8',js:'application/javascript',css:'text/css',json:'application/json',
    jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',gif:'image/gif',woff2:'font/woff2',pdf:'application/pdf'}
  page.on('pageerror', error => failures.push(error.message))
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    const path = decodeURIComponent(url.pathname.slice(1)) || 'index.html'
    let body
    if (url.origin === origin) {
      if (offline) return route.abort()
      body = edge.get(path)
    } else if (baseline.hosts.includes(url.hostname)) {
      body = active.get(path)
      if (path.startsWith('assets/')) body ??= source.get(path) ?? aliyun.get(path)
      if (path.startsWith('img/')) body ??= source.get(path)
    } else return route.abort()
    if (!body) {
      failures.push(path)
      return route.fulfill({status:404})
    }
    await route.fulfill({body,contentType:types[path.split('.').pop()]})
  })
  const issue = '/2026/phase-4.html'
  async function checkIssue() {
    await page.locator('.vp-doc h1').filter({hasText:'2026-4'}).waitFor()
    assert((await page.locator('.vp-doc').innerText()).includes('RFC 6151'))
    const image = page.locator('.vp-doc img').first()
    const share = await page.locator('meta[property="og:image"]').getAttribute('content')
    assert.equal(await image.getAttribute('src'), share)
    assert(share.startsWith(origin + '/media/') && share.endsWith('/img/bing/20261214.jpg'))
    await page.waitForFunction(() => document.querySelector('.vp-doc img').complete)
    assert.equal(await image.evaluate(i => i.naturalWidth > 0), !offline)
  }
  for (const host of baseline.hosts) {
    const root = 'https://' + host
    active = aliyun
    await page.goto(root)
    await page.locator('.VPSidebar a[href="' + issue + '"]').first().click()
    await checkIssue()
    await page.locator('.VPNavBarSearch button').first().click()
    await page.locator('#localsearch-input').fill('Dijkstra')
    await page.locator('.VPLocalSearchBox a[href*="phase-4.html"]').first().waitFor()
    await page.keyboard.press('Escape')
    await page.goto(root + '/2022/phase-13.html')
    const pdf = await page.locator('.vp-doc a[href$=".pdf"]').first().getAttribute('href')
    assert(pdf.startsWith(origin + '/media/'))
    assert(edge.get(decodeURI(new URL(pdf).pathname.slice(1))).equals(source.get('img/a/最实用的10个写作技巧.pdf')))
    await page.goto(root + issue)
    await checkIssue()
    const oldLink = await page.evaluate(async () => {
      const response = await fetch('/img/bing/20261214.jpg')
      return (await response.arrayBuffer()).byteLength
    })
    assert.equal(oldLink, source.get('img/bing/20261214.jpg').length)
    offline = true
    await page.reload()
    await checkIssue()
    offline = false
    active = source
    await page.locator('.VPSidebar a[href="/2026/phase-3.html"]').first().click()
    await page.locator('.vp-doc h1').filter({hasText:'2026-3'}).waitFor()
    await page.locator('.VPSidebar a[href="' + issue + '"]').first().click()
    await checkIssue()
    await page.reload()
    assert.equal(await page.locator('.vp-doc img').first().getAttribute('src'), '/img/bing/20261214.jpg')
    assert(await page.locator('.vp-doc img').first().evaluate(i => i.naturalWidth > 0))
    console.log(host, 'OK')
  }
  assert.deepEqual(failures, [])
  console.log(summary)
} finally {
  await browser.close()
}
