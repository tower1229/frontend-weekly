// Re-extract the 2026 public release without installing its legacy toolchain.
// Old HTML and VuePress assets are read in memory. The frozen snapshot is never rewritten.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { load } from 'cheerio'
import { sha } from './weekly-edge.mjs'

const baseline = JSON.parse(readFileSync(new URL('../docs/astro-migration-baseline.json', import.meta.url)))
const { source } = baseline
const v2 = JSON.parse(readFileSync(new URL('../content/v2-inventory.json', import.meta.url)))
const maxBuffer = 64 * 1024 * 1024
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer }).trim()

export function archivedSite(archive, full = false) {
  const helper = `from zipfile import ZipFile
import base64, hashlib, json, sys
rows=json.load(sys.stdin)
with ZipFile(sys.argv[1]) as archive:
    if sorted(archive.namelist()) != [n for n,_,_ in rows]:
        raise ValueError('archive inventory mismatch')
    files={}
    for name,size,digest in rows:
        if archive.getinfo(name).file_size != size:
            raise ValueError(name)
        content=archive.read(name)
        if hashlib.sha256(content).hexdigest() != digest:
            raise ValueError(name)
        if sys.argv[2]=='all' or name.endswith('.html') or name in ['weekly-release.json','sitemap.xml']:
            files[name]=base64.b64encode(content).decode()
    print(json.dumps(files))`
  const data = execFileSync('python3', ['-B', '-c', helper, archive, full ? 'all' : 'pages'], {
    input: JSON.stringify(v2.aliyun), maxBuffer,
  })
  return new Map(Object.entries(JSON.parse(data)).map(([key, bytes]) => [key, Buffer.from(bytes, 'base64')]))
}

// Drop layout controls and visible duplicate metadata only. Preserve punctuation,
// body text, captions, link labels, paragraph order, quotes and code.
export function authoredDigest($, path, modern = true) {
  const main = $('main').clone()
  main.find('script, button, noscript, .header-anchor, .issue-dateline, .issue-pagination, #cover-source-caption, .reading-end').remove()
  if (modern && path === '/2018/2018-03-19.html') main.find('.issue-title h1').remove()
  return sha(main.text().replace(/[\u200b\ufeff\s]/g, ''))
}

function gitFiles(specs) {
  const bytes = execFileSync('git', ['cat-file', '--batch'], { input: specs.join('\n') + '\n', maxBuffer })
  let offset = 0
  return specs.map(spec => {
    const end = bytes.indexOf(10, offset)
    const header = bytes.toString('utf8', offset, end)
    assert.match(header, /^[a-f0-9]{40} blob [0-9]+$/, spec)
    offset = end + 1 + Number(header.split(' ').pop())
    return bytes.subarray(end + 1, offset++)
  })
}

function compareVuepress() {
  const tree = git('rev-parse', source.releaseCommit + ':docs/.vuepress/dist')
  assert.equal(tree, source.vuepressTree)
  const paths = git('ls-tree', '-r', '--name-only', tree).split('\n')
    .filter(n => n.endsWith('.html') || n.startsWith('assets/img/'))
  const files = gitFiles(paths.map(path => tree + ':' + path))
  const media = new Map(Object.entries(baseline.mediaSha256).map(([path, hash]) => [hash, path]))
  const aliases = {}
  const oldIds = {}
  paths.forEach((name, index) => {
    const path = '/' + name
    if (name.endsWith('.html')) {
      const $ = load(files[index])
      const ids = $(':header[id]').map((_, node) => $(node).attr('id')).get()
      const missing = ids.filter(id => !baseline.html[path].ids.includes(id))
      if (missing.length) oldIds[path] = missing
    } else {
      const original = media.get(sha(files[index]))
      if (original) aliases[path] = original
    }
  })
  assert.deepEqual(aliases, baseline.vuepressImagesByDigest)
  assert.deepEqual(oldIds, baseline.vuepressOnlyIds)
}

