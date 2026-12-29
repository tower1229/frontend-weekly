// The only public build entry point. Input is the selected checkout, never a
// preview directory or the set of Markdown files visible on this machine.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { baseline, inventory, sha, split, tree, versionOf } from './weekly-edge.mjs'
import { canonicalPaths, publishedYears, readEditions } from './editions.mjs'
import { fontLicense, withReaderFonts } from './reader-fonts.mjs'
import { sealRelease } from './weekly-site-release.mjs'
import { buildSearchIndex } from './search-index.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const args = process.argv.slice(2)
assert(!args.length || (args.length === 2 && args[0] === '--outDir' && args[1]))
const dist = resolve(root, args[1] || 'dist')
assert(!process.env.WEEKLY_PREVIEW_DRAFT, 'Draft preview is not a build input')
assert(relative(dist, root).startsWith('..'), 'Do not write into a parent of the project')
if (existsSync(dist)) {
  assert(lstatSync(dist).isDirectory(), 'Output must be a regular directory')
  assert(readdirSync(dist).length === 0 || existsSync(join(dist, 'weekly-edge.json')) ||
    (dist === resolve(root, 'dist') && existsSync(join(dist, 'index.html')) && existsSync(join(dist, '_astro'))),
  'Refusing to replace an unrelated output directory')
}

const commit = !existsSync(join(root, '.git')) && process.env.WEEKLY_ARCHIVE_COMMIT
  ? process.env.WEEKLY_ARCHIVE_COMMIT
  : execFileSync('git', ['rev-parse','HEAD'], {cwd:root,encoding:'utf8'}).trim()
assert.match(commit, /^[0-9a-f]{40}$/)
const editions = readEditions(root)
const run = (bin, args) => execFileSync(process.execPath, [join(root, 'node_modules', bin), ...args], {
  cwd: root, stdio: 'inherit', env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' },
})
run('astro/bin/astro.mjs', ['build', '--silent', '--outDir', dist])

// Build the index only from reader-visible HTML, then pin its entire directory
// (loader + dictionary + fragments). Old pages keep loading the old version.
const pages = canonicalPaths(editions).map(path => path === '/' ? 'index.html' : path.slice(1))
pages.push('404.html')
const stagedSearch = join(dist, 'pagefind-staging')
await buildSearchIndex(dist, pages, stagedSearch)
const version = versionOf(tree(stagedSearch))
mkdirSync(join(dist, 'pagefind'))
renameSync(stagedSearch, join(dist, 'pagefind', version))
const fonts = new Map()
function writeFont(url, bytes) {
  if (fonts.has(url)) assert(fonts.get(url).equals(bytes), 'Font hash collision ' + url)
  else {
    writeFileSync(join(dist, url), bytes, { flag: 'wx' })
    fonts.set(url, bytes)
  }
  return url
}
writeFileSync(join(dist, 'noto-serif-sc-license.txt'), fontLicense(), { flag: 'wx' })
for (const page of pages) {
  const path = join(dist, page)
  const html = readFileSync(path, 'utf8')
  const marker = 'data-pagefind-src="/pagefind/pagefind.js"'
  assert(html.includes(marker), 'Missing search hook ' + page)
  const indexed = html.replace(marker, 'data-pagefind-src="/pagefind/' + version + '/pagefind.js"')
  writeFileSync(path, await withReaderFonts(indexed, writeFont))
}
const site = split(dist, commit, 'https://static.frontend-weekly.com')
const {source, edge, summary} = site
sealRelease(site, editions.at(-1).key)
writeFileSync(join(dist, 'weekly-release.json'), site.aliyun.get('weekly-release.json'), {flag: 'wx'})
const expected = [...pages, ...publishedYears(editions).map(year => year + '/index.html')].sort()
assert.deepEqual([...source.keys()].filter(n => n.endsWith('.html')).sort(), expected, 'Unexpected routes')
for (const [path,,hash] of baseline.entries) {
  if (path.startsWith('img/')) assert(source.has(path) && sha(source.get(path)) === hash, 'Changed historical media ' + path)
}
for (const [name, bytes] of edge) {
  if (source.has(name)) continue
  const path = join(dist, name)
  mkdirSync(dirname(path), {recursive: true})
  writeFileSync(path, bytes, {flag:'wx'})
}
const receipt = {commit, build: summary.build, inventorySha256: sha(JSON.stringify(inventory(edge)))}
writeFileSync(join(dist,'weekly-edge.json'), JSON.stringify(receipt) + '\n', {flag:'wx'})
console.log('HTML:', expected.length, 'media:', summary.media, 'fonts:', fonts.size, 'index:', version, 'commit:', commit)
