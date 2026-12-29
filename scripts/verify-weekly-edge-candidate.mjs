// Read-only cross-check against a trusted local candidate, before any host write.
import assert from 'node:assert/strict'
import {readFileSync, readdirSync} from 'node:fs'
import {join} from 'node:path'
import {inventory, sha, verifyEdge, edgeBytes} from './weekly-edge.mjs'

const [dir, currentPath, ...older] = process.argv.slice(2)
const read = p => JSON.parse(readFileSync(p))
const current = read(currentPath)
const release = read(join(dir, 'weekly-release.json'))
const origin = 'https://static.frontend-weekly.com'
assert.equal(current.origin, origin)
assert.equal(release.edge.origin, origin)
assert.equal(current.commit, release.commit)
assert.equal(current.build, release.edge.build)
assert.equal(sha(JSON.stringify(current.edge)), release.edge.inventorySha256)
const files = new Map()
function scan(folder) {
  for (const item of readdirSync(join(dir, folder), {withFileTypes:true})) {
    const name = join(folder, item.name)
    if (item.isDirectory()) scan(name)
    else {
      assert(item.isFile())
      if (name !== 'weekly-release.json') files.set(name, readFileSync(join(dir, name)))
    }
  }
}
scan('')
assert.equal(sha(JSON.stringify(inventory(files))), release.edge.candidateBeforeManifestSha256)
for (const [name, digest] of Object.entries(release.files)) assert.equal(sha(files.get(name)), digest)
const cover = Object.keys(release.files).find(name => name.startsWith('img/bing/'))
assert(cover)
const key = 'media/' + release.files[cover] + '/' + cover
assert.equal(release.edge.image, origin + '/' + key)
assert(current.edge.some(([name,,h]) => name === key && h === release.files[cover]))
assert(files.get(release.issue + '.html').includes('property="og:image" content="' + release.edge.image + '"'))
const get = path => edgeBytes(origin + '/' + path)
assert.deepEqual(await get('weekly-release.json'), readFileSync(join(dir, 'weekly-release.json')))
const receipt = JSON.parse(await get('weekly-edge.json'))
assert.deepEqual(receipt,{commit:current.commit,build:current.build,inventorySha256:release.edge.inventorySha256})
const search = current.edge.find(([path]) => /^pagefind\/[0-9a-f]{16}\/pagefind-entry\.json$/.test(path))
assert(search, 'Missing versioned search index')
for (const name of ['index.html', release.issue+'.html', 'archive.html', 'sitemap.xml', 'rss.xml', 'robots.txt', 'llms.txt', search[0]]) {
  const expected = current.edge.find(([n])=>n===name)
  assert(expected, name)
  assert.equal(sha(await get(name==='index.html'?'':name)),expected[2],name)
}
for (const previous of older.length ? older.map(read) : [current]) {
  const count = await verifyEdge(current, previous)
  console.log('Verified Edge media:', count, 'previous:', previous.commit)
}
