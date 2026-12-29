// Both origins serve one release identity. The two inventories, not a DNS
// response or a branch name, define the bytes expected on each provider.
import assert from 'node:assert/strict'
import { load } from 'cheerio'
import { readEditions } from './editions.mjs'
import { inventory, sha } from './weekly-edge.mjs'

export function sealRelease({source, edge, aliyun, summary}, issue) {
  const {commit, origin} = summary
  const page = issue + '.html'
  const issueNumber = value => {
    const [,year,number] = value.match(/^(\d{4})\/phase-(\d+)\.html$/)
    return [Number(year), Number(number)]
  }
  const [year, number] = issueNumber(page)
  for (const path of source.keys()) {
    if (!/^\d{4}\/phase-\d+\.html$/.test(path)) continue
    const [y,n] = issueNumber(path)
    assert(y < year || (y === year && n <= number), 'Later draft in build: ' + path)
  }
  const current = load(aliyun.get(page))
  const home = load(aliyun.get('index.html'))
  const image = current('meta[property="og:image"]').attr('content')
  for (const $ of [current, home]) {
    assert.equal($('meta[property="og:image"]').length, 1)
    assert.equal($('meta[property="og:image"]').attr('content'), image)
    assert.equal($('main figure img').first().attr('src'), image)
  }
  assert(home('main a').toArray().some(a => home(a).attr('href') === '/' + page))
  assert(image?.startsWith(origin + '/media/'))
  const cover = new URL(image).pathname.match(/^\/media\/[a-f0-9]{64}\/(img\/bing\/\d{8}\.(?:jpe?g|png|webp))$/)?.[1]
  assert(cover && source.has(cover))
  assert.equal(image, origin + '/media/' + sha(source.get(cover)) + '/' + cover)
  // Keep the current cover locally as well as on the immutable media host.
  aliyun.set(cover, source.get(cover))
  const files = Object.fromEntries(['index.html', page, cover].map(n => [n, sha(aliyun.get(n))]))
  // The standby may skip several weeks. Only release-registered, consecutive
  // pages may fill the gap. The common marker is sealed inside the signed ZIP.
  const keys = readEditions().map(record => record.key)
  const start = keys.indexOf('2026/phase-6')
  assert(start >= 0 && keys.at(-1) === issue, 'Release registry differs from the selected issue')
  const issueSequence = keys.slice(start)
  for (const key of issueSequence) assert(aliyun.has(key + '.html'), 'Missing published issue ' + key)
  const entryCount = current('main .edition-content').length
    ? current('main .edition-entry').length : current('main li > a:first-child').length
  const readback = {commit, issue, issueSequence, entryCount, files, edge:{origin, image, build:summary.build,
    inventorySha256:sha(JSON.stringify(inventory(edge))),
    candidateBeforeManifestSha256:sha(JSON.stringify(inventory(aliyun)))}}
  aliyun.set('weekly-release.json', Buffer.from(JSON.stringify(readback) + '\n'))
  return readback
}
