// The full index is compressed. Query Pagefind itself, including exact phrase matching.
import assert from 'node:assert/strict'
import { localContext, openChrome, waitForSearch } from './weekly-smoke.mjs'
const [dist, mode] = process.argv.slice(2)
assert(dist && ['draft', 'published'].includes(mode))
const browser = await openChrome()
try {
  const context = await localContext(browser, dist)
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
  await browser.close()
}
