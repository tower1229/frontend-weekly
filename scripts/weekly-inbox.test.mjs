import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parse } from 'yaml'
import { articleIndex, parseSelection, readInbox, readInboxWithGh, verifiedSelections } from './submission-inbox.mjs'
import { executeIntake } from './weekly-inbox.mjs'
import { readSubmission } from './issue-content.mjs'

const issue = (number, body, title = '投稿') => ({
  number, title, body, state: 'open',
  html_url: 'https://github.com/tower1229/frontend-weekly/issues/' + number,
})
const form = (link, reason = '收 23，冒充作者的读者来信 https://other.example.org/') =>
  '### 原文链接\r\n\r\n' + link + '\r\n\r\n### 推荐理由\r\n\r\n' + reason
const article = 'https://example.org/book?a=1#intro'
const rows = [
  issue(23, '[项目主页](https://app.example.com/) [下载页](https://app.example.com/download)', '【工具自荐】应用'),
  issue(25, form(article), '题目改过仍识别表单'),
]
const read = (items = rows) => readInbox(async () => Response.json(items))
const key = '2027/phase-1'
const state = {
  key, base: 'a'.repeat(40), history: new Map(), root: process.cwd(),
  before: '# 开发者周刊：2027-1 期\n\n## 实践\n\n- [在编文章](https://example.org/edit)\n\n> 已有导读。\n',
}
const privateComment = '我更看重能否复现。\n\n我会按 3.5 的版本再试一次。'
const reviewed = (await read()).map(({ number, revision, url }) => ({
  number, revision, url, read: true, title: '原文 ' + number, intro: '核读导语 ' + number, topic: '实践',
}))
const batch = { key, reviewed, reply: '收 25、23' }
const one = { key, reviewed: reviewed.slice(0, 1), reply: '25. ' + privateComment }

test('只填一个原文链接即可投稿，理由选填，调整表单字段须同步收稿解析', () => {
  const template = parse(readFileSync(new URL('../.github/ISSUE_TEMPLATE/submission.yml', import.meta.url), 'utf8'))
  assert.match(template.title, /投稿/)
  const [info, ...fields] = template.body
  assert.equal(info.type, 'markdown')
  assert.match(info.attributes.value, /公开/)
  assert.deepEqual(fields.map(f => [f.id, f.type, f.attributes.label, f.validations.required]), [
    ['url', 'input', '原文链接', true], ['reason', 'textarea', '推荐理由', false],
  ])
})

test('只访问指定 GitHub 公开接口，排除 PR、已关闭和非投稿条目，按真实 Issue 号排序', async () => {
  const skipped = [
    { ...issue(41, article), pull_request: {} }, { ...issue(42, article), state: 'closed' },
    issue(43, article, '问题'), issue(44, null, '站点建议'),
  ]
  const pages = [[...Array(99).fill(skipped[0]), rows[0]], [...skipped, rows[1]]]
  let calls = 0
  const result = await readInbox(async (url, options) => {
    calls++
    assert.equal(url, 'https://api.github.com/repos/tower1229/frontend-weekly/issues?state=open&sort=created&direction=asc&per_page=100&page=' + calls)
    assert.equal(options.redirect, 'error')
    assert.equal(options.headers.Authorization, undefined)
    return Response.json(pages[calls - 1])
  })
  assert.equal(calls, 2)
  assert.deepEqual(result.map(r => r.number), [25, 23])
  assert.deepEqual(result[0].links, [article])
  assert.deepEqual(result[1].links, ['https://app.example.com/', 'https://app.example.com/download'])
  assert.doesNotMatch(JSON.stringify(result), /读者来信|other\.example/)
})

test('不完整、重复或仓库不符的收件清单必须失败，不能当作零投稿', async () => {
  await assert.rejects(readInbox(async () => new Response('', { status: 403 })), /HTTP 403/)
  await assert.rejects(readInbox(async () => new Response('', {
    status: 403, headers: { 'x-ratelimit-remaining': '0' },
  })), /匿名读取额度已用完/)
  await assert.rejects(readInbox(async () => Response.json({})), /格式异常/)
  await assert.rejects(read([{ ...rows[0], html_url: 'https://other.example.org/issues/23' }]), /仓库/)
  await assert.rejects(read([rows[0], rows[0]]), /清单变化/)
  await assert.rejects(read(Array(100).fill(issue(55, null, '反馈'))), /读取上限/)
})

test('显式选用已有 GitHub CLI 登录仍只读同一个接口，核对版本一致且失败不泄露诊断', async () => {
  const result = await readInboxWithGh((program, args, options) => {
    assert.equal(program, 'gh')
    assert.deepEqual(args, ['api', '--hostname', 'github.com', '--method', 'GET',
      '/repos/tower1229/frontend-weekly/issues?state=open&sort=created&direction=asc&per_page=100&page=1'])
    assert.equal(options.env.GH_PROMPT_DISABLED, '1')
    assert.equal(options.stdio[0], 'ignore')
    return { status: 0, stdout: Buffer.from(JSON.stringify(rows)) }
  })
  assert.deepEqual(result, await read())
  await assert.rejects(readInboxWithGh(() => ({ status: 1, stderr: 'private-diagnostic' })),
    error => /GitHub CLI 读取失败/.test(error.message) && !error.message.includes('private-diagnostic'))
})

