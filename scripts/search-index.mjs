import assert from 'node:assert/strict'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { close, createIndex } from 'pagefind'
import { sha } from './weekly-edge.mjs'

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
  writeFileSync(loader, '/*!\n' + license + '\n*/\n' + readFileSync(loader, 'utf8'))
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
