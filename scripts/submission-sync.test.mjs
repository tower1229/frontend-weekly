import assert from 'node:assert/strict'
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

const project = 'https://github.com/tower1229/frontend-weekly.git'
const moduleUrl = new URL('./submission-sync.mjs', import.meta.url).href
const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim()
const key = '2027/phase-1'
const file = key + '.md'
const registry = 'content/editions.json'
const before = '# 开发者周刊：2027-1 期\n'
const after = before + '\n已审推荐和作者原话。\n'
const fixtureEnv = {
  PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_ALLOW_PROTOCOL: 'file', GIT_AUTHOR_NAME: 'Fixture', GIT_COMMITTER_NAME: 'Fixture',
  GIT_AUTHOR_EMAIL: 'fixture@example.invalid', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
}

function fixture(t) {
  const tmp = mkdtempSync(join(tmpdir(), 'weekly-submission-test-'))
  // All test writers finish before their private fixture is removed.
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const root = join(tmp, 'work')
  const remote = join(tmp, 'remote.git')
  mkdirSync(root)
  function git(...args) {
    return execFileSync(realGit, args, { cwd: root, encoding: 'utf8', env: fixtureEnv, stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd()
  }
  function write(path, value) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), value)
  }
  git('init', '-q', '--bare', remote)
  git('init', '-q', '-b', 'master')
  write(registry, '[{"key":"2026/phase-6","legacy":true}]\n')
  write('2026/phase-6.md', '# 旧刊\n')
  write('other', 'base\n')
  git('add', '.')
  git('commit', '-qm', 'published')
  git('switch', '-qc', 'dev')
  write(file, before)
  git('add', file)
  git('commit', '-qm', 'open draft')
  const base = git('rev-parse', 'HEAD')
  git('push', '-q', remote, 'dev', 'master')
  git('remote', 'add', 'origin', project)
  const marker = join(tmp, 'pushed')
  // Only Git transport is redirected. No child can use any network protocol.
  writeFileSync(join(tmp, 'git'), `#!/bin/sh
case "$1" in
  merge)
    if [ "$MODE" = edit-before-merge ]; then printf '%s\\n' private-concurrent-edit > "$DRAFT"; fi
    ;;
  ls-remote|fetch|push)
    op=$1
    if [ "$op" = fetch ] && [ "$MODE" = lost-readback ] && [ -f "$PUSHED" ]; then exit 1; fi
    if [ "$op" = push ]; then
      if [ "$MODE" = race-once ] && [ ! -e "$PUSHED" ]; then
        "$REAL_GIT" --git-dir="$BARE" update-ref refs/heads/dev "$RIVAL" || exit 1
      fi
      touch "$PUSHED"
      if [ "$MODE" = reject ]; then exit 1; fi
      if [ "$MODE" = race ]; then "$REAL_GIT" --git-dir="$BARE" update-ref refs/heads/dev "$RIVAL" || exit 1; fi
    fi
    "$REAL_GIT" -c "url.$TRANSPORT.insteadOf=$PROJECT" "$@" || exit $?
    if [ "$op" = push ] && [ "$MODE" = edited-after-push ]; then
      old=$("$REAL_GIT" --git-dir="$BARE" rev-parse dev) || exit 1
      new=$("$REAL_GIT" --git-dir="$BARE" commit-tree 'master^{tree}' -p "$old" -m 'concurrent removal') || exit 1
      "$REAL_GIT" --git-dir="$BARE" update-ref refs/heads/dev "$new" "$old" || exit 1
    fi
    if [ "$op" = push ] && [ "$MODE" = lost-ack ]; then exit 1; fi
    exit 0
    ;;
esac
exec "$REAL_GIT" "$@"
`, { mode: 0o700 })
  const transport = {
    ...fixtureEnv, PATH: tmp + ':' + fixtureEnv.PATH, PROJECT: project, REAL_GIT: realGit,
    TRANSPORT: pathToFileURL(remote).href, BARE: remote, PUSHED: marker, DRAFT: join(root, file),
  }
  function sync(input = {}, mode = '', extra = {}) {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { readFileSync } from 'node:fs'
      import { syncDraft } from ${JSON.stringify(moduleUrl)}
      try { console.log(JSON.stringify(syncDraft(JSON.parse(readFileSync(0, 'utf8'))))) }
      catch (error) { console.error(error.message); process.exitCode = 1 }
    `], { cwd: root, input: JSON.stringify({ root, key, base, before, after, ...input }), encoding: 'utf8',
      env: { ...transport, MODE: mode, ...extra } })
    if (result.status !== 0) throw new Error(result.stderr)
    return JSON.parse(result.stdout)
  }
  return { root, remote, write, git, base, sync, transport, tip: ref => git('--git-dir=' + remote, 'rev-parse', ref) }
}

test('命令行从公开投稿、私聊批选到跨端补评与远端读回，重试不重复入稿', t => {
  const { remote, write, git, base, tip, run } = commandFixture(t)
  const master = tip('master')
  // Exercise the production CLI and stdin contract, replacing only public HTTP and Git transport.
  const issues = [25, 23].map(number => ({
    number, state: 'open', html_url: 'https://github.com/tower1229/frontend-weekly/issues/' + number,
    title: '投稿', body: '### 原文链接\n\nhttps://example.org/' + number + '\n\n### 推荐理由\n\n读者建议。',
  }))
  write('no-network.mjs', 'globalThis.fetch = async () => Response.json(' + JSON.stringify(issues) + ')')
  function intake(reply, reading) {
    const list = run('list', reading && { reading })
    const reviewed = list.rows.map(({ number, url, revision }) => ({
      number, url, revision, read: true, title: '核读标题 ' + number, intro: '保留导读 ' + number, topic: '实践',
    }))
    const input = { key: list.key, listVersion: list.listVersion, reply, reviewed, reading }
    const request = reading ? {
      ...input, reply: '确认', candidate: { reply, candidateId: run('candidate', input).candidateId },
    } : input
    const { planId } = run('plan', request)
    assert.equal(tip('dev'), list.base)
    return run('apply', { ...request, planId })
  }
  const batch = intake('收 25、23')
  assert.equal(batch.base, base)
  assert.equal(batch.commit, tip('dev'))
  assert.equal(batch.status, 'synced')
  const reading = { source: 'reading', listId: 'private-sample', items: [
    { number: 9, title: '私聊原题', url: 'https://example.org/25?utm_source=test' },
  ] }
  const reply = '9. 这句原话要保留。\n\n还有第二段。'
  const pending = intake(reply, reading)
  assert.deepEqual(pending.changes, [{ number: 9, action: 'commented' }])
  assert.equal(pending.base, batch.commit)
  const repeat = intake(reply, reading)
  assert.equal(repeat.status, 'unchanged')
  assert.equal(repeat.commit, pending.commit)
  assert.equal(tip('dev'), pending.commit)
  assert.equal(tip('master'), master)
  const remoteText = git('--git-dir=' + remote, 'show', 'dev:' + file)
  assert.equal(remoteText, before + '\n## 实践\n\n- [核读标题 25](https://example.org/25)\n\n' +
    reply.slice(3) + '\n\n> 保留导读 25\n\n- [核读标题 23](https://example.org/23)\n\n> 保留导读 23')
  assert.equal(git('diff', '--name-only', base, 'HEAD'), file)

  const local = run('list', { edits: {} })
  const edit = { key: local.key, listVersion: local.listVersion, edits: {
    comments: [{ url: 'https://example.org/25', action: 'clear' }],
    grouping: [{ url: 'https://example.org/25', topic: '拆分主题' }, { url: 'https://example.org/23', topic: '实践' }],
  } }
  const candidate = run('candidate', edit)
  const approved = { ...edit, reply: '确认', candidateId: candidate.candidateId }
  const plan = run('plan', approved)
  assert.equal(tip('dev'), pending.commit)
  const result = run('apply', { ...approved, planId: plan.planId })
  assert.equal(result.status, 'synced')
  assert.equal(result.commit, tip('dev'))
  assert.equal(tip('master'), master)
  const edited = git('--git-dir=' + remote, 'show', 'dev:' + file)
  assert.match(edited, /## 拆分主题[\s\S]*核读标题 25[\s\S]*保留导读 25/)
  assert.doesNotMatch(edited, /这句原话要保留|还有第二段/)
})

test('仅提交已审核的一份草稿，保留无关暂存与工作区，重复入稿核对远端后返回原提交', t => {
  const { root, remote, write, git, base, sync, tip } = fixture(t)
  write('other', '私有暂存\n')
  git('add', 'other')
  write('other', '私有未暂存\n')
  write('private.txt', '未跟踪线索\n')
  const master = tip('master')
  git('branch', 'private-branch')
  git('tag', '-a', 'private-tag', '-m', 'private')
  git('config', 'remote.origin.push', 'refs/heads/*:refs/heads/*')
  git('config', 'push.default', 'matching')
  git('config', 'push.followTags', 'true')
  const { status, commit } = sync()
  assert.equal(status, 'synced')
  assert.equal(tip('dev'), commit)
  assert.equal(tip('master'), master)
  assert.deepEqual(git('--git-dir=' + remote, 'for-each-ref', '--format=%(refname)').split('\n'),
    ['refs/heads/dev', 'refs/heads/master'])
  assert.equal(git('rev-parse', 'HEAD^'), base)
  assert.equal(git('diff-tree', '--no-commit-id', '-r', '--name-only', base, commit), file)
  assert.equal(git('--git-dir=' + remote, 'show', 'dev:' + file) + '\n', after)
  assert.equal(git('show', ':other'), '私有暂存')
  assert.equal(readFileSync(join(root, 'other'), 'utf8'), '私有未暂存\n')
  assert.equal(git('show', 'HEAD:other'), 'base')
  assert.deepEqual(sync({ before: after, base: commit }), { status: 'unchanged', commit })
})

test('限定仓库、分支、基线、上期和唯一下一期', t => {
  const { git, root, write, base, sync, tip } = fixture(t)
  assert.throws(() => sync({ key: '../private' }), /输入无效/)
  assert.throws(() => sync({ key: '2027/phase-2' }), /下一期/)
  assert.throws(() => sync({ base: base.slice(0, 8) }), /输入无效/)
  git('switch', '-q', 'master')
  assert.throws(() => sync(), /dev 工作树/)
  git('switch', '-q', 'dev')
  git('remote', 'set-url', 'origin', 'https://user:private@example.invalid/disallowed.git')
  assert.throws(() => sync(), /指定 GitHub 仓库/)
  git('remote', 'set-url', 'origin', project)
  git('config', 'remote.origin.pushurl', 'ssh://git@example.invalid/other.git')
  assert.throws(() => sync(), /指定 GitHub 仓库/)
  git('config', '--unset', 'remote.origin.pushurl')
  write('2026/phase-7.md', '未判断的另一份草稿')
  assert.throws(() => sync(), /唯一下一期/)
  rmSync(join(root, '2026/phase-7.md'))
  write(registry, '[{"key":"2025/phase-4","legacy":true}]\n')
  assert.throws(() => sync(), /登记表已有改动/)
  git('add', registry)
  git('commit', '-qm', 'dev registry drift')
  const divergent = git('rev-parse', 'HEAD')
  assert.throws(() => sync({ base: divergent }), /远端 dev 已变化/)
  git('push', '-q', join(dirname(root), 'remote.git'), 'dev')
  assert.throws(() => sync({ base: divergent }), /登记表已有改动/)
  assert.equal(tip('dev'), divergent)
})

test('保存同文件的未审修改、暂存区和路径，并对并发编辑停止', t => {
  const { root, write, git, base, sync, tip } = fixture(t)
  write(file, before + '私人内容')
  assert.throws(() => sync(), /稿件或登记表已有改动/)
  git('add', file)
  write(file, before)
  assert.throws(() => sync(), /稿件或登记表已有改动/)
  assert.equal(git('show', ':' + file), before + '私人内容')
  git('restore', '--staged', file)
  rmSync(join(root, file))
  symlinkSync('../other', join(root, file))
  assert.throws(() => sync(), /路径异常/)
  rmSync(join(root, file))
  write(file, before)
  assert.throws(() => sync({}, 'edit-before-merge'), /本地 dev 尚未更新/)
  assert.equal(readFileSync(join(root, file), 'utf8'), 'private-concurrent-edit\n')
  assert.equal(git('rev-parse', 'HEAD'), base)
  assert.equal(tip('dev'), base)
})

test('提交钩子或签名策略要求人工提交，保留 dev、索引和原稿', t => {
  const { root, write, git, base, sync, tip } = fixture(t)
  git('config', 'core.hooksPath', 'policy-hooks')
  for (const event of ['pre-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit']) {
    const path = 'policy-hooks/' + event
    write(path, '#!/bin/sh\nexit 1\n')
    chmodSync(join(root, path), 0o700)
    assert.throws(() => sync(), new RegExp(event + ' 钩子'))
    rmSync(join(root, path))
  }
  git('config', 'commit.gpgSign', 'true')
  assert.throws(() => sync(), /要求签名/)
  git('config', 'commit.gpgSign', 'false')
  git('config', 'remote.origin.mirror', 'true')
  assert.throws(() => sync(), /镜像推送/)
  assert.equal(git('rev-parse', 'HEAD'), base)
  assert.equal(git('show', ':' + file) + '\n', before)
  assert.equal(readFileSync(join(root, file), 'utf8'), before)
  assert.equal(tip('dev'), base)
})

test('沿用已配置的 pre-push 钩子，钩子拒绝时保留本地进度', t => {
  const { root, write, git, base, sync, tip } = fixture(t)
  write('hooks/pre-push', '#!/bin/sh\nprintf ran > hook-receipt\nexit 1\n')
  chmodSync(join(root, 'hooks/pre-push'), 0o700)
  git('config', 'core.hooksPath', join(root, 'hooks'))
  assert.throws(() => sync(), /本地 dev 已提交 .*普通推送未正常返回.*远端 dev 仍在原基线/)
  assert.equal(readFileSync(join(root, 'hook-receipt'), 'utf8'), 'ran')
  assert.equal(tip('dev'), base)
})

test('发送后远端继续推进且稿件被移除，停止报告同步成功', t => {
  const { git, sync, tip } = fixture(t)
  assert.throws(() => sync({}, 'edited-after-push'), /本地 dev 已提交 .*远端同步未确认/)
  assert.notEqual(git('rev-parse', 'HEAD'), tip('dev'))
})

for (const mode of ['reject', 'race', 'lost-readback', 'lost-ack']) {
  test('普通推送回执 · ' + mode, t => {
    const { git, remote, base, sync, tip } = fixture(t)
    const options = {}
    if (mode === 'race') {
      const rival = git('commit-tree', git('rev-parse', 'HEAD^{tree}'), '-p', base, '-m', 'other writer')
      git('push', '-q', remote, rival + ':refs/heads/fixture-rival')
      options.RIVAL = rival
    }
    if (mode === 'lost-ack') {
      assert.deepEqual(sync({}, mode), { status: 'synced', commit: tip('dev') })
    } else {
      assert.throws(() => sync({}, mode, options), /本地 dev 已提交 [0-9a-f]{40}，远端同步未确认/)
    }
    const local = git('rev-parse', 'dev')
    assert.notEqual(local, base)
    const expected = mode === 'reject' ? base : (options.RIVAL || local)
    assert.equal(tip('dev'), expected)
  })
}

function commandFixture(t) {
  const context = fixture(t)
  const { root, write, git, transport, tip } = context
  const command = 'scripts/weekly-inbox.mjs'
  write(command, readFileSync(new URL('./weekly-inbox.mjs', import.meta.url)))
  for (const name of ['editions', 'issue-input', 'issue-content', 'submission-inbox', 'submission-draft', 'submission-sync']) {
    symlinkSync(new URL('./' + name + '.mjs', import.meta.url), join(root, 'scripts', name + '.mjs'))
  }
  for (const name of ['weekly-illustrations', 'weekly-monday']) {
    symlinkSync(new URL('./' + name + '.py', import.meta.url), join(root, 'scripts', name + '.py'))
  }
  write('no-network.mjs', 'globalThis.fetch = () => { throw new Error("unexpected public request") }')
  git('update-ref', 'refs/remotes/origin/master', tip('master'))
  function args(mode, input) {
    const options = input?.direct ? ['--direct'] : input?.reading ? ['--reading'] : input?.edits ? ['--edit'] : []
    return ['--import', './no-network.mjs', command, mode, ...options]
  }
  function run(mode, input, env = {}) {
    const child = spawnSync(process.execPath, args(mode, input), {
      cwd: root, input: JSON.stringify(input), encoding: 'utf8', env: { ...transport, ...env },
    })
    if (child.status !== 0) throw new Error(child.stderr)
    return JSON.parse(child.stdout)
  }
  const pending = input => ({ ...input, planId: run('plan', input).planId })
  function apply(input) {
    return new Promise((resolve, reject) => {
      const child = execFile(process.execPath, args('apply', input), { cwd: root, env: transport }, (error, output) => {
        if (error) reject(error)
        else resolve(JSON.parse(output))
      })
      child.stdin.end(JSON.stringify(input))
    })
  }
  return { ...context, run, pending, apply }
}

function directRequest(name) {
  const url = 'https://example.org/feature/' + name
  return { key, direct: { url }, reply: url + ' 加入周刊',
    reviewed: [{ url, title: '公开原题 ' + name, topic: '实践', intro: '论述主题 ' + name, read: true }] }
}

test('同一工作树两个 CLI 同时入稿，旧计划重排和幂等重试保留两篇', async t => {
  const { run, pending, apply, git, tip } = commandFixture(t)
  const master = tip('master')
  const a = pending(directRequest('first'))
  const b = pending(directRequest('second'))
  const receipts = await Promise.all([apply(a), apply(b)])
  assert(receipts.every(row => row.status === 'synced'))
  assert.equal(run('apply', a).status, 'unchanged')
  assert.equal(tip('master'), master)
  assert.equal(git('rev-parse', 'HEAD'), tip('dev'))
  assert.equal(git('rev-list', '--count', master + '..HEAD'), '3')
  const body = git('show', tip('dev') + ':' + file)
  for (const name of ['first', 'second']) assert.equal(body.split('/feature/' + name).length, 2)
  assert(!JSON.stringify(receipts).includes('"number"'))
})

test('推送时另一端抢先提交，重新核读保留远端新增，无分叉且只推 dev', t => {
  const { run, pending, git, remote, tip, base, write } = commandFixture(t)
  const master = tip('master')
  const request = pending(directRequest('own'))
  write(file, before + '\n- [远端文章](https://example.org/elsewhere)\n\n> 并发新增导读。\n')
  git('add', file)
  const rival = git('commit-tree', git('write-tree'), '-p', base, '-m', 'other writer')
  git('restore', '--staged', '--worktree', '--source=HEAD', '--', file)
  git('push', '-q', remote, rival + ':refs/heads/fixture-rival')
  const receipt = run('apply', request, { MODE: 'race-once', RIVAL: rival })
  assert.equal(receipt.status, 'synced')
  assert.equal(receipt.base, rival)
  assert.equal(receipt.commit, tip('dev'))
  assert.equal(git('rev-parse', 'HEAD^'), rival)
  assert.equal(tip('master'), master)
  assert.match(git('show', tip('dev') + ':' + file), /并发新增导读[\s\S]*论述主题 own/)
})

test('跨日私有清单在本地远端逐一验证，拒收或换来源不写，丢失确认后不重复', t => {
  const { run, pending, tip, git } = commandFixture(t)
  const master = tip('master')
  for (const source of ['dots', 'reading', 'stella']) {
    const prior = tip('dev')
    const url = 'https://example.org/actual/' + source
    const reading = { source, listId: 'private-yesterday', items: [{ number: 9, title: '私下标题', url }] }
    const list = run('list', { reading })
    const raw = { key, reading, listVersion: list.listVersion, reply: '9. 允许公开的段落。',
      reviewed: [{ url, number: 9, revision: list.rows[0].revision, read: true, title: '公开原题', intro: '公开导读。', topic: '实践' }] }
    for (const reply of ['9. 已读', '9. 不要公开', '拒收', '确认']) {
      assert.throws(() => run('candidate', { ...raw, reply }))
    }
    const candidate = run('candidate', raw)
    assert.equal(candidate.rows[0].comment, '允许公开的段落。')
    assert.throws(() => pending(raw))
    const accepted = { ...raw, reply: '确认', candidate: { reply: raw.reply, candidateId: candidate.candidateId } }
    assert.throws(() => pending({ ...accepted, reading: { ...reading, listId: 'today' } }))
    assert.throws(() => pending({ ...accepted, reading: { ...reading, source: source === 'dots' ? 'reading' : 'dots' } }))
    const plan = run('plan', accepted)
    assert.equal(plan.releaseScope.status, 'allowed')
    assert.equal(tip('dev'), prior)
    const receipt = run('apply', { ...accepted, planId: plan.planId }, { MODE: 'lost-ack' })
    assert.equal(receipt.commit, tip('dev'))
    assert.equal(receipt.status, 'synced')
    assert.doesNotMatch(JSON.stringify(receipt), /私下标题|允许公开|private-yesterday/)
    const body = git('show', tip('dev') + ':' + file)
    assert(body.includes(url))
    assert.doesNotMatch(body, /私下标题|已读|拒收|不要公开|private-yesterday/)
    assert.equal(run('apply', { ...accepted, planId: plan.planId }).status, 'unchanged')
  }
  assert.equal(tip('master'), master)
  assert.equal(git('show', 'HEAD:' + file).split('允许公开的段落。').length, 4)
})

test('推送被拒时保留独立的待核提交，远端和本地 dev 不分叉', t => {
  const { run, pending, tip, git, base } = commandFixture(t)
  const request = pending(directRequest('pending'))
  assert.throws(() => run('apply', request, { MODE: 'reject' }), /待核对的本地提交 .*远端同步未确认/)
  const saved = git('for-each-ref', '--format=%(objectname)', 'refs/weekly-pending')
  assert.match(saved, /^[a-f0-9]{40}$/)
  assert.match(git('show', saved + ':' + file), /论述主题 pending/)
  assert.equal(git('rev-parse', 'dev'), base)
  assert.equal(tip('dev'), base)
})

test('本地计划之后目标文章被他人收录且内容不同，不扩大为补评或改写', t => {
  const { run, pending, git, tip } = commandFixture(t)
  const direct = directRequest('target')
  const raw = { ...direct, direct: { ...direct.direct, comment: '候选评论。' } }
  const plan = pending({ ...raw, reply: '确认',
    candidate: { reply: raw.reply, candidateId: run('candidate', raw).candidateId } })
  const rival = pending({ ...direct, reviewed: [{ ...direct.reviewed[0], intro: '竞争者导读。' }] })
  const { commit } = run('apply', rival)
  assert.throws(() => run('apply', plan), /候选内容已变化/)
  assert.equal(tip('dev'), commit)
  const actual = git('show', commit + ':' + file)
  assert.match(actual, /竞争者导读/)
  assert.doesNotMatch(actual, /候选评论/)
})

test('试排提前列明非稿件路径，不改变分支', t => {
  const { run, git, write, tip, base } = commandFixture(t)
  write('README.md', 'site\n')
  write('src/home.css', 'body {}\n')
  git('add', 'README.md', 'src/home.css')
  git('commit', '-qm', 'mixed dev')
  const { releaseScope } = run('plan', directRequest('scope'))
  assert.equal(releaseScope.status, 'blocked', JSON.stringify(releaseScope))
  assert.match(releaseScope.reason, /README.md/)
  assert.match(releaseScope.reason, /src\/home.css/)
  assert.equal(tip('dev'), base)
})
