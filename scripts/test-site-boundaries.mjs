import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { load } from 'cheerio'
import { legacyIssue } from '../src/lib/legacy.ts'
import { canonicalPaths, isNext, readEditions } from './editions.mjs'
import { apacheRule, assetsRule, redirects } from './legacy-media-rules.mjs'
import { mediaUrls, tree } from './weekly-edge.mjs'

const json = name => JSON.parse(readFileSync(name))

test('历史页尾只保留旧书签，保留加群二维码及其他正文', () => {
  const source = readFileSync('2026/phase-6.md', 'utf8')
  const issue = legacyIssue('2026/phase-6', source)
  assert.equal(issue.title, '前端周刊：2026-6 期')
  const $ = load(issue.html, null, false)
  assert.equal($('#加群交流').text(), '加群交流')
  assert.equal($('img').last().attr('src'), '/img/a/refined-x.jpg')
  assert.equal(issue.communityInvite, true)
  assert.equal($('.community-invite img').attr('srcset'), '/img/a/weekly-wechat.png')
  assert.doesNotMatch($.text(), /更新内容请访问|前端周刊/)
  assert.equal($('a[href="https://frontend-weekly.com/"]').length, 0)
  for (const id of ['前端周刊', 'link-5c1a106725bb']) {
    assert.equal($('span#' + id + ':empty').length, 1)
  }
})

test('同名栏目和其他图片原样保留，不能当成微信邀请', () => {
  const source = '# 样刊\n\n## 加群交流\n\n添加好友，备注“加群”\n\n![图示](/img/a/other.jpg)'
  const issue = legacyIssue('test', source)
  const $ = load(issue.html, null, false)
  assert(!issue.communityInvite)
  assert.equal($('.community-invite').length, 0)
  assert.equal($('img').attr('src'), '/img/a/other.jpg')
  assert.equal($('img').attr('srcset'), undefined)
})

test('正文已链接首页时，书签保留在原链接且不重复', () => {
  const source = '# 样刊\n\n[原文](https://frontend-weekly.com/)\n\n' +
    '## 前端周刊\n\n更新内容请访问[《前端周刊》](https://frontend-weekly.com/)'
  const $ = load(legacyIssue('test', source).html, null, false)
  assert.equal($('[id="link-5c1a106725bb"]').length, 1)
  assert.equal($('a#link-5c1a106725bb').text(), '原文')
  assert.doesNotMatch($.text(), /更新内容请访问/)
})

test('相同标题、不同链接、附带正文或非末尾的段落均不能误删', () => {
  const heading = '## 前端周刊\n\n'
  const notice = '更新内容请访问[《前端周刊》](https://frontend-weekly.com/)'
  for (const tail of [
    heading + '这是正文。', heading + notice.replace('.com/', '.com/archive.html'),
    heading + notice + '，还有补充。', heading + notice + '\n\n下一段。', '## 别的栏目\n\n' + notice,
  ]) {
    const { html } = legacyIssue('test', '# 编者手记\n\n' + tail)
    const $ = load(html, null, false)
    assert.equal($('h2').length, 1)
    assert.equal($('a').length, tail.includes('](') ? 1 : 0)
    assert.match($.text(), /这是正文|更新内容请访问/)
  }
})

test('历史清单包含全部已发期刊，两种文件名共用同一套主网址', () => {
  const baseline = json('docs/astro-migration-baseline.json')
  const editions = readEditions()
  const paths = canonicalPaths(editions)
  for (const page of Object.keys(baseline.html)) {
    if (page !== '/404.html') assert(paths.includes(page === '/index.html' ? '/' : page), page)
  }
  assert.deepEqual(json('content/legacy-media.json'), baseline.mediaSha256)
  const legacy = editions.filter(e => e.legacy)
  assert.equal(legacy.length, baseline.counts.issues)
  assert.equal(legacy.at(-1).key, baseline.source.issue)
  assert.deepEqual(Object.fromEntries(json('content/v2-inventory.json').edge
    .filter(([n]) => n.startsWith('img/')).map(([n, , hash]) => ['/' + n, hash])), baseline.mediaSha256)
  assert.equal(isNext('2026/phase-6', '2027/phase-1'), true)
  assert.equal(isNext('2026/phase-6', '2027/phase-2'), false)
})

