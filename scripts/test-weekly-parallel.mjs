import assert from 'node:assert/strict'
import {edgeBytes, sha, verifyEdge} from './weekly-edge.mjs'

const bytes = Buffer.from('test')
const hash = sha(bytes)
const origin = 'https://edge.test'
const edge = Array.from({length:15},(_,i) => ['img/'+i+'.jpg',4,hash])
edge.push(...edge.map(([n]) => ['media/'+hash+'/'+n,4,hash]))
const inv = {origin,edge,media:15}
let active=0, peak=0, attempts=0
const get = async () => {
  peak = Math.max(peak, ++active)
  await new Promise(resolve => setImmediate(resolve))
  active--
  return new Response(bytes)
}
assert.equal(await verifyEdge(inv, inv, get),30)
assert.equal(peak,6)
await edgeBytes(origin, async () => new Response(bytes,{status:++attempts===1 ? 503 : 200}))
assert.equal(attempts,2)
await assert.rejects(verifyEdge(inv, inv, async () => new Response('changed')),/img/)
await assert.rejects(edgeBytes(origin,async () => new Response('',{status:404})),/edge.test/)
console.log('Bounded concurrency, retry, missing and changed assets OK')
