import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'
import test from 'node:test'
import { load } from 'cheerio'
import { buildPagesMirror, pagesBase } from './pages-mirror.mjs'

const fixtureLoader = 'pagefind/0123456789abcdef/pagefind.js'

test('Pages 单独转换浏览路径，保留构建内容、索引和正式站归属', t => {
  const root = mkdtempSync(join(tmpdir(), 'weekly-pages-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const input = join(root, 'dist')
  const output = join(root, 'pages')
  const rss = '<rss><channel><link>https://frontend-weekly.com/</link></channel></rss>'
  const json = '{"url":"https://frontend-weekly.com/","image":"https://frontend-weekly.com/img/cover.jpg"}'
  const homepage = [
    '<!doctype html><html><head>',
    '<link rel="canonical" href="https://frontend-weekly.com/">',
    '<link rel="icon" href="/favicon.svg"><link rel="alternate" href="/rss.xml" type="application/rss+xml">',
    '<link rel="stylesheet" href="/_astro/reader.css">',
    '<meta property="og:image" content="https://frontend-weekly.com/img/cover.jpg">',
    '<script type="application/ld+json">' + json + '</script>',
    '<style>@font-face{font-family:Weekly;src:url("/_astro/reader.woff2")}</style>',
    '</head><body>',
    '<a href="/2026/phase-6.html#技术实践">阅读</a><a href="/#archive">旧书签</a>',
    '<a href="https://frontend-weekly.com/program.html">明确指向正式站的链接</a>',
    '<a href="//example.test/path">外部</a><a href="#target">页内</a>',
    '<img src="/img/cover.jpg?download=1" srcset="data:image/png;base64,/9j/AA 1x, /img/cover.jpg 2x">',
    '<div style="background:url(/img/cover.jpg)"></div>',
    '<pre>&lt;a href="/code-example"&gt;示例&lt;/a&gt;</pre>',
    '<dialog data-pagefind-src="/' + fixtureLoader + '"></dialog>',
    '<script type="module">location.replace(\x60/archive.html$' + '{location.search}$' + '{location.hash}\x60)</script>',
    '</body></html>',
  ].join('')
  const compat = [
    '<!doctype html><html><head><link rel="canonical" href="https://frontend-weekly.com/archive.html">',
    '<meta http-equiv="refresh" content="0;url=/archive.html#archive-2026"></head>',
    '<body><a href="/archive.html#archive-2026">归档</a></body></html>',
  ].join('')
  const inputFiles = {
    'index.html': homepage,
    '2026/index.html': compat,
    '404.html': '<html><head><meta name="robots" content="noindex, nofollow"></head><body><a href="/">返回</a></body></html>',
    '_astro/reader.css': '.image{background:url(/img/cover.jpg)}.outside{background:url(//external.test/x.png)}',
    '_astro/reader.woff2': 'font bytes',
    'img/cover.jpg': 'original jpeg bytes',
    'media/content/img/cover.jpg': 'existing immutable alias',
    'weekly-edge.json': '{"inventorySha256":"edge-only"}',
    'rss.xml': rss,
    'sitemap.xml': '<loc>https://frontend-weekly.com/</loc>',
    'robots.txt': 'Sitemap: https://frontend-weekly.com/sitemap.xml\n',
    [fixtureLoader]: 'export const options = () => {}; export const search = () => {};',
    'pagefind/0123456789abcdef/index/fragment.pf_index': 'search fragment bytes',
  }
  for (const [path, body] of Object.entries(inputFiles)) {
    const file = join(input, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, body)
  }

  assert.throws(() => buildPagesMirror(input, join(input, 'nested')), /outside its input/)
  assert.throws(() => buildPagesMirror(input, input), /outside its input/)
  assert.deepEqual(buildPagesMirror(input, output), { pages: 3, indexes: 1 })
  assert.throws(() => buildPagesMirror(input, output), { code: 'EEXIST' })
  for (const [path, original] of Object.entries(inputFiles)) assert.equal(readFileSync(join(input, path), 'utf8'), original)

  const read = path => readFileSync(join(output, path), 'utf8')
  const $ = load(read('index.html'))
  assert.equal($('link[rel="canonical"]').attr('href'), 'https://frontend-weekly.com/')
  assert.equal($('meta[property="og:image"]').attr('content'), 'https://frontend-weekly.com/img/cover.jpg')
  assert.equal($('script[type="application/ld+json"]').text(), json)
  assert.equal($('meta[name="robots"]').attr('content'), 'noindex')
  assert.equal($('link[rel="alternate"]').attr('href'), pagesBase + '/rss.xml')
  assert.equal($('link[rel="icon"]').attr('href'), pagesBase + '/favicon.svg')
  assert.equal($('link[rel="stylesheet"]').attr('href'), pagesBase + '/_astro/reader.css')
  assert.equal($('a').first().attr('href'), pagesBase + '/2026/phase-6.html#技术实践')
  assert.equal($('a').eq(1).attr('href'), pagesBase + '/#archive')
  assert.equal($('a').eq(2).attr('href'), 'https://frontend-weekly.com/program.html')
  assert.equal($('a').eq(3).attr('href'), '//example.test/path')
  assert.equal($('a').eq(4).attr('href'), '#target')
  assert.equal($('img').attr('src'), pagesBase + '/img/cover.jpg?download=1')
  assert.equal($('img').attr('srcset'), 'data:image/png;base64,/9j/AA 1x, ' + pagesBase + '/img/cover.jpg 2x')
  assert.match($('style').text(), /url\("\/frontend-weekly\/_astro\/reader.woff2"\)/)
  assert.match($('div[style]').attr('style'), /url\(\/frontend-weekly\/img\/cover.jpg\)/)
  assert.match($('pre').text(), /href="\/code-example"/)
  assert.match($('script[type="module"]').text(), /location\.replace\(\x60\/frontend-weekly\/archive.html/)
  assert.equal($('dialog').attr('data-pagefind-src'), pagesBase + '/pagefind/0123456789abcdef/pages.js')
  const year = load(read('2026/index.html'))
  assert.equal(year('meta[http-equiv="refresh"]').attr('content'), '0;url=' + pagesBase + '/archive.html#archive-2026')
  assert.equal(year('a').attr('href'), pagesBase + '/archive.html#archive-2026')
  assert.equal(load(read('404.html'))('meta[name="robots"]').attr('content'), 'noindex, nofollow')
  assert.match(read('_astro/reader.css'), /url\(\/frontend-weekly\/img\/cover.jpg\)/)
  assert.match(read('_astro/reader.css'), /url\(\/\/external.test\/x.png\)/)
  assert.match(read('pagefind/0123456789abcdef/pages.js'), /await options\(\{ baseUrl: "\/frontend-weekly\/" \}\)/)
  for (const name of [fixtureLoader, 'pagefind/0123456789abcdef/index/fragment.pf_index', 'rss.xml',
    'sitemap.xml', 'robots.txt', 'media/content/img/cover.jpg', '_astro/reader.woff2', 'img/cover.jpg']) {
    assert.equal(read(name), inputFiles[name])
  }
  assert.throws(() => read('weekly-edge.json'), { code: 'ENOENT' })
})

// Mount the real artifact at its Pages path without listening on a socket
// or allowing requests to the Pages host or the site's external services.
if (process.env.WEEKLY_PAGES_CANDIDATE) test('实际 Pages 子路径在 Chrome 中连通导航、字体、书签和全文搜索', async () => {
  const { openChrome, types } = await import('./weekly-smoke.mjs')
  const root = resolve(process.env.WEEKLY_PAGES_CANDIDATE)
  const origin = 'http://127.0.0.1:4173'
  const base = pagesBase + '/'
  const browser = await openChrome()
  try {
    const context = await browser.newContext({ baseURL: origin, serviceWorkers: 'block' })
    const unexpected = []
    const served = new Set()
    await context.route('**/*', async route => {
      const { origin: host, pathname } = new URL(route.request().url())
      if (host !== origin) return route.abort('blockedbyclient')
      if (!pathname.startsWith(base)) {
        unexpected.push(pathname)
        return route.fulfill({ status: 404 })
      }
      const relative = decodeURIComponent(pathname.slice(base.length)) + (pathname.endsWith('/') ? 'index.html' : '')
      const file = resolve(root, relative)
      assert(file.startsWith(root + sep), pathname)
      try {
        const body = readFileSync(file)
        served.add(pathname)
        return route.fulfill({ body, contentType: types.get(extname(file)) ?? 'application/octet-stream' })
      } catch (error) {
        if (!['ENOENT', 'EISDIR'].includes(error.code)) throw error
        return route.fulfill({ status: 404, body: readFileSync(join(root, '404.html')), contentType: types.get('.html') })
      }
    })

    const page = await context.newPage()
    page.setDefaultTimeout(12_000)
    await page.goto(base)
    await page.getByRole('heading', { level: 1 }).waitFor()
    assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), 'https://frontend-weekly.com/')
    assert.equal(await page.locator('meta[name="robots"]').getAttribute('content'), 'noindex')
    const latest = page.getByRole('link', { name: '阅读本期', exact: true })
    const issue = await latest.getAttribute('href')
    assert(issue.startsWith(base))
    await latest.click()
    await page.waitForURL(url => url.pathname === issue)
    const cover = page.locator('main img').first()
    assert(await cover.evaluate(async img => { await img.decode(); return img.naturalWidth > 0 }))
    assert((await cover.getAttribute('src')).startsWith(base))
    assert(await page.evaluate(async () => {
      const loaded = await document.fonts.load('600 20px "Weekly Serif SC"', '开发者周刊')
      return loaded.length > 0 && loaded.every(font => font.status === 'loaded')
    }))

    const search = page.getByRole('dialog', { name: '搜索周刊' })
    await page.getByRole('button', { name: '搜索周刊', exact: true }).click()
    await search.getByRole('searchbox').fill('写作技巧')
    await search.getByRole('status').filter({ hasText: '相关内容' }).waitFor()
    const hit = search.locator('a[href^="' + origin + base + '2022/phase-13.html"]').first()
    await hit.click()
    await page.waitForURL(url => url.pathname === base + '2022/phase-13.html')

    await page.goto(base + '?from=old#archive-2018')
    await page.waitForURL(url => url.pathname === base + 'archive.html' && url.hash === '#archive-2018')
    assert.equal(new URL(page.url()).search, '?from=old')
    await page.goto(base + '2018/')
    await page.waitForURL(url => url.pathname === base + 'archive.html' && url.hash === '#archive-2018')
    assert(await page.locator('#archive-2018').isVisible())
    const rss = await page.evaluate(async path => {
      const response = await fetch(path)
      return response.ok ? response.text() : ''
    }, base + 'rss.xml')
    assert.match(rss, /<link>https:\/\/frontend-weekly\.com\//)
    assert.equal((await page.goto(base + 'missing.html')).status(), 404)
    assert((await page.locator('main a').first().getAttribute('href')).startsWith(base))

    for (const path of [/_astro\/.*\.css$/, /_astro\/.*\.woff2$/, /pagefind\/.*\/pages\.js$/, /pagefind\/.*\.(?:pf_fragment|pagefind)$/]) {
      assert([...served].some(value => path.test(value)), 'Missing resource request ' + path)
    }
    assert.deepEqual(unexpected, [])
    await context.close()
  } finally {
    await browser.close()
  }
})