test('拒绝跳号、补登为旧稿、无效日期和逆序登记', t => {
  const root = mkdtempSync(join(tmpdir(), 'weekly-registry-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'content'))
  const first = { key: '2026/phase-9', legacy: true }
  const next = { key: '2026/phase-10', date: '2026-12-28' }
  const check = (...rows) => {
    writeFileSync(join(root, 'content/editions.json'), JSON.stringify(rows))
    return readEditions(root)
  }
  assert.deepEqual(check(first, next), [first, next])
  assert.throws(() => check(first, next, { key: '2026/phase-11', legacy: true }))
  assert.throws(() => check(first, { ...next, date: '2026-02-30' }))
  assert.throws(() => check(first, { ...next, key: '2026/phase-11' }))
  assert.throws(() => check(first, next, { key: '2027/phase-1', date: '2026-12-27' }))
  assert.throws(() => check(first, { ...next, key: '../draft' }))
  assert.throws(() => check(first, first))
  writeFileSync(join(root, '.hidden'), 'private')
  assert.throws(() => tree(root), /hidden/)
})

test('VuePress 旧图一对一匹配，精确规则不吞并相邻文件', () => {
  const baseline = json('docs/astro-migration-baseline.json')
  const routes = redirects(baseline)
  assert.equal(routes.length, baseline.counts.matchedVuepressImages)
  for (const rule of routes) {
    const [, expression, destination] = apacheRule(rule).match(/^RedirectMatch 301 "(.+)" "(.+)"$/)
    assert.equal(destination, rule.to)
    const pattern = new RegExp(expression)
    assert(pattern.test(rule.from))
    assert(!pattern.test(rule.from + '.bak'))
    assert(!pattern.test(rule.from.replace('.', '_')))
    const [, local, target] = assetsRule(rule).match(/^RewriteRule (\S+) (\S+) \[R=301,L\]$/)
    assert.equal(target, rule.to)
    const relative = rule.from.slice('/assets/'.length)
    const scoped = new RegExp(local)
    assert(scoped.test(relative))
    assert(!scoped.test(rule.from))
    assert(!scoped.test(relative + '.bak'))
    assert(!scoped.test(relative.replace('.', '_')))
  }
  assert.throws(() => assetsRule({ ...routes[0], from: '/img/other.png' }))
})

test('静态域只改实际媒体字段，保留示例代码、图注和参数', () => {
  const paths = new Map([['img/b.jpg', 'https://media.invalid/hash/img/b.jpg']])
  const referenced = new Set()
  const prose = '<code>&lt;img src=&quot;/img/draft.png&quot;&gt; {"image":"/img/draft.png"}</code>'
  const alt = ' alt="写作 src=&quot;/img/unused.png&quot;"'
  const tag = '<img src="/img/b.jpg?x=1&amp;y=2"' + alt + ' srcset="/img/b.jpg 1x, /img/b.jpg 2x">'
  const json = '<script type="application/ld+json">{"image":"https://frontend-weekly.com/img/b.jpg"}</script>'
  const rewrite = (text, rss = false) => mediaUrls(text, paths, referenced, rss)
  assert.equal(rewrite(prose + tag + json), prose + tag.replaceAll('/img/b.jpg', paths.get('img/b.jpg')) +
    json.replace('https://frontend-weekly.com/img/b.jpg', paths.get('img/b.jpg')))
  const rss = '<description>&lt;img src=&quot;/img/example-only.png&quot;&gt;</description>' +
    '<content:encoded>&lt;a href=&quot;/img/b.jpg&quot;&gt;&amp;lt;img src=&amp;quot;/img/draft.png&amp;quot;&amp;gt;&lt;/a&gt;</content:encoded>'
  assert.equal(rewrite(rss, true), rss.replace('/img/b.jpg', paths.get('img/b.jpg')))
  assert.deepEqual([...referenced], ['img/b.jpg'])
  assert.throws(() => rewrite('<img src="/img/draft.png">'), /Unknown public media/)
})
