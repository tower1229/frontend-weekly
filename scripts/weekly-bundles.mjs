import assert from 'node:assert/strict'
import {readFileSync, readdirSync, renameSync, writeFileSync} from 'node:fs'
import {basename, dirname, join} from 'node:path'
import {sha} from './weekly-edge.mjs'

// The search dialog imports the theme, which dynamically imports the dialog.
// Hash this group together so platform-dependent bundler names don't affect
// the receipt. Keep VitePress page hashes and its search data untouched.
export function stabilizeBundles(dist) {
  const files = readdirSync(dist, {recursive:true}).filter(n => /\.(js|html)$/.test(n))
  const group = ['assets/app', 'assets/chunks/theme', 'assets/chunks/VPLocalSearchBox'].map(stem => {
    const matches = files.filter(n => n.startsWith(stem + '.') && /^\.[\w-]{8}\.js$/.test(n.slice(stem.length)))
    assert.equal(matches.length, 1, stem)
    return matches[0]
  })
  const read = n => readFileSync(join(dist,n), 'utf8')
  const replace = (s, names) => group.reduce((text, n, i) =>
    text.replaceAll(basename(n), names[i]), s)
  const labels = group.map((_, i) => '<weekly-bundle-' + i + '>')
  const digest = sha(JSON.stringify(group.map(n => replace(read(n), labels))))
  const names = group.map((n,i) => basename(n).replace(/\.[\w-]{8}\.js$/, '.' + sha(digest + i).slice(0,8) + '.js'))
  for (const n of files) {
    const before = read(n)
    const after = replace(before, names)
    if (before === after) continue
    assert(n.endsWith('.html') || group.includes(n), 'Unexpected bundle dependency: ' + n)
    writeFileSync(join(dist,n), after)
  }
  group.forEach((n,i) => renameSync(join(dist,n), join(dist,dirname(n),names[i])))
}
