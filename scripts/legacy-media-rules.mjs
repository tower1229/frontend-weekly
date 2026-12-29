// Emit a reviewable route table. Never install host configuration from the site ZIP.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export function redirects(baseline) {
  const { mediaOrigin } = baseline.source
  assert.equal(mediaOrigin, 'https://static.frontend-weekly.com')
  return Object.entries(baseline.vuepressImagesByDigest).map(([from, original]) => {
    assert.match(from, /^\/assets\/img\/[\w-]+\.[\da-f]{8}\.(?:gif|jpe?g|png)$/)
    assert.match(original, /^\/img\/(?:[\w-]+\/)*[\w.-]+\.(?:gif|jpe?g|png)$/)
    const digest = baseline.mediaSha256[original]
    assert.match(digest, /^[a-f0-9]{64}$/)
    return { from, to: mediaOrigin + '/media/' + digest + original, status: 301 }
  })
}

export function apacheRule({ from, to, status }) {
  return 'RedirectMatch ' + status + ' "^' + from.replaceAll('.', '\\.') + '$" "' + to + '"'
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, ...extra] = process.argv.slice(2)
  assert(!extra.length && (!mode || mode === '--apache'), '用法：legacy-media-rules.mjs [--apache]')
  const data = JSON.parse(readFileSync(new URL('../docs/astro-migration-baseline.json', import.meta.url)))
  const rules = redirects(data)
  console.log(mode === '--apache' ? rules.map(apacheRule).join('\n') : JSON.stringify(rules, null, 2))
}
