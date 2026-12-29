// Build only the Aliyun preflight candidate. Does not sign, upload or activate.
import assert from 'node:assert/strict'
import {load} from 'cheerio'
import {mkdirSync, writeFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {split, inventory, sha} from './weekly-edge.mjs'

const [dist, commit, issue, output, manifestPath] = process.argv.slice(2)
assert.match(issue, /^\d{4}\/phase-[1-9]\d*$/)
const origin = 'https://static.frontend-weekly.com'
const {source, edge, aliyun, summary} = split(dist, commit, origin)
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
const readback = {commit, issue, files, edge:{origin, image, build:summary.build,
  inventorySha256:sha(JSON.stringify(inventory(edge))),
  candidateBeforeManifestSha256:sha(JSON.stringify(inventory(aliyun)))}}
aliyun.set('weekly-release.json', Buffer.from(JSON.stringify(readback) + '\n'))
mkdirSync(output)
for (const [name, data] of aliyun) {
  const path = join(output, name)
  mkdirSync(dirname(path), {recursive:true})
  writeFileSync(path, data, {flag:'wx'})
}
if (manifestPath) {
  writeFileSync(manifestPath, JSON.stringify({...summary,edge:inventory(edge),aliyun:inventory(aliyun)})+'\n',{flag:'wx'})
}
console.log(JSON.stringify(readback))
