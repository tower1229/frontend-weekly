import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { buildSearchIndex } from './search-index.mjs'
import { inventory, sha, tree, versionOf } from './weekly-edge.mjs'

test('搜索分片不依赖枚举顺序，只收录登记页中的阅读正文', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'weekly-search-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const files = ['second.html', 'index.html', 'first.html']
  for (const name of [...files, 'draft.html']) {
    const attr = name === 'index.html' ? '' : ' data-pagefind-body'
    writeFileSync(join(dir, name), '<html lang="zh-CN"><body><main' + attr + '>' +
      name + ' 周刊选读 <span data-pagefind-ignore>NotForIndexing</span></main></body></html>')
  }
  const make = async (name, paths) => {
    const out = join(dir, name)
    await buildSearchIndex(dir, paths, out)
    return tree(out)
  }
  const a = await make('one', files)
  const b = await make('two', files.toReversed())
  assert.deepEqual(inventory(a), inventory(b))
  const rebuilt = await make('one', files)
  assert.equal(versionOf(a), versionOf(rebuilt))
  assert.deepEqual(inventory(a), inventory(rebuilt))
  for (const prefix of ['pagefind-ui', 'pagefind-modular-ui', 'pagefind-component-ui']) {
    for (const extension of ['.js', '.css']) assert(!a.has(prefix + extension), prefix + extension)
  }
  assert(!a.has('pagefind-highlight.js'))
  assert(a.has('pagefind-worker.js'))
  assert([...a.keys()].some(path => path.endsWith('.pf_index')))
  assert([...a.keys()].some(path => path.endsWith('.pf_meta')))
  assert.equal(JSON.parse(a.get('pagefind-entry.json')).languages['zh-cn'].page_count, 2)
  const fragments = [...a].filter(([path]) => path.endsWith('.pf_fragment'))
    .map(([, data]) => gunzipSync(data).toString()).join('\n')
  assert.match(fragments, /first\.html/)
  assert.match(fragments, /second\.html/)
  assert.doesNotMatch(fragments, /draft\.html|index\.html|NotForIndexing/)
  assert.equal(sha(a.get('wasm.unknown.pagefind')), '7add525659192e7baf940ef743cc052098e5fc45c94462179a59376d5d1bdc74')
  assert.equal([...rebuilt.get('pagefind.js').toString().matchAll(/Copyright 2022 Pagefind/g)].length, 1)
  await assert.rejects(make('missing', ['missing.html']), { code: 'ENOENT' })
})
