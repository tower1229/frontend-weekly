// Build only the Aliyun preflight candidate. Does not sign, upload or activate.
import assert from 'node:assert/strict'
import { sealRelease } from './weekly-site-release.mjs'
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {split, inventory} from './weekly-edge.mjs'

const [dist, commit, issue, output, manifestPath] = process.argv.slice(2)
assert.match(issue, /^\d{4}\/phase-[1-9]\d*$/)
const origin = 'https://static.frontend-weekly.com'
const {source, edge, aliyun, summary} = split(dist, commit, origin)
const readback = sealRelease({source, edge, aliyun, summary}, issue)
assert.deepEqual(readFileSync(join(dist, 'weekly-release.json')), aliyun.get('weekly-release.json'),
  'Edge and Aliyun must carry the same release identity')
mkdirSync(output)
for (const [name, data] of aliyun) {
  const path = join(output, name)
  mkdirSync(dirname(path), {recursive:true})
  writeFileSync(path, data, {flag:'wx'})
}
if (manifestPath) {
  writeFileSync(manifestPath, JSON.stringify({...summary,edge:inventory(edge),aliyun:inventory(aliyun)})+'\n',{flag:'wx'})
}
console.log(JSON.stringify(readback))
