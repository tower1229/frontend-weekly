import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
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
  // Every Git/Node child runs synchronously and exits before cleanup.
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
  const { root, remote, write, git, base, tip, transport } = fixture(t)
  const master = tip('master')
  const command = 'scripts/weekly-inbox.mjs'
  write(command, readFileSync(new URL('./weekly-inbox.mjs', import.meta.url)))
  for (const name of ['editions', 'issue-input', 'issue-content', 'submission-inbox', 'submission-draft', 'submission-sync']) {
    symlinkSync(new URL('./' + name + '.mjs', import.meta.url), join(root, 'scripts', name + '.mjs'))
  }
  // Exercise the production CLI and stdin contract, replacing only public HTTP and Git transport.
  const issues = [25, 23].map(number => ({
    number, state: 'open', html_url: 'https://github.com/tower1229/frontend-weekly/issues/' + number,
    title: '投稿', body: '### 原文链接\n\nhttps://example.org/' + number + '\n\n### 推荐理由\n\n读者建议。',
  }))
  write('no-network.mjs', 'globalThis.fetch = async () => Response.json(' + JSON.stringify(issues) + ')')
  const run = (mode, input, option) => {
    const args = ['--import', './no-network.mjs', command, mode]
    if (option) args.push(option)
    else if (input?.reading) args.push('--reading')
    return JSON.parse(execFileSync(process.execPath, args, {
      cwd: root, input: JSON.stringify(input), encoding: 'utf8', env: transport, stdio: ['pipe', 'pipe', 'pipe'],
    }))
  }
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

  const local = run('list', {}, '--edit')
  const edit = { key: local.key, listVersion: local.listVersion, edits: {
    comments: [{ url: 'https://example.org/25', action: 'clear' }],
    grouping: [{ url: 'https://example.org/25', topic: '拆分主题' }, { url: 'https://example.org/23', topic: '实践' }],
  } }
  const candidate = run('candidate', edit, '--edit')
  const approved = { ...edit, reply: '确认', candidateId: candidate.candidateId }
  const plan = run('plan', approved, '--edit')
  assert.equal(tip('dev'), pending.commit)
  const result = run('apply', { ...approved, planId: plan.planId }, '--edit')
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
