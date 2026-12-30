// Compare a built site with an independent snapshot of the last public release.
// Works offline. Do not regenerate the expected values from the new renderer.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { load } from 'cheerio'
import sharp from 'sharp'
import { canonicalPaths, readEditions, publishedYears } from './editions.mjs'
import { authoredDigest } from './verify-legacy.mjs'
import { redirects } from './legacy-media-rules.mjs'
import { inventory, sha, tree, split } from './weekly-edge.mjs'
import { sealRelease } from './weekly-site-release.mjs'
import { illustrationReferences } from './issue-input.mjs'
import { fontAudit } from './check-reader-fonts.mjs'

const baseline = JSON.parse(readFileSync(new URL('../docs/astro-migration-baseline.json', import.meta.url)))
const sponsor = JSON.parse(readFileSync(new URL('../src/home-sponsor.json', import.meta.url)))
const { origin, mediaOrigin } = baseline.source
const editions = readEditions()
const paths = canonicalPaths(editions)
const parameters = process.argv.slice(2)
const report = parameters.at(-1) === '--report'
if (report) parameters.pop()
assert(parameters.length <= 2, 'check-site.mjs DIST [CANDIDATE] [--report]')
const [siteDir = 'dist', candidateDir] = parameters
const reportRows = []
const dist = resolve(siteDir)
const receipt = JSON.parse(readFileSync(resolve(dist, 'weekly-edge.json')))
const site = split(dist, receipt.commit, mediaOrigin)
const { source, edge, aliyun } = site
for (const path of source.keys()) {
  // Only versioned code and fonts may enter the immutable Edge cache.
  if (path.startsWith('_astro/')) {
    assert.match(path, /^_astro\/(?:serif\.[0-9a-f]{16}\.woff2|[\w.-]+\.[\w-]{8}\.(?:css|js))$/)
  }
}
const identity = sealRelease({ ...site, aliyun: new Map(aliyun) }, editions.at(-1).key)
assert.deepEqual(JSON.parse(readFileSync(resolve(dist, 'weekly-release.json'))), identity)
const files = candidateDir ? tree(resolve(candidateDir)) : source
const fromAliyun = Boolean(candidateDir)
if (fromAliyun) {
  const release = JSON.parse(files.get('weekly-release.json'))
  assert.equal(release.commit, receipt.commit, 'Candidate is from another commit')
  assert.equal(release.issue, editions.at(-1).key)
  assert.equal(release.edge.build, receipt.build, 'Candidate build mismatch')
  assert.equal(release.edge.inventorySha256, receipt.inventorySha256)
  const cover = Object.keys(release.files).find(path => path.startsWith('img/bing/'))
  assert(cover && source.has(cover))
  aliyun.set(cover, source.get(cover))
  assert.equal(sha(JSON.stringify(inventory(aliyun))), release.edge.candidateBeforeManifestSha256)
  for (const [path, digest] of Object.entries(release.files)) assert.equal(sha(aliyun.get(path)), digest)
  aliyun.set('weekly-release.json', files.get('weekly-release.json'))
  assert.deepEqual(inventory(files), inventory(aliyun), 'Unexpected Aliyun files or content')
}
const primary = new Set(paths.map(path => origin + path))
const aliases = publishedYears(editions).map(year => '/' + year + '/index.html')
const expectedPages = [...paths.map(path => path === '/' ? '/index.html' : path), '/404.html', ...aliases]
const actualPages = [...files.keys()].filter(path => path.endsWith('.html')).map(path => '/' + path)
assert.deepEqual(actualPages.sort(), expectedPages.sort(), 'The output must match the full registered set')
const get = path => {
  const bytes = files.get(path.replace(/^\//, ''))
  assert(bytes?.length, 'Empty/missing file ' + path)
  return bytes.toString()
}
const unique = (values, expected, label) => {
  assert.equal(new Set(values).size, values.length, label + ': duplicates')
  assert.deepEqual([...values].sort(), [...expected].sort(), label)
}
const httpUrl = path => origin + (path === '/index.html' ? '/' : path)
const allIds = new Map()
const references = []
const titles = new Set()
const descriptions = new Set()
const json = (node, name) => {
  assert.equal(node.length, 1, 'Expected one JSON-LD block ' + name)
  return JSON.parse(node.text())
}

function originalPath(raw) {
  const url = new URL(raw, origin)
  if (url.origin === mediaOrigin) {
    const match = decodeURIComponent(url.pathname).match(/^\/media\/([a-f0-9]{64})\/(img\/.+)$/)
    assert(match && edge.has(match[2]) && sha(edge.get(match[2])) === match[1], 'Unknown Edge URL ' + raw)
    return '/' + match[2] + url.search
  }
  return decodeURIComponent(url.pathname) + url.search
}

const thumbnails = new Map()
function checkSources(image, src, maxWidth, full) {
  assert(image.attr('sizes') && Number.isInteger(maxWidth) && maxWidth > 0)
  const candidates = new Map()
  for (const width of [320, 640, 800, 1100, 1360]) {
    if (width > 640 && (!full || width >= maxWidth)) continue
    const file = '/img/previews/' + (width === 640 ? '' : width + '/') + src.slice(5) + '.webp'
    const actualWidth = Math.min(width, maxWidth)
    thumbnails.set(file, actualWidth)
    candidates.set(actualWidth, file)
  }
  if (full) candidates.set(maxWidth, src)
  const actual = image.attr('srcset').split(', ').map(item => {
    const [url, width] = item.split(' ')
    if (fromAliyun) assert.equal(new URL(url).origin, mediaOrigin)
    return [originalPath(url).split('?')[0], width]
  })
  assert.deepEqual(actual, [...candidates].map(([width, file]) => [file, width + 'w']), 'Cover variants ' + src)
}

function checkLegacy(path, $) {
  const old = baseline.html[path]
  if (!old) return
  const ids = [...old.ids, ...(baseline.vuepressOnlyIds[path] ?? []), ...(baseline.devOnlyTargets[path] ?? [])]
  for (const id of ids) assert(allIds.get(path).has(id), 'Missing old target ' + path + '#' + id)
  if (old.markdownSha256) {
    const src = path.slice(1).replace(/\.html$/, '.md')
    assert.equal(sha(readFileSync(src)), old.markdownSha256, 'Historical source changed ' + src)
  }
  // The homepage has its own editorial layout and footer, and 404 is a template.
  if (path === '/index.html' || path === '/404.html') return { ids: ids.length, links: 0 }
  // Compare with the frozen snapshot by restoring just the retired notice on a copy.
  const hadNotice = old.ids.includes('前端周刊')
  const snapshot = hadNotice ? load($.html('main')) : $
  if (hadNotice) {
    const targets = 'article.legacy-content > span#前端周刊:empty + span#link-5c1a106725bb:empty:last-child'
    assert.equal(snapshot(targets).length, 1, 'Missing closing bookmarks ' + path)
    snapshot('article.legacy-content').append('前端周刊更新内容请访问<a href="https://frontend-weekly.com/">《前端周刊》</a>')
  }
  assert.equal(authoredDigest(snapshot, path), old.bodySha256, 'Historical body changed ' + path)
  const images = $('main img[src]').toArray().map(img => originalPath($(img).attr('src')))
  assert.deepEqual(images, old.images, 'Media order or parameters changed ' + path)
  const links = snapshot('main a[href]').toArray().map(a => snapshot(a).attr('href'))
    .map(href => {
      if (!href.startsWith('/img/')) return href
      const digest = baseline.mediaSha256[decodeURIComponent(href).split('?')[0]]
      assert(digest, path + ' ' + href)
      return mediaOrigin + '/media/' + digest + href
    }).filter(href => /^https?:\/\//i.test(href))
  assert.equal(links.length, old.links, 'Historical links ' + path)
  assert.equal(sha(JSON.stringify(links)), old.linksSha256, 'Link sequence changed ' + path)
  return { ids: ids.length, links: links.length - Number(hadNotice) }
}

function checkMeta(path, $) {
  assert.equal($('html').attr('lang'), 'zh-CN', path)
  const one = (selector, attr) => {
    const node = $(selector)
    assert.equal(node.length, 1, path + ': ' + selector)
    const value = attr ? node.attr(attr) : node.text().trim()
    assert(value, 'Empty ' + selector + ' ' + path)
    return value
  }
  const title = one('title')
  const description = one('meta[name="description"]', 'content')
  const canonical = one('link[rel="canonical"]', 'href')
  assert.equal(canonical, httpUrl(path), path)
  assert.equal(one('meta[property="og:url"]', 'content'), canonical)
  assert.equal(one('meta[property="og:title"]', 'content'), title)
  assert.equal(one('meta[property="og:description"]', 'content'), description)
  assert.equal(one('link[rel="alternate"][type="application/rss+xml"]', 'href'), '/rss.xml')
  assert.equal($('meta[name="robots"][content*="noindex"]').length, 0, path)
  const h1 = one('h1')
  assert.equal($('main').length, 1, path)
  titles.add(title)
  descriptions.add(description)
  const schema = $('script[type="application/ld+json"]')
  if (path === '/index.html') {
    const data = json(schema, path)
    assert.equal(data['@type'], 'WebSite')
    assert.deepEqual(data.alternateName, ['前端周刊', 'frontend-weekly'])
    assert($('body').text().includes('前端周刊'))
    assert.equal($('#参与维护 a').attr('href'), 'https://github.com/tower1229/frontend-weekly')
    assert.equal($('#前端路上').attr('href'), 'https://refined-x.com/')
    assert.equal(originalPath($('#微信群').attr('href')), '/img/a/refined-x.jpg')
    assert.equal(originalPath($('#qq-群-361917044').attr('href')), '/img/a/qq.jpg')
    assert.equal($('footer a[href="https://beian.miit.gov.cn/"]').length, 1)
    const displayed = $('.home-recent .issue-card a.photo-link').map((_, a) => $(a).attr('href')).get()
    $('.issue-card img').each((_, node) => {
      const image = $(node)
      const src = originalPath(image.attr('src')).replace('/img/previews/', '/img/').slice(0, -5)
      checkSources(image, src, Number(image.attr('width')), false)
    })
    assert.deepEqual(displayed, editions.slice(-7, -1).reverse().map(r => '/' + r.key + '.html'))
    assert.equal($('.home-lead .primary-link').attr('href'), '/' + editions.at(-1).key + '.html')
  }
  if (path === '/archive.html') {
    const list = json(schema, path)
    assert.equal(list.numberOfItems, editions.length)
    $('.archive-entry img').each((_, node) => {
      const image = $(node)
      const compact = originalPath(image.attr('src'))
      assert(compact.startsWith('/img/previews/320/'))
      checkSources(image, compact.replace('/img/previews/320/', '/img/').slice(0, -5), Number(image.attr('width')), false)
      assert.match(image.attr('sizes'), /94px, 146px$/)
    })
    const targets = $('main a').toArray().map(a => $(a).attr('href')).filter(url => /^\/\d{4}\/.+\.html$/.test(url))
    assert.deepEqual(targets, [...editions].reverse().map(item => '/' + item.key + '.html'))
  }
  if (/^\/\d{4}\//.test(path)) {
    const article = json(schema, path)
    assert.equal(article['@type'], 'Article')
    assert.equal(article.headline, h1, path)
    assert.equal(article.url, canonical)
    assert.equal(article.mainEntityOfPage, canonical)
    const record = editions.find(e => '/' + e.key + '.html' === path)
    assert.equal(article.datePublished, record.date)
    assert.equal($('[data-pagefind-body]').length, 1, path)
  }
  const cover = $('main figure.issue-cover img')
  if (/^\/\d{4}\//.test(path)) {
    const article = json(schema, path)
    assert.equal(article.image, $('meta[property="og:image"]').attr('content'), path)
    assert.equal(article.description, description, path)
    assert.equal(article.inLanguage, 'zh-CN', path)
    assert.equal(article.publisher.name, '开发者周刊', path)
    assert.equal(article.datePublished, $('meta[property="article:published_time"]').attr('content'))
    assert.equal(article.datePublished, $('.issue-title time').attr('datetime') ??
      (/^\/\d{4}\/\d{4}-\d{2}-\d{2}\.html$/.test(path) ? path.slice(6, -5) : undefined))
    for (const rel of ['prev','next']) {
      const index = editions.findIndex(item => '/' + item.key + '.html' === path)
      const target = editions[index + (rel === 'prev' ? -1 : 1)]
      const actual = $('.issue-pagination a[rel="' + rel + '"]').attr('href')
      assert.equal(actual, target && '/' + target.key + '.html', rel + ' ' + path)
    }
  }
  if (cover.length) {
    const image = one('meta[property="og:image"]', 'content')
    assert.equal(one('meta[name="twitter:image"]', 'content'), image)
    assert.equal(originalPath(image), originalPath(cover.attr('src')).split('?')[0], path)
    checkSources(cover, originalPath(image), Number(cover.attr('width')), true)
    assert(cover.attr('width') && cover.attr('height') && cover.attr('alt'), path)
  }
}

// Read only the published HTML, independent of the Markdown representation.
function publicArticles($, path) {
  const entries = []
  for (const element of $('.edition-section').toArray()) {
    const section = $(element)
    let introSeen = false
    for (const node of section.find('.edition-entry').toArray()) {
      const row = $(node)
      const title = row.find('h2 > a, h3 > a')
      const body = row.children('.entry-intro, .entry-comment')
      const comment = body.hasClass('entry-comment')
      const id = row.attr('id')
      assert.equal(title.length, 1, path)
      assert.equal(body.length, 1, path)
      assert(!(introSeen && comment), 'A comment is out of order ' + path)
      if (!comment) introSeen = true
      const href = title.attr('href')
      const host = new URL(href).hostname.replace(/^www\./, '')
      assert.equal(row.find('.entry-source').text(), host)
      assert(title.text().trim() && body.text().trim() && id, path)
      entries.push({ section: section.find('.section-heading h2').text().trim(),
        title: title.text().trim(), source: host, url: href, fragment: '#' + id,
        kind: comment ? 'comment' : 'intro', body: body.text().trim() })
    }
  }
  return entries
}

const expectedIllustrations = new Set()
const rssExpectations = new Map()
const fonts = fontAudit(files)
const submissionUrl = 'https://github.com/tower1229/frontend-weekly/issues/new?template=submission.yml'
const normalizedText = node => node.text().trim().replace(/\s+/g, ' ')
async function checkThumbnails() {
  const generated = [...source.keys()].filter(path => path.startsWith('img/previews/')).map(path => '/' + path)
  assert.deepEqual([...thumbnails.keys()].sort(), generated.sort(), 'Missing or unreferenced thumbnails')
  for (const [src, width] of thumbnails) {
    const image = await sharp(source.get(src.slice(1))).metadata()
    assert.equal(image.format, 'webp', src)
    assert.equal(image.width, width, src)
  }
}

let legacyLinks = 0
let compatible = 0
let indexed = 0
for (const path of expectedPages) {
  const $ = load(get(path))
  const showSponsor = path === '/index.html' && Boolean(sponsor.href.trim())
  assert.equal($('.home-sponsor').length, Number(showSponsor), path + ' sponsor placement')
  if (showSponsor) {
    const link = $('.home-lead + .home-sponsor[data-pagefind-ignore] a')
    assert.equal(link.attr('href'), sponsor.href.trim())
    assert.equal(link.attr('rel'), 'sponsored noopener noreferrer')
    assert.equal(link.find('.sponsor-label').text(), '广告')
    assert.equal(link.find('strong').text().trim(), sponsor.title.trim())
  }
  if (!aliases.includes(path)) {
    await fonts.checkPage(path, $)
    for (const container of ['.site-nav', '.site-footer']) {
      const retired = $(container).find('a[href="/tools.html"], a[href="/program.html"]')
      assert.equal(retired.length, 0, `${path} ${container} still promotes retired guides`)
      const link = $(`${container} a[href="${submissionUrl}"]`)
      assert.equal(link.length, 1, `${path} ${container} submission link`)
      assert.equal(link.text().trim(), '投稿')
      assert.equal(link.attr('target'), '_blank')
      assert.equal(link.attr('rel'), 'noopener noreferrer')
    }
  }
  const ids = $('[id]').map((_, el) => $(el).attr('id')).get()
  assert.equal(ids.length, new Set(ids).size, 'Duplicate IDs ' + path)
  allIds.set(path, new Set(ids))
  const history = checkLegacy(path, $)
  legacyLinks += history?.links ?? 0
  compatible += history?.ids ?? 0
  if (path === '/404.html') {
    assert.equal($('meta[name="robots"]').attr('content'), 'noindex')
  } else if (aliases.includes(path)) {
    assert.equal($('link[rel="canonical"]').attr('href'), origin + '/archive.html')
    assert.equal($('a').attr('href'), '/archive.html#archive-' + path.slice(1, 5))
  } else {
    checkMeta(path, $)
  }
  if ($('[data-pagefind-body]').length) indexed++
  const entries = publicArticles($, path)
  const article = $('main .issue-reading > article')
  if (article.length) {
    if (!fromAliyun && article.hasClass('edition-content')) {
      for (const name of illustrationReferences(article.html(), path.slice(1, -5))) expectedIllustrations.add(name.slice(1))
    }
    rssExpectations.set(httpUrl(path), {
      text: normalizedText(article), entries,
      cover: $('main .issue-cover img').attr('src'),
      date: $('meta[property="article:published_time"]').attr('content'),
    })
  }
  if (report) {
    const metadata = $('script[type="application/ld+json"]').text()
    const old = baseline.html[path]
    const subject = $('main').clone()
    subject.find('script,button,.issue-pagination,.issue-dateline,.reading-end').remove()
    const legacy = subject.find('a[id^="link-"]').toArray().map(el => {
      const anchor = $(el)
      return { fragment: '#' + anchor.attr('id'), url: anchor.attr('href'), title: anchor.text().trim() }
    })
    reportRows.push({ path, canonical: $('link[rel="canonical"]').attr('href'), title: $('title').text(),
      h1: $('main h1').text().trim(), description: $('meta[name="description"]').attr('content'),
      published: metadata ? JSON.parse(metadata).datePublished : undefined,
      oldTitle: old?.title, retainedAnchors: history?.ids ?? 0,
      retainedLinks: history?.links ?? 0, authoredTextVerified: Boolean(old?.bodySha256),
      legacy, entries, text: subject.text().trim().replace(/\s+/g, ' ') })
  }
  for (const [selector, attr] of [['a[href]', 'href'], ['link[href]', 'href'], ['script[src]', 'src'], ['img[src]', 'src']]) {
    $(selector).each((_, el) => {
      const raw = $(el).attr(attr)
      if (/^(?:mailto|tel):/.test(raw)) return
      const url = new URL(raw, httpUrl(path))
      if (url.origin === mediaOrigin) {
        originalPath(raw)
        return
      }
      if (url.origin !== origin) return
      const local = decodeURIComponent(url.pathname)
      const target = local.endsWith('/') ? local + 'index.html' : local
      references.push([path, target, decodeURIComponent(url.hash.slice(1))])
    })
  }
}

if (!fromAliyun) {
  const exported = [...source.keys()].filter(name => name.startsWith('img/issues/'))
  assert.deepEqual(exported.sort(), [...expectedIllustrations].sort(), 'Unregistered or missing issue illustrations')
}

for (const [from, target, id] of references) {
  assert(files.has(target.slice(1)), 'Broken local URL ' + from + ' → ' + target)
  if (id && target.endsWith('.html')) assert(allIds.get(target)?.has(id), from + ' → ' + target + '#' + id)
}
for (const [path, hash] of Object.entries(baseline.mediaSha256)) {
  assert.equal(sha(source.get(path.slice(1))), hash, 'Media changed ' + path)
  assert.equal(sha(edge.get('media/' + hash + path)), hash, path)
}
const routes = redirects(baseline)
assert.equal(routes.length, baseline.counts.matchedVuepressImages)
for (const {from, to} of routes) {
  const path = new URL(to).pathname.slice(1)
  assert.equal(sha(edge.get(path)), baseline.mediaSha256[baseline.vuepressImagesByDigest[from]], from)
}
assert.equal(titles.size, primary.size, 'Duplicate SEO titles')
assert.equal(descriptions.size, primary.size, 'Duplicate SEO descriptions')
const sitemap = load(get('sitemap.xml'), { xml: true })
unique(sitemap('loc').map((_, node) => sitemap(node).text()).get(), primary, 'Sitemap canonical URLs')
assert(get('robots.txt').includes('Sitemap: ' + origin + '/sitemap.xml'))
assert.doesNotMatch(get('llms.txt'), /\/(?:tools|program)\.html/)
for (const [, url] of get('llms.txt').matchAll(/\]\((https?:\/\/[^)]+)\)/g)) {
  assert(primary.has(url) || url === origin + '/rss.xml', 'Unknown llms.txt URL ' + url)
}
const rss = load(get('rss.xml'), { xml: true })
const guids = rss('channel item guid').map((_, el) => rss(el).text()).get()
assert.deepEqual(guids, editions.map(item => origin + '/' + item.key + '.html').reverse())
rss('item').each((_, node) => {
  const item = rss(node)
  assert.equal(item.find('link').text(), item.find('guid').text())
  const body = item.find('content\\:encoded').text()
  if (!body.trim()) throw new Error('Empty RSS body ' + item.find('guid').text())
  const html = load(body, null, false)
  for (const el of html('img[src], a[href]').toArray()) {
    const value = html(el).attr('src') ?? html(el).attr('href')
    assert(URL.canParse(value), 'Relative RSS URL ' + value)
    if (fromAliyun && value.startsWith(origin + '/img/')) throw new Error('Unrewritten media ' + value)
  }
  const guid = item.find('guid').text()
  const expected = rssExpectations.get(guid)
  assert(expected, 'Unregistered RSS item ' + guid)
  const pubDate = expected.date ? new Date(expected.date + 'T00:00:00+08:00').toUTCString() : ''
  assert.equal(item.find('pubDate').text(), pubDate, guid)
  assert.deepEqual(publicArticles(html, guid), expected.entries, 'RSS entry order or text mismatch ' + guid)
  if (expected.cover) {
    const photo = html.root().children().first()
    assert(photo.is('figure'), 'Missing RSS cover ' + guid)
    assert.equal(photo.find('img').attr('src'), new URL(expected.cover, guid).href, guid)
    photo.remove()
  }
  assert.equal(normalizedText(html.root()), expected.text, 'RSS body mismatch ' + guid)
})
const entry = [...files.keys()].find(file => file.endsWith('/pagefind-entry.json'))
assert.equal(JSON.parse(get(entry)).languages['zh-cn'].page_count, indexed)
assert.equal(indexed, editions.length + 2)
assert.equal(compatible, baseline.counts.headingIds + baseline.counts.vuepressOnlyIds + baseline.counts.devOnlyTargets)
await checkThumbnails()
const fontStats = fonts.finish()
if (report) {
  mkdirSync('.weekly-review', { recursive: true })
  const name = fromAliyun ? 'aliyun' : 'site'
  writeFileSync('.weekly-review/' + name + '.json', JSON.stringify({ receipt, pages: reportRows }, null, 2) + '\n')
}
console.log(JSON.stringify({
  target: fromAliyun ? 'aliyun' : 'static', html: actualPages.length, canonical: primary.size, issues: editions.length,
  anchors: compatible, legacyLinks, checkedReferences: references.length, media: Object.keys(baseline.mediaSha256).length,
  thumbnails: thumbnails.size,
  aliases: routes.length, uniqueTitles: titles.size, uniqueDescriptions: descriptions.size, searchPages: indexed, rss: guids.length,
  ...fontStats,
}))