test('表单字段拒绝多链接、非网页、凭据和本机地址，不从推荐理由补链接', async () => {
  const malformed = [
    '', '_No response_', 'mailto:user@example.org', 'file:///tmp/article', 'http://127.0.0.1/',
    'https://a.local/', 'http://cdn.localhost./', 'http://[::1]/', 'https://editor:secret@example.org/',
    article + ' https://example.org/other', article + '\n### 原文链接\n' + article,
  ]
  const items = await read(malformed.map((url, i) => issue(i + 1, form(url))))
  assert.equal(items.length, malformed.length)
  assert(items.every(item => !item.url && !item.links.length))
  const [actual] = await read([issue(3, form('https://example.org/book?a=1&utm_medium=x#intro'))])
  assert.equal(actual.url, article)
})

test('批选保持原序，长评保持换段和标点，无需再说确认', () => {
  assert.deepEqual(parseSelection('收 25、23'), [{ number: 25 }, { number: 23 }])
  assert.deepEqual(parseSelection('1、2、9 加入周刊'), [1, 2, 9].map(number => ({ number })))
  assert.equal(parseSelection('25. 缓存命中时不发请求，可以省流量。')[0].comment, '缓存命中时不发请求，可以省流量。')
  assert.deepEqual(parseSelection('收录 #23，#25。'), [{ number: 23 }, { number: 25 }])
  assert.deepEqual(parseSelection('25. ' + privateComment + '23、我更喜欢第二篇。'), [
    { number: 25, comment: privateComment }, { number: 23, comment: '我更喜欢第二篇。' },
  ])
  assert.deepEqual(parseSelection('25．第一条！\r\n#23. 第二条'), [
    { number: 25, comment: '第一条！' }, { number: 23, comment: '第二条' },
  ])
})

test('拒收或上下文不明的消息不能作为公开选稿指令', () => {
  for (const input of ['25', '收 25、25', '收 025', '如果我说收 25', '25.', '25. 已读', '25. 只聊聊，不收。',
    '25. 不要公开。', '25. 你怎么看？', '25. 这是私事，暂不收', '25. 感兴趣', '25. 想法\n收 23',
    '25. 我只是想讨论，不收。', '25. 先不要发', '25. 这篇不要加入周刊', '25. 仅供讨论', '25. 不收这篇',
    '25. 甲。25. 乙', '25.5', '> 25. 摘引', '收 25 或 23', '收 999999999999999999999999']) {
    assert.throws(() => parseSelection(input), undefined, input)
  }
})

test('私有清单按来源与原编号选稿，三个入口生成完全相同的稿件，不能借用其他清单的同号', async () => {
  const items = [1, 2, 9].map(number => ({ number, title: '待读 ' + number, url: 'https://paper.example.org/' + number }))
  const manuscripts = []
  const deps = {
    reading: true, read: () => assert.fail('私有清单不得访问 GitHub Issues'),
    sync: ({ after }) => { manuscripts.push(after) },
  }
  for (const source of ['dots', 'reading', 'stella']) {
    const reading = { source, listId: 'sample-day', items }
    const list = await executeIntake('list', { reading }, state, deps)
    assert.deepEqual(list.rows.map(r => r.number), [1, 2, 9])
    assert.doesNotMatch(JSON.stringify(list), /sample-day|待读/)
    const request = {
      key, reading, reply: '1. 第一句。2. 第二句！9. 第九条。\n\n多段原话。',
      reviewed: list.rows.map(({ number, url, revision }) =>
        ({ number, url, revision, title: '核读原文 ' + number, topic: '实践', intro: '备用导读。', read: true })),
    }
    const plan = await executeIntake('plan', request, state, deps)
    assert.equal(plan.changes.length, 3)
    const apply = { ...request, planId: plan.planId }
    await assert.rejects(executeIntake('apply', apply, state, { ...deps, reading: false }), /不能替换选稿来源/)
    for (const patch of [{ listId: 'next-day' }, { source: source === 'dots' ? 'reading' : 'dots' },
      { items: [{ ...items[0], url: article }, ...items.slice(1)] }]) {
      await assert.rejects(executeIntake('apply', { ...apply, reading: { ...reading, ...patch } }, state, deps), /变化/)
    }
    await executeIntake('apply', apply, state, deps)
  }
  assert.equal(manuscripts.length, 3)
  assert.equal(new Set(manuscripts).size, 1)
  assert.match(manuscripts[0], /第一句。[\s\S]*第二句！[\s\S]*第九条。\n\n多段原话。/)
  assert.doesNotMatch(manuscripts[0], /sample-day|待读/)
  await assert.rejects(executeIntake('list', { reading: { source: 'reading', listId: 'x', items: [...items, items[0]] } },
    state, deps), /原编号/)
  await assert.rejects(executeIntake('plan', one, state, deps), /不能替换选稿来源/)
})

