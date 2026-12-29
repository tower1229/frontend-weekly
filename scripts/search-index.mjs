import assert from 'node:assert/strict'
import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { close, createIndex } from 'pagefind'
import { sha } from './weekly-edge.mjs'

const unusedAssets = [
  'pagefind-component-ui.css', 'pagefind-component-ui.js',
  'pagefind-modular-ui.css', 'pagefind-modular-ui.js',
  'pagefind-ui.css', 'pagefind-ui.js',
  'pagefind-highlight.js',
]

// The native binaries embed different Rust paths and gzip headers in the
// browser runtime. Use the exact same upstream asset on every build host.
function pinBrowserRuntime(output) {
  const entry = JSON.parse(readFileSync(join(output, 'pagefind-entry.json')))
  assert.equal(entry.version, '1.6.0', 'Review the pinned Pagefind browser runtime before upgrading')
  const vendor = new URL('./vendor/pagefind-1.6.0/', import.meta.url)
  const wasm = readFileSync(new URL('wasm.unknown.pagefind', vendor))
  assert.equal(sha(wasm), '7add525659192e7baf940ef743cc052098e5fc45c94462179a59376d5d1bdc74')
  const runtime = join(output, 'wasm.unknown.pagefind')
  assert(statSync(runtime).isFile())
  writeFileSync(runtime, wasm)
  const license = readFileSync(new URL('LICENSE', vendor), 'utf8')
  const loader = join(output, 'pagefind.js')
  const notice = '/*!\n' + license + '\n*/\n'
  const script = readFileSync(loader, 'utf8')
  if (!script.startsWith(notice)) writeFileSync(loader, notice + script)

  // The custom dialog imports the JS API directly. Keep its worker, runtime,
  // and index shards. The bundled UIs and page highlighter are unused.
  for (const name of unusedAssets) rmSync(join(output, name), { force: true })
}

export async function buildSearchIndex(dist, pages, output) {
  try {
    const { index, errors } = await createIndex()
    assert.deepEqual(errors, [])
    // Page IDs are assigned in ingestion order. Filesystem traversal order
    // differs between Linux and macOS, even for byte-identical HTML.
    for (const path of pages.toSorted()) {
      const content = readFileSync(join(dist, path), 'utf8')
      const result = await index.addHTMLFile({ sourcePath: path, content })
      assert.deepEqual(result.errors, [], 'Cannot index ' + path + ': ' + result.errors.join(', '))
    }
    const written = await index.writeFiles({ outputPath: output })
    assert.deepEqual(written.errors, [])
    pinBrowserRuntime(output)
  } finally {
    await close()
  }
}