function verifyArchive(files) {
  const release = JSON.parse(files.get('weekly-release.json'))
  assert.equal(release.commit, source.releaseCommit)
  assert.equal(release.issue, source.issue)
  assert.equal(release.edge.inventorySha256, sha(JSON.stringify(v2.edge)))
  assert.equal(release.edge.candidateBeforeManifestSha256,
    sha(JSON.stringify(v2.aliyun.filter(([name]) => name !== 'weekly-release.json'))))
  assert.equal(sha(files.get('sitemap.xml')), source.sitemapSha256)
  const oldPages = [...files.keys()].filter(name => name.endsWith('.html')).map(name => '/' + name)
  assert.deepEqual(oldPages.sort(), Object.keys(baseline.html).sort())
  const sitemap = load(files.get('sitemap.xml'), { xml: true })
  const urls = sitemap('loc').map((_, node) => sitemap(node).text()).get()
  assert.deepEqual(urls.sort(), oldPages.filter(path => path !== '/404.html')
    .map(path => source.origin + (path === '/index.html' ? '/' : path)).sort())
  const paths = oldPages.filter(path => path !== '/404.html').map(path => path.slice(1, -5) + '.md')
  const originals = gitFiles(paths.map(path => source.releaseCommit + ':' + path))
  paths.forEach((file, i) => {
    assert.equal(sha(originals[i]), baseline.html['/' + file.slice(0, -3) + '.html'].markdownSha256, file)
    assert(originals[i].equals(readFileSync(file)), file)
  })
  const body = {}
  for (const path of oldPages) {
    const $ = load(files.get(path.slice(1)))
    const old = baseline.html[path]
    assert.equal($('title').text(), old.title, path)
    assert.deepEqual($(':header[id]').map((_, el) => $(el).attr('id')).get(), old.ids, path)
    const links = $('main a[href]').map((_, el) => $(el).attr('href')).get().filter(href => /^https?:\/\//i.test(href))
    assert.equal(links.length, old.links)
    assert.equal(sha(JSON.stringify(links)), old.linksSha256, path)
    const images = $('main img').map((_, el) => decodeURIComponent(($(el).attr('src') || '')
      .replace(/^https:\/\/static\.frontend-weekly\.com\/media\/[a-f0-9]{64}\//, '/'))).get()
    assert.deepEqual(images, old.images, path)
    if (!['/404.html','/index.html'].includes(path)) body[path] = authoredDigest($, path, false)
  }
  return body
}

function verifyDevAndDesign() {
  const config = git('show', source.devCommit + ':.vitepress/config.mts')
  const registered = [...config.matchAll(/link: "(\/20[0-9]{2}\/[^"]+)"/g)].map(match => match[1] + '.html')
  assert.deepEqual(registered.sort(), Object.keys(baseline.html).filter(path => path.startsWith('/20')).sort())
  const years = config.match(/for \(const year of \[([0-9, ]+)\]/)[1].split(', ')
  assert.deepEqual(years.map(year => '/' + year + '/index.html'), baseline.devYearFiles)
  const designs = 'artifacts/开发者周刊-新版设计提案/project'
  if (!existsSync(designs)) return 'not present'
  for (const [file, hash] of Object.entries(baseline.designSha256)) {
    assert.equal(sha(readFileSync(join(designs, file))), hash, file)
  }
  return '6 boards + index'
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const archive = process.env.WEEKLY_PREVIOUS_ARCHIVE || '.weekly-local/' + source.releaseCommit + '/release.zip'
  const files = archivedSite(archive)
  const body = verifyArchive(files)
  if (process.argv[2] === '--print-body-digests') {
    console.log(JSON.stringify(body))
  } else {
    for (const [path, hash] of Object.entries(body)) assert.equal(hash, baseline.html[path].bodySha256, path)
    compareVuepress()
    const design = verifyDevAndDesign()
    console.log(JSON.stringify({release: source.releaseCommit, zip: sha(readFileSync(archive)), files: v2.aliyun.length,
      pages: baseline.counts.html, bodies: Object.keys(body).length, media: v2.media, design}))
  }
}
