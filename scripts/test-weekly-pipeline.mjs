// Offline readback fixtures for the built Edge receipt and candidate files.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
const dist=process.argv.pop()
const [,manifest]=process.argv.slice(2)
const current=JSON.parse(readFileSync(manifest))
let mode='ok', requests=0
globalThis.fetch=async (url,options)=>{
  const u=new URL(url)
  assert.equal(u.origin,'https://static.frontend-weekly.com')
  assert.equal(options.redirect,'error')
  const path=decodeURIComponent(u.pathname.slice(1))||'index.html'
  requests++
  if(mode==='stale' && path==='weekly-edge.json')return new Response('{}')
  if(mode==='missing' && path.startsWith('media/'))return new Response('',{status:404})
  return new Response(readFileSync(join(dist,path)))
}
await import('./verify-weekly-edge-candidate.mjs')
assert.equal(requests,10+2*current.media)
mode='stale'
await assert.rejects(import('./verify-weekly-edge-candidate.mjs?stale'),{code:'ERR_ASSERTION'})
mode='missing'
await assert.rejects(import('./verify-weekly-edge-candidate.mjs?missing'),{code:'ERR_ASSERTION'})
console.log('Edge readback, stale receipt and missing media checks passed')
