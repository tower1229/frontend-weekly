import assert from 'node:assert/strict'
import test from 'node:test'
import { load } from 'cheerio'
import { create } from 'fontkitten'
import { fontAudit } from './check-reader-fonts.mjs'
import { fontLicense, serifCharacters, withReaderFonts } from './reader-fonts.mjs'

const page = body => '<html><head><title>忽略</title></head><body><main>' + body + '</main></body></html>'

async function render(body) {
  const files = new Map([['noto-serif-sc-license.txt', Buffer.from(fontLicense())]])
  const html = await withReaderFonts(page(body), (url, bytes) => {
    files.set(url.slice(1), bytes)
    return url
  })
  return { files, html }
}

test('只取实际排为宋体的文字，排除简介、引文、代码和隐藏内容', () => {
  const $ = load(page(`
    <h1>标题<span aria-hidden="true">按钮</span></h1><div hidden><h2>草稿</h2></div>
    <div class="entry-comment"><p>我读。<code>源码</code></p></div>
    <div class="entry-intro">摘要</div>
    <div class="edition-note">札记<blockquote><p>引用</p></blockquote></div>
    <div class="edition-project"><strong>项目</strong>旁白</div>
    <div class="legacy-content"><ul><li><a>旧刊</a></li></ul><blockquote>描述</blockquote></div>
    <script>脚本</script>`))
  assert.deepEqual(serifCharacters($), [...'标题我读。札记项目旧刊'].sort())
})

test('相同用字得到同一字库，保留可变字重、版权和缺字回退', async () => {
  const { html, files } = await render('<h1>前端周刊</h1><div class="entry-comment">齉🙂</div>')
  const other = await render('<h1>齉周刊前端前</h1>')
  assert.deepEqual(files, other.files)
  const fontFiles = [...files].filter(([key]) => key.endsWith('.woff2'))
  assert.equal(fontFiles.length, 2)
  const points = new Set()
  for (const [, bytes] of fontFiles) {
    const font = create(bytes)
    assert.match(font.copyright, /Adobe/)
    for (const cp of font.characterSet) if (cp !== 0xffff) points.add(String.fromCodePoint(cp))
  }
  assert.deepEqual(points, new Set('前端周刊齉'))
  assert.match(fontLicense(), /SIL OPEN FONT LICENSE Version 1\.1/)
  assert.equal(load(html)('.entry-comment').text(), '齉🙂')
  const audit = fontAudit(files)
  await audit.checkPage('test', load(html))
  assert.equal(audit.finish().fonts, 2)
  await assert.rejects(withReaderFonts(html, () => ''), assert.AssertionError)
})

test('无中文标题或评论时不发字库，损坏、错配或多余的字库拒绝验收', async () => {
  const plain = page('<h1>Hello!</h1><p>普通简介</p>')
  assert.equal(await withReaderFonts(plain, () => assert.fail()), plain)
  const { html, files } = await render('<h1>阅读</h1>')
  const audit = fontAudit(files)
  await audit.checkPage('test', load(html))
  await assert.rejects(audit.checkPage('test', load(html.replace('阅读', '周刊'))), assert.AssertionError)
  files.set('unused.woff2', Buffer.from('unused'))
  assert.throws(() => audit.finish(), /Unreferenced/)
  files.get([...files.keys()].find(name => name.startsWith('_astro/')))[10] ^= 1
  await assert.rejects(audit.checkPage('test', load(html)), assert.AssertionError)
})