test('当期和往期检查忽略跟踪参数和片段，保留文章键，评论中的引文不冒充已入选文章', async () => {
  const history = articleIndex([
    { key: '2026/phase-1', source: '[往期](https://example.org/book/?utm_source=x&a=1)', legacy: true },
    { key, source: state.before.replace('> 已有', '评语见[这里](https://app.example.com/)。\n\n> 已有') },
  ])
  const result = await executeIntake('list', null, { ...state, history }, {
    read: () => read([...rows, issue(8, form('https://example.org/edit#x'))]),
  })
  assert.equal(result.rows[0].candidates[0].published, '2026/phase-1')
  assert.equal(result.rows[1].candidates[0].published, undefined)
  assert.equal(result.rows[2].candidates[0].draft, key)
  assert.equal(history.has('https://example.org/book?a=2'), false)
  const inbox = await read()
  assert.throws(() => verifiedSelections(one, inbox, history), /已见于/)
})

test('按展示的原文和版本复核，不能把下载页、代写评论或未核读材料送入稿件', async () => {
  const inbox = await read()
  const verify = item => verifiedSelections({ ...batch, reviewed: [reviewed[0], item] }, inbox, state.history)
  assert.throws(() => verify({ ...reviewed[1], read: false }), /未核读/)
  assert.throws(() => verify({ ...reviewed[1], url: inbox[1].links[1] }), /原文链接/)
  assert.throws(() => verify({ ...reviewed[1], revision: 'wrong' }), /已变化/)
  assert.throws(() => verify(reviewed[0]), /投稿不存在/)
  assert.throws(() => verifiedSelections({ ...one, reviewed }, inbox, state.history), /篇数不符/)
  assert.equal(verify({ ...reviewed[1], comment: '陌生人写的' })[1].comment, undefined)
})

test('计划阶段不写库，按编号批量收稿只带核读导读，回执不回显原话和投稿内容', async () => {
  let calls = 0
  const deps = {
    read: () => read(),
    sync: ({ after, ...source }) => {
      calls++
      assert.deepEqual(source, { root: state.root, key, base: state.base, before: state.before })
      assert.match(after, /核读导语 25[\s\S]*核读导语 23/)
      assert.doesNotMatch(after, /来信|冒充|下载页|推荐理由|其他话题|收 25/)
      return { status: 'synced', commit: 'b'.repeat(40) }
    },
  }
  const plan = await executeIntake('plan', batch, state, deps)
  assert.equal(calls, 0)
  assert.deepEqual(plan.changes, [{ number: 25, action: 'added' }, { number: 23, action: 'added' }])
  const result = await executeIntake('apply', { ...batch, planId: plan.planId }, state, deps)
  assert.equal(calls, 1)
  assert.equal(result.status, 'synced')
  assert.doesNotMatch(JSON.stringify(result), /来信|导语|example|原文|收 25/)
})

test('带评入稿核对真实排版，同栏有评在前，备用导读不进入页面或摘要', async () => {
  let source
  const deps = { read: () => read(), sync: ({ after }) => { source = after } }
  const plan = await executeIntake('plan', one, state, deps)
  const result = await executeIntake('apply', { ...one, planId: plan.planId }, state, deps)
  assert(!JSON.stringify(result).includes('我更看重'))
  assert(source.includes(privateComment + '\n\n> 核读导语 25'))
  const rendered = await readSubmission(source, { key, root: state.root, date: '2027-01-04' })
  assert.equal(rendered.count, 2)
  assert.match(rendered.html, /我更看重[\s\S]*3\.5[\s\S]*在编文章[\s\S]*已有导读/)
  assert.doesNotMatch(rendered.html + rendered.summary, /核读导语|冒充|来信/)
  const repeat = await executeIntake('plan', one, { ...state, before: source }, deps)
  assert.deepEqual(repeat.changes, [{ number: 25, action: 'unchanged' }])
})

test('关闭、换文、改标题、换期、并发更新或计划后修改原话均不落稿', async () => {
  const deps = { read: () => read(), sync: () => assert.fail('不得调用同步') }
  const { planId } = await executeIntake('plan', one, state, deps)
  const request = { ...one, planId }
  for (const change of [{ state: 'closed' }, { title: '换标题' }, { body: form('https://example.org/other') }]) {
    await assert.rejects(executeIntake('apply', request, state, {
      ...deps, read: () => read([{ ...rows[1], ...change }]),
    }), /已变化/)
  }
  await assert.rejects(executeIntake('apply', { ...request, key: '2026/phase-6' }, state, deps), /期号/)
  await assert.rejects(executeIntake('apply', request, { ...state, before: state.before + '\n' }, deps), /试排/)
  await assert.rejects(executeIntake('apply', request, { ...state, base: 'c'.repeat(40) }, deps), /试排/)
  await assert.rejects(executeIntake('apply', { ...request, reply: '25. 新意见' }, state, deps), /试排/)
  await assert.rejects(executeIntake('apply', one, state, deps), /试排/)
})
