// Query the real compressed index, with an additional offline interaction test.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { buildSearchIndex } from './search-index.mjs'
import { tree } from './weekly-edge.mjs'
import { localContext, openChrome, waitForSearch } from './weekly-smoke.mjs'

const [dist, mode] = process.argv.slice(2)
assert(dist && ['draft', 'published', 'performance'].includes(mode),
  'Usage: node scripts/test-weekly-search.mjs DIST draft|published|performance')

async function checkIsolation(browser) {
  const context = await localContext(browser, dist)
  try {
    const page = await context.newPage()
    await page.goto('/')
    const result = await page.evaluate(async () => {
      const index = await import(document.querySelector('[data-pagefind-src]').dataset.pagefindSrc)
      const lookup = async term => {
        const hits = await index.search('"' + term + '"')
        return Promise.all(hits.results.map(async row => (await row.data()).url))
      }
      return { visible: await lookup('AmberBibliography'), hidden: await lookup('MarigoldConfidential') }
    })
    assert.deepEqual(result.visible, mode === 'published' ? ['/2027/phase-1.html'] : [])
    assert.deepEqual(result.hidden, [])
    if (mode === 'published') await waitForSearch(page, 'AmberBibliography', '/2027/phase-1.html')
    console.log('Pagefind 索引隔离通过 ·', mode, JSON.stringify(result))
  } finally {
    await context.close()
  }
}

const rankedTerm = 'orchardmirror'
const staleTerm = 'riverquartz'
const freshTerm = 'forestnotebook'
const fixtureLoader = '/pagefind/fixture/pagefind.js'
const delayedLoader = '/pagefind/fixture/delayed.js'

