// Offline derivative of one immutable VitePress dist. No upload or activation.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

export const sha = data => createHash('sha256').update(data).digest('hex')
export const baseline = JSON.parse(readFileSync(new URL('../deploy/aliyun/legacy-phase4-baseline.json', import.meta.url)))
export const inventory = files => [...files].map(([name, data]) => [name, data.length, sha(data)]).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)
const size = files => [...files.values()].reduce((total, data) => total + data.length, 0)

export function split(dist, commit, origin) {
  assert.match(commit, /^[a-f0-9]{40}$/)
  assert.equal(new URL(origin).origin, origin)
  assert.match(origin, /^https:\/\/[a-z0-9.-]+$/)
  assert(!baseline.hosts.includes(new URL(origin).hostname))
  const source = new Map()
  const derived = new Map()
  function scan(dir) {
    for (const entry of readdirSync(join(dist, dir), {withFileTypes:true})) {
      assert(!entry.name.startsWith('.') && !entry.isSymbolicLink())
      const name = join(dir, entry.name)
      if (entry.isDirectory()) scan(name)
      else {
        assert(entry.isFile() && !/[?#%\\]/.test(name))
        if (name === 'weekly-edge.json' || name.startsWith('media/')) {
          derived.set(name, sha(readFileSync(join(dist,name))))
          continue
        }
        assert.match(name, /^(?:img\/.+\.(?:png|gif|jpe?g|webp|pdf)|assets\/.+\.(?:css|js|woff2)|.+\.html|sitemap\.xml|hashmap\.json)$/i)
        source.set(name, readFileSync(join(dist, name)))
      }
    }
  }
  scan('')
  assert(!source.has('docs/weekly-production.html'), 'Rebuild without operational documentation')
  const entries = inventory(source)
  if (commit === baseline.sourceCommit) {
    assert.deepEqual(entries, [...baseline.entries].sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0))
  }
  const media = new Map([...source].filter(([n]) => n.startsWith('img/')))
  assert(media.size && source.has('index.html') && source.has('hashmap.json'))
  const edge = new Map(source)
  const aliyun = new Map()
  const paths = new Map()
  for (const [name, data] of media) {
    const key = 'media/' + sha(data) + '/' + name
    edge.set(key, data)
    paths.set(name, origin + '/' + encodeURI(key))
  }

  // Namespace every JS bundle, including lean pairs, metadata and dynamic imports.
  // A rewritten module must never reuse an old immutable URL.
  const build = sha(JSON.stringify([commit, origin, entries]))
  if (derived.size) {
    assert.equal(derived.size, media.size + 1)
    for (const [name, data] of edge) {
      if (!source.has(name)) assert.equal(derived.get(name), sha(data), name)
    }
    const receipt = {commit,build,inventorySha256:sha(JSON.stringify(inventory(edge)))}
    assert.equal(derived.get('weekly-edge.json'), sha(JSON.stringify(receipt)+'\n'), 'stale Edge receipt')
  }
  const tokens = new Map()
  for (const name of source.keys()) {
    if (!name.endsWith('.js')) continue
    const token = name.match(/\.([\w-]{8})(?:\.lean)?\.js$/)?.[1]
    assert(token, name)
    tokens.set(token, sha(build + token).slice(0,16))
  }
  const pattern = new RegExp('(?<=\\.)(' + [...tokens.keys()].join('|') + ')(?=(?:\\.lean)?\\.js)', 'g')
  const mapPattern = /(?<=\.md\\?":\\?")[\w-]{8}(?=\\?")/g
  const rename = value => value.replace(pattern, token => tokens.get(token))
  const referenced = new Set()
  for (const [name, data] of source) {
    if (media.has(name)) continue
    let body = data
    if (/\.(js|html|json|css)$/.test(name)) {
      let text = rename(data.toString())
      if (name === 'hashmap.json' || name.startsWith('assets/chunks/metadata.')) {
        text = text.replace(mapPattern, token => tokens.get(token) ?? token)
      }
      text = text.replace(/(["'`(])(?:https:\/\/frontend-weekly\.com)?\/(img\/[^"'`?#\s<>)\\]+)/g,
        (_, quote, raw) => {
          const path = decodeURIComponent(raw)
          assert(paths.has(path), name + ' missing ' + path)
          referenced.add(path)
          return quote + paths.get(path)
        })
      assert(!/["'`(](?:https:\/\/frontend-weekly\.com)?\/img\//.test(text), name)
      body = Buffer.from(text)
    }
    const target = name.endsWith('.js') ? rename(name) : name
    assert(!aliyun.has(target))
    if (target.startsWith('assets/') && source.has(target)) assert(body.equals(source.get(target)))
    aliyun.set(target, body)
  }
  for (const [page, hash] of Object.entries(JSON.parse(aliyun.get('hashmap.json')))) {
    for (const suffix of ['.js','.lean.js']) assert(aliyun.has('assets/' + page + '.' + hash + suffix), page)
  }
  const summary = {commit, origin, build, original:size(source), moved:size(media), remaining:size(aliyun),
    files:aliyun.size, media:media.size, referenced:referenced.size}
  return {source, edge, aliyun, summary}
}

// Retry only transport failures and explicitly transient HTTP responses.
export async function edgeBytes(url, get = fetch) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await get(url, {redirect:'error', cache:'no-store', signal:AbortSignal.timeout(20000)})
      if ([408,429,500,502,503,504].includes(response.status)) {
        await response.body?.cancel()
        throw new Error('Temporary HTTP ' + response.status)
      }
      assert.equal(response.status, 200, url)
      return Buffer.from(await response.arrayBuffer())
    } catch (error) {
      if (attempt >= 2 || error.code === 'ERR_ASSERTION' ||
          !(error.name === 'TimeoutError' || error instanceof TypeError || error.message.startsWith('Temporary HTTP'))) throw error
      await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt))
    }
  }
}

export async function verifyEdge(manifest, previous, get = fetch) {
  assert.match(manifest.origin, /^https:\/\/[a-z0-9.-]+$/)
  assert.equal(previous.origin, manifest.origin)
  const checks = new Map()
  for (const version of [previous, manifest]) {
    const items = version.edge.filter(([name]) => name.startsWith('media/'))
    const original = new Map(version.edge.filter(([name]) => name.startsWith('img/')).map(([n,,h]) => [n,h]))
    assert(items.length && items.length === version.media)
    for (const [name,,digest] of items) {
      assert(name.startsWith('media/' + digest + '/img/') && !name.includes('..'))
      const path = name.slice(71)
      assert.match(digest,/^[a-f0-9]{64}$/)
      assert.equal(original.get(path), digest, path)
      if (checks.has(path)) assert.equal(checks.get(path),digest,'immutable media changed: '+path)
      checks.set(path,digest)
      checks.set(name, digest)
    }
  }
  const queue = checks.entries()
  let done = 0, failure
  async function worker() {
    while (!failure) {
      const item = queue.next()
      if (item.done) return
      const [name, digest] = item.value
      try {
        const bytes = await edgeBytes(manifest.origin + '/' + encodeURI(name), get)
        assert.equal(sha(bytes), digest, name)
        if (++done % 50 === 0) console.log('Edge media', done, '/', checks.size)
      } catch (error) { failure ??= error }
    }
  }
  await Promise.all(Array.from({length:6}, worker))
  if (failure) throw failure
  return checks.size
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, input, commit, origin, out] = process.argv.slice(2)
  if (mode === 'verify') {
    const read = path => JSON.parse(readFileSync(path))
    console.log('Verified media:', await verifyEdge(read(input), read(commit)))
  } else {
    assert.equal(mode, 'prepare', 'prepare DIST SHA HTTPS_ORIGIN NEW_DIR | verify CURRENT_JSON PREVIOUS_JSON')
    const {summary, edge, aliyun} = split(input, commit, origin)
    mkdirSync(out)
    for (const [tree, files] of Object.entries({edge, aliyun})) {
      for (const [name, data] of files) {
        const path = join(out, tree, name)
        mkdirSync(dirname(path), {recursive:true})
        writeFileSync(path, data, {flag:'wx'})
      }
    }
    writeFileSync(join(out,'inventory.json'), JSON.stringify({...summary, edge:inventory(edge), aliyun:inventory(aliyun)}, null, 2))
    console.log(summary)
  }
}
