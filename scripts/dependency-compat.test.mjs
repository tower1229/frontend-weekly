// Keep this narrow shim covered until the selector engines accept the patched majors.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { load } from 'cheerio'
import * as dom from 'domutils'
import * as upstream from 'domutils-upstream'
import { optimize } from 'svgo'

test('两条选择器依赖链均使用修复版与同一组 DOM 判断函数', () => {
  const local = createRequire(import.meta.url)
  for (const name of ['domutils-upstream', 'css-what']) {
    const meta = JSON.parse(readFileSync('node_modules/' + name + '/package.json'))
    assert.equal(meta.name, name === 'domutils-upstream' ? 'domutils' : name)
    assert.equal(meta.version, name === 'domutils-upstream' ? '4.1.2' : '8.1.0')
  }
  for (const consumer of ['cheerio-select', 'svgo']) {
    const selector = createRequire(createRequire(local.resolve(consumer)).resolve('css-select'))
    for (const name of ['domutils', 'css-what']) {
      assert.equal(selector.resolve(name), local.resolve(name), consumer + ' / ' + name)
    }
  }
  for (const key of ['uniqueSort', 'textContent', 'getChildren']) assert.equal(dom[key], upstream[key])
  const $ = load('<article><p>第一篇</p><p class="推荐">第二篇</p></article>')
  const [one, two] = $('p').toArray()
  assert(dom.isTag(one) && dom.isText(one.children[0]) && dom.hasChildren(one))
  assert.deepEqual(dom.uniqueSort([two, one, one]).map(el => dom.textContent(el)), ['第一篇', '第二篇'])
  assert.equal($('article:has(p.推荐) p:not(:last-child)').text(), '第一篇')
  assert.equal($('article > p + p.推荐').text(), '第二篇')
})

test('SVG 优化器使用实际的选择器与属性解析', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="6" height="5">' +
    '<style>rect.blue{fill:blue}</style><rect class="blue" width="6" height="5"/></svg>'
  const result = optimize(svg).data
  assert.match(result, /<path /)
  assert.match(result, /(?:fill="|fill:)#00f"/)
})