async function makeFixtures(home) {
  const root = mkdtempSync(join(tmpdir(), 'weekly-search-browser-'))
  try {
    const records = [rankedTerm, rankedTerm, rankedTerm, staleTerm, freshTerm]
    const names = records.map((term, index) => {
      const path = `weekly-search-test-${index}.html`
      writeFileSync(join(root, path), `<html lang="zh-CN"><body><main data-pagefind-body>
        <h1>Search fixture ${index}</h1><p>${term}</p></main></body></html>`)
      return path
    })
    const output = join(root, 'index')
    await buildSearchIndex(root, names, output)
    const fixtures = new Map([...tree(output)].map(([name, bytes]) => [dirname(fixtureLoader) + '/' + name, bytes]))
    fixtures.set('/index.html', home.replace(/data-pagefind-src="[^"]+"/, `data-pagefind-src="${delayedLoader}"`))
    // The real runtime still searches and decodes every result. The fixture
    // only lets the test delay or reject delivery of one decoded detail.
    fixtures.set(delayedLoader, `
      import { search as nativeSearch } from './pagefind.js';
      export async function search(query) {
        const response = await nativeSearch(query);
        const gate = window.weeklySearchGate;
        if (!gate || gate.query !== query) return response;
        const load = response.results[gate.rank].data;
        response.results[gate.rank].data = async () => {
          try {
            const detail = await load();
            gate.pending = true;
            await gate.promise;
            return detail;
          } finally {
            setTimeout(() => { gate.finished = true; });
          }
        };
        return response;
      }
    `)
    return fixtures
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

async function gateDetail(page, input, query, rank) {
  await input.clear()
  await page.evaluate(({ query, rank }) => {
    window.weeklySearchGate = { query, rank, ...Promise.withResolvers() }
  }, { query, rank })
  await input.fill(query)
  await page.waitForFunction(() => window.weeklySearchGate.pending)
  return async (fail = false) => {
    await page.evaluate(fail => {
      const gate = window.weeklySearchGate
      if (fail) gate.reject(new Error('Fixture detail unavailable'))
      else gate.resolve()
    }, fail)
    await page.waitForFunction(() => window.weeklySearchGate.finished)
  }
}

async function checkInteractions(browser, home) {
  const context = await localContext(browser, dist, { fixtures: await makeFixtures(home) })
  try {
    const page = await context.newPage()
    await page.goto('/')
    const nativePaths = await page.evaluate(async ({ fixtureLoader, rankedTerm, freshTerm }) => {
      const index = await import(fixtureLoader)
      const paths = async term => Promise.all((await index.search(term)).results.map(async row => (await row.data()).url))
      return { ranked: await paths(rankedTerm), fresh: await paths(freshTerm) }
    }, { fixtureLoader, rankedTerm, freshTerm })
    const { ranked, fresh } = nativePaths
    assert.equal(ranked.length, 3)
    assert.equal(fresh.length, 1)
    const trigger = page.getByRole('button', { name: '搜索周刊', exact: true })
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: '搜索周刊' })
    const input = dialog.getByRole('searchbox')
    const status = text => dialog.getByRole('status').filter({ hasText: text })
    const links = dialog.locator('.search-results a')
    const paths = () => links.evaluateAll(anchors => anchors.map(link => link.pathname))

    const first = await gateDetail(page, input, rankedTerm, 0)
    await links.nth(1).waitFor()
    await status('正在加载更多结果…').waitFor()
    assert.deepEqual(await paths(), ranked.slice(1))
    await input.press('ArrowDown')
    const focusedLink = await page.evaluateHandle(() => document.activeElement)
    assert.equal(await focusedLink.evaluate(link => link.pathname), ranked[1])
    await first()
    await status(/^相关内容$/).waitFor()
    assert.deepEqual(await paths(), ranked)
    assert(await focusedLink.evaluate(link => link === document.activeElement))
    await focusedLink.dispose()

    const failed = await gateDetail(page, input, rankedTerm, 1)
    await failed(true)
    await status('部分结果未能加载').waitFor()
    assert.deepEqual(await paths(), [ranked[0], ranked[2]])

    const stale = await gateDetail(page, input, staleTerm, 0)
    await input.fill(freshTerm)
    await status(/^相关内容$/).waitFor()
    await stale()
    assert.deepEqual(await paths(), fresh)

    const closed = await gateDetail(page, input, staleTerm, 0)
    await input.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await page.locator('[data-open-search]:focus').waitFor()
    await trigger.click()
    const recent = await paths()
    assert(recent.length > 0)
    await closed()
    await status('近期周刊').waitFor()
    assert.deepEqual(await paths(), recent)
    assert.equal(await input.inputValue(), '')
    console.log('搜索交互通过 · 渐进结果、相关性顺序、键盘焦点、详情失败、查询切换、关闭后重开')
  } finally {
    await context.close()
  }
}

async function checkPerformance(browser) {
  const home = readFileSync(join(dist, 'index.html'), 'utf8')
  const loader = home.match(/data-pagefind-src="(\/pagefind\/[a-f0-9]{16}\/pagefind\.js)"/)?.[1]
  assert(loader, 'Missing versioned Pagefind loader')
  const indexDir = dirname(loader)
  const files = tree(join(dist, indexDir.slice(1)))
  assert(![...files.keys()].some(name => /^pagefind-(?:(?:component-|modular-)?ui\.(?:js|css)|highlight\.js)$/.test(name)))
  const context = await localContext(browser, dist)
  try {
    const page = await context.newPage()
    const requests = []
    page.on('request', request => {
      const path = new URL(request.url()).pathname
      if (path.startsWith(indexDir + '/')) requests.push(path)
    })
    await page.goto('/')
    await page.getByRole('button', { name: '搜索周刊', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '搜索周刊' })
    await dialog.getByRole('status').filter({ hasText: '近期周刊' }).waitFor()
    assert.deepEqual(requests, [])
    const worker = page.waitForEvent('worker')
    await dialog.getByRole('searchbox').fill('写作技巧')
    assert.equal(new URL((await worker).url()).pathname, indexDir + '/pagefind-worker.js')
    await dialog.locator('a[href*="/2022/phase-13.html"]').first().waitFor()
    assert(requests.includes(loader))
    await dialog.locator('a[href*="/2022/phase-13.html"] mark').first().waitFor()

    const unavailable = await context.newPage()
    await unavailable.route('**' + loader, route => route.abort('failed'))
    await unavailable.goto('/')
    await unavailable.getByRole('button', { name: '搜索周刊', exact: true }).click()
    await unavailable.getByRole('searchbox').fill('写作技巧')
    await unavailable.getByRole('status').filter({ hasText: '搜索暂不可用' }).waitFor()
    await unavailable.getByRole('link', { name: '浏览历史归档' }).click()
    await unavailable.waitForURL('**/archive.html')
    console.log('版本化索引通过 · 按需加载、真实 Worker 检索、摘要高亮、不可用时转归档')
  } finally {
    await context.close()
  }
  await checkInteractions(browser, home)
}

const browser = await openChrome()
try {
  if (mode === 'performance') await checkPerformance(browser)
  else await checkIsolation(browser)
} finally {
  await browser.close()
}
