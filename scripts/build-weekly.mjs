// EdgeOne runs yarn build. Keep original links alongside content-addressed media.
import {execFileSync} from 'node:child_process'
import {existsSync, mkdirSync, writeFileSync} from 'node:fs'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {baseline, inventory, sha, split} from './weekly-edge.mjs'
import {stabilizeBundles} from './weekly-bundles.mjs'
import assert from 'node:assert/strict'

const root = fileURLToPath(new URL('../', import.meta.url))
const args = process.argv.slice(2)
assert(!args.length || (args.length === 2 && args[0] === '--outDir' && args[1]))
const dist = resolve(root, args[1] || '.vitepress/dist')
// A replay builds a private git archive of the pinned production commit.
const commit = !existsSync(join(root,'.git')) && process.env.WEEKLY_ARCHIVE_COMMIT
  ? process.env.WEEKLY_ARCHIVE_COMMIT
  : execFileSync('git', ['rev-parse','HEAD'], {cwd:root,encoding:'utf8'}).trim()
execFileSync(process.execPath, [join(root,'node_modules/vitepress/bin/vitepress.js'),'build',...args],
  {cwd:root,stdio:'inherit'})
stabilizeBundles(dist)
const {source,edge,summary} = split(dist,commit,'https://static.frontend-weekly.com')
for (const [path,,hash] of baseline.entries) {
  if (path.startsWith('img/')) {
    assert(source.has(path) && sha(source.get(path)) === hash, 'Keep published media immutable: ' + path)
  }
}
for (const [name,bytes] of edge) {
  if (source.has(name)) continue
  const path = join(dist,name)
  mkdirSync(dirname(path),{recursive:true})
  writeFileSync(path,bytes,{flag:'wx'})
}
writeFileSync(join(dist,'weekly-edge.json'), JSON.stringify({
  commit, build:summary.build, inventorySha256:sha(JSON.stringify(inventory(edge)))
})+'\n',{flag:'wx'})
console.log('Edge media:',summary.media,'commit:',commit)
