import assert from 'node:assert/strict'
import { test } from 'node:test'
import { executeIntake } from './weekly-inbox.mjs'
import {
  issue, form, article, rows, read, key, state, privateComment, batch, rawOne, confirmation, one,
} from './submission-fixtures.mjs'

test('直接链接须有明确指令，查重并保护原话，不借用任何编号或公开收件箱', async () => {
  const url = 'https://article.example.org/intake'
  const direct = { url }
  const reviewed = [{ url, read: true, title: '核读原题', topic: '实践', intro: '核读后的客观导读。' }]
  const request = { key, direct, reviewed, reply: url + ' 加入周刊' }
  const writes = []
  const options = { direct: true, read: () => assert.fail('不能取公开清单'), sync: ({ after }) => { writes.push(after) } }
  const list = await executeIntake('list', { direct }, state, options)
  assert.equal(list.rows[0].number, undefined)
  assert.equal(list.rows[0].url, url)
  for (const reply of [url + '\n加入周刊！', '加入周刊：' + url, url + ' + 加入周刊']) {
    assert.equal((await executeIntake('plan', { ...request, reply }, state, options)).status, 'planned')
  }
  for (const patch of [{ reply: url }, { reply: '不要加入周刊' }, { reply: '收 25' }, { reply: '确认' },
    { direct: { url, number: 25 } }, { direct: { url, listId: 'fake' } },
    { reviewed: [{ ...reviewed[0], read: false }] }, { reviewed: [{ ...reviewed[0], intro: '' }] },
    { reviewed: [{ ...reviewed[0], comment: '推荐人的想法' }] }, { reviewed: [{ ...reviewed[0], number: 1 }] },
    { reviewed: [{ ...reviewed[0], url: article }] }, { grouping: [] }, { reading: {} }]) {
    await assert.rejects(executeIntake('plan', { ...request, ...patch }, state, options))
  }
  for (const link of ['http://127.0.0.1/test', 'https://x.example.org/?token=private', 'https://x.example.org/?%74oken=private', 'file:///tmp/x']) {
    await assert.rejects(executeIntake('list', { direct: { url: link } }, state, options))
  }
  const history = new Map([[url, '2026/phase-6']])
  await assert.rejects(executeIntake('plan', request, { ...state, history }, options), /已见于/)
  const pending = { ...request, direct: { url, comment: privateComment } }
  await assert.rejects(executeIntake('plan', pending, state, options), /展示并确认/)
  const preview = await executeIntake('candidate', pending, state, options)
  assert.equal(preview.rows[0].comment, privateComment)
  const approved = confirmation(pending, preview)
  await assert.rejects(executeIntake('plan', { ...approved, direct: { url, comment: '私下修改' } }, state, options))
  assert.equal(writes.length, 0)
  const plan = await executeIntake('plan', request, state, options)
  assert.deepEqual(plan.changes, [{ url, action: 'added' }])
  await executeIntake('apply', { ...request, planId: plan.planId }, state, options)
  assert.match(writes[0], /核读原题[\s\S]*核读后的客观导读/)
  const latest = { ...state, before: writes[0] }
  assert.deepEqual((await executeIntake('plan', request, latest, options)).changes, [{ url, action: 'unchanged' }])
  await assert.rejects(executeIntake('plan', approved, latest, options), /候选内容已变化/)
  const restated = confirmation(pending, await executeIntake('candidate', pending, latest, options))
  const add = await executeIntake('plan', restated, latest, options)
  assert.deepEqual(add.changes, [{ url, action: 'commented' }])
  assert(!JSON.stringify(add).includes(privateComment))
  await executeIntake('apply', { ...restated, planId: add.planId }, latest, options)
  assert(writes.at(-1).includes(privateComment))
})

test('无关清单或稿件可重排，指定条目、评论原文和撤栏范围变化须停止', async () => {
  const changed = { ...state, base: 'e'.repeat(40), before: state.before + '\n## 独立主题\n\n- [并发](https://example.org/extra)\n\n> 新导读。\n' }
  const deps = { read: () => read([...rows, issue(33, form('https://sample.example.org/'))]) }
  const old = await executeIntake('plan', one, state, { read })
  const fresh = await executeIntake('plan', one, changed, deps)
  assert.equal(old.approvalId, fresh.approvalId)
  assert.notEqual(old.planId, fresh.planId)
  await assert.rejects(executeIntake('apply', { ...one, planId: old.planId }, changed, deps), /试排/)
  const pair = { ...batch, reply: '25. 第一篇原话。\n23. 第二篇原话。' }
  const subset = { ...confirmation(pair, await executeIntake('candidate', pair, state, { read })), reply: '收 25' }
  const partial = await executeIntake('plan', subset, changed, { read: () => read([rows[1]]) })
  assert.deepEqual(partial.changes, [{ number: 25, action: 'added' }])
  await assert.rejects(executeIntake('plan', subset, changed, { read: () => read([rows[0]]) }), /清单已变化/)
  const edits = { comments: [{ url: 'https://example.org/edit', action: 'replace', comment: '新评论' }] }
  const opts = { editing: true }
  const listing = await executeIntake('list', {}, state, opts)
  const proposal = { key, edits, listVersion: listing.listVersion }
  const candidate = await executeIntake('candidate', proposal, state, opts)
  const approve = { ...proposal, candidateId: candidate.candidateId, reply: '确认' }
  await executeIntake('plan', approve, changed, opts)
  const altered = { ...changed, before: changed.before.replace('> 已有', '其他人的新增评论。\n\n> 已有') }
  await assert.rejects(executeIntake('plan', approve, altered, opts), /编辑候选/)
  const grouping = [{ url: 'https://example.org/edit', topic: '新主题' }, { url: article, topic: '新主题' }]
  const group = { ...rawOne, grouping }
  const accept = confirmation(group, await executeIntake('candidate', group, state, { read }))
  const retry = await executeIntake('plan', accept, changed, deps)
  assert.deepEqual(retry.removedTopics, ['实践'])
  await assert.rejects(executeIntake('plan', accept, { ...changed, before: changed.before.replace('## 独立主题\n', '') }, deps), /候选内容已变化/)
})
