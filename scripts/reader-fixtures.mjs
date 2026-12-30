import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { load } from 'cheerio'
import { readSubmission } from './issue-content.mjs'
import { withReaderFonts } from './reader-fonts.mjs'
import { sha } from './weekly-edge.mjs'

const project = fileURLToPath(new URL('..', import.meta.url))
export const sample = '/2026/phase-6.html'
export const fixtureBase = '/reader-fixture/'
export const paragraphs = Array.from({ length: 18 }, (_, index) =>
  `第 ${index + 1} 段。本地示例以具体操作描述工具选择，先阅读 [实验记录](https://example.invalid/record) 再对照实际表现。遇到换行的链接时，文章仍沿页面继续阅读。`)
const longIdentifier = 'browser_reader_long_identifier_'.repeat(14)
export const code = `const label = "开发者周刊";\nconsole.log(label, "${longIdentifier}");\n`
const codeBlock = ['```javascript', code.trimEnd(), '```'].join('\n')
const fixtureContent = {
  mixed: [
    '## 读代码，写代码',
    '- [源码的边界](https://example.invalid/source)\n\n> 从接口变化读懂代码的维护约束。',
    '- [保留本地回执](https://example.invalid/receipt)\n\n作者实测了 [回执的读取流程](https://example.invalid/receipt-detail)，短评也按原话保留。\n\n> 不得出现的备用摘要甲。',
    '## 把工作交给机器',
    '- [一次构建过程](https://example.invalid/build)\n\n> 记录构建、验证和清理的三个步骤。',
    '- [任务处理日志](https://example.invalid/task)\n\n作者说明了手动复核的触发条件。\n\n> 不得出现的备用摘要乙。',
    '- [复现定时行为](https://example.invalid/schedule)\n\n作者说明了周末环境的差异。\n\n> 不得出现的备用摘要丙。',
    '## 搭建自己的 Agent',
    '- [启动一个本地项目](https://example.invalid/project)\n\n> 在现有工作区中整理一次发布。',
    '- [消除编辑器噪声](https://example.invalid/editor)\n\n> 对比静态输出和编辑器提示。',
    '- [控制台里的提示](https://example.invalid/console)\n\n作者记录了自己对错误提示的取舍。\n\n> 不得出现的备用摘要丁。',
    '## 工具与订阅',
    '- [轻量阅读工具](https://example.invalid/reader)\n\n> 订阅后的内容可以保存在本地。',
  ].join('\n\n'),
  'long-review': [
    '## 独立的长评栏目',
    '- [长篇内容](https://example.invalid/long)',
    ...paragraphs,
    '> 不得出现的长评备用摘要。',
    '> 项目：[静态阅读练习](https://example.invalid/local-project) — 这是独立项目信息。',
    '> 备忘：复制时保留代码的换行。',
    codeBlock,
    '这句独立手记位于代码之后，仍可以正常阅读。',
  ].join('\n\n'),
  'no-review': '- [单条无评推荐](https://example.invalid/single)\n\n> 这是一句唯一公开的独立导读。',
  note: [
    '## 这是一篇独立手记',
    '读一份旧文件时，我把标题、段落和链接逐个放回原来的位置。下次出现路径变化，我可以用这些证据先确定哪些锚点曾经存在，再对照新页面中的可见位置。两次检查之间可以继续阅读原文。',
    '> 先读懂一小段文字，再验证它在页面中的位置。',
    codeBlock,
    '> 备忘：保留小段代码的原始换行。',
  ].join('\n\n'),
}
const fixtureTitles = {
  mixed: '一次从源码到订阅的阅读',
  'long-review': '长评应当沿页面连续阅读',
  'no-review': '单条推荐也可以独立成刊',
  note: '旧书签上的一篇手记',
}

// A local design export is optional. Only read the locked JSON rows, never run
// the design's scripts or write an example into a publication directory.
async function designExample() {
  const path = join(project, 'artifacts/开发者周刊-新版设计提案/project/Issue.dc.html')
  if (!existsSync(path)) return
  const html = await readFile(path, 'utf8')
  const baseline = JSON.parse(await readFile(join(project, 'docs/astro-migration-baseline.json')))
  assert.equal(sha(html), baseline.designSha256['Issue.dc.html'])
  const rows = html.match(/^ *\{"title":.*"domain":.*\}/gm).map(row => JSON.parse(row))
  assert.equal(rows.length, 9)
  const sections = Map.groupBy(rows, row => row.topic)
  const content = []
  for (const [topic, items] of sections) {
    content.push('## ' + topic)
    for (const item of items) {
      content.push('- [' + item.title + '](' + item.url + ')', ...item.notes, '> ' + item.intro)
    }
  }
  console.log('阅读样例使用已核对的本机定稿 · 4 栏 9 篇')
  return { content: content.join('\n\n'), hidden: rows.filter(row => row.notes.length).map(row => row.intro) }
}

export async function createFixtures(directory) {
  const shell = await readFile(join(directory, sample), 'utf8')
  const fixtures = new Map()
  const example = await designExample()
  if (example) {
    fixtureContent.mixed = example.content
    fixtureTitles.mixed = 'AI 会写代码了，人还要读源码吗？'
  }
  for (const [name, body] of Object.entries(fixtureContent)) {
    const title = fixtureTitles[name]
    const source = [
      '# ' + title,
      '[![萨斯巴胡神庙，瓜廖尔堡，中央邦，印度](/img/bing/20261228.jpg)](https://www.bing.com/search?q=%E7%93%9C%E5%BB%96%E5%B0%94%E5%A0%A1)',
      '摄影：ImagesofIndia/Shutterstock。',
      body,
    ].join('\n\n')
    const result = await readSubmission(source, { key: '2026/phase-99', root: project, date: '2026-12-28' })
    assert.equal(result.status, result.count >= 7 ? 'ready' : 'deferred', `独立样例 ${name}：${result.reason}`)
    const $ = load(shell)
    // Keep the compiled layout and scripts, never the issue's synopsis or font subset.
    $('head meta:not([charset],[name=viewport]), link[rel=canonical], script[type="application/ld+json"], style[data-weekly-serif]').remove()
    $('title').text(title + ' · 本地排版样例')
    $('head').append('<meta name="robots" content="noindex">')
    assert.equal($('main .legacy-content').length, 1)
    $('main h1').removeAttr('id').text(title)
    $('main .legacy-content').removeClass('legacy-content').addClass('edition-content').html(result.html)
    if (name === 'mixed') {
      $('.issue-dateline').append('<span>评论为示例</span>')
      for (const intro of example?.hidden ?? []) assert(!$('.edition-content').text().includes(intro))
    }
    if (name === 'note') $('main').addClass('issue-page-note')
    const html = await withReaderFonts($.html(), (path, bytes) => {
      fixtures.set(path, bytes)
      return path
    })
    assert(!html.includes('不得出现'))
    if (name === 'mixed') {
      for (const intro of example?.hidden ?? []) assert(!html.includes(intro.slice(0, 24)))
    }
    fixtures.set(`${fixtureBase}${name}.html`, html)
  }
  return fixtures
}
