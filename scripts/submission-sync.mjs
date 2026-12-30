// The apply command passes the exact reviewed base and Markdown bytes.
import { execFileSync, spawnSync } from 'node:child_process'
import { accessSync, constants, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { isNext, readEditions } from './editions.mjs'

const registry = 'content/editions.json'
const dev = 'refs/heads/dev'
const oid = /^[0-9a-f]{40}$/
const project = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)tower1229\/frontend-weekly(?:\.git)?$/
const issuePath = /^\d{4}\/phase-[1-9]\d*\.md$/

function check(ok, message) {
  if (!ok) throw new Error(message)
}

// A per-worktree lock spans the final re-read, planning and ordinary push.
// Never steal an abandoned lock. Inspect a crashed writer before removing it.
export async function withDraftLock(root, operation) {
  const directory = execFileSync('git', ['rev-parse', '--absolute-git-dir'], { cwd: root, encoding: 'utf8' }).trim()
  const lock = join(directory, 'weekly-intake.lock')
  for (let i = 0; ; i++) {
    try {
      mkdirSync(lock, { mode: 0o700 })
      break
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      check(i < 300, '仍有收稿操作占用工作树，请核对进程及 weekly-intake.lock')
      await new Promise(resolve => setTimeout(resolve, 100))
    }
  }
  try { return await operation() } finally { rmdirSync(lock) }
}

export class DraftAdvanced extends Error {}

export function syncDraft({ root, key, base, before, after }, { replan = false, includesChange } = {}) {
  check(typeof key === 'string' && issuePath.test(key + '.md') && typeof base === 'string' && oid.test(base) &&
    typeof before === 'string' && typeof after === 'string', '稿件同步输入无效')
  root = realpathSync(root)
  const file = key + '.md'
  const git = (args, { input, env, encoding = 'utf8', statuses = [0] } = {}) => {
    const result = spawnSync('git', args, {
      cwd: root, input, encoding, maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, GIT_NO_REPLACE_OBJECTS: '1', GIT_TERMINAL_PROMPT: '0', ...env },
    })
    check(statuses.includes(result.status), 'Git ' + args[0] + ' 失败')
    return result.stdout
  }
  const line = (...args) => git(args).replace(/\n$/, '')
  check(['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_NAMESPACE', 'GIT_OBJECT_DIRECTORY']
    .every(name => !process.env[name]), 'Git 工作区环境存在重定向')
  function worktree(head) {
    check(realpathSync(line('rev-parse', '--show-toplevel')) === root &&
      line('symbolic-ref', '--quiet', 'HEAD') === dev && line('rev-parse', 'HEAD') === head, '需要指定版本的 dev 工作树')
    const gitDir = line('rev-parse', '--absolute-git-dir')
    check(!['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer', 'BISECT_START']
      .some(marker => existsSync(join(gitDir, marker))), '工作树有未完成的 Git 操作')
  }
  function checkFile(path, head, expected) {
    const disk = join(root, path)
    check(realpathSync(disk) === disk && lstatSync(disk).isFile(), '稿件或登记表路径异常')
    const blob = line('rev-parse', head + ':' + path)
    const bytes = Buffer.from(expected)
    check(line('ls-tree', head, '--', path) === '100644 blob ' + blob + '\t' + path &&
      line('ls-files', '--stage', '--', path) === '100644 ' + blob + ' 0\t' + path &&
      readFileSync(disk).equals(bytes) && git(['cat-file', 'blob', blob], { encoding: 'buffer' }).equals(bytes),
    '稿件或登记表已有改动，请保留并重新核对')
  }
  function checkCommitPolicy() {
    const signed = name => line('config', '--type=bool', '--default', 'false', '--get', name) === 'true'
    check(!signed('commit.gpgSign') && !signed('merge.verifySignatures'),
      '此仓库要求签名，请用已配置的 Git 流程手动提交和核对同步')
    const hooks = resolve(root, line('rev-parse', '--git-path', 'hooks'))
    for (const event of ['pre-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit']) {
      // Newer Git can also configure hooks outside the traditional hooks directory.
      const listed = git(['hook', 'list', '-z', event], { statuses: [0, 1, 129] }).includes('\0')
      let executable = false
      try { accessSync(join(hooks, event), constants.X_OK); executable = true }
      catch (error) { if (!['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) throw error }
      check(!listed && !executable, '已配置 ' + event + ' 钩子，请用常规 git commit 手动提交和核对同步')
    }
  }
  function checkOrigin() {
    const url = line('config', '--get-all', 'remote.origin.url')
    check(project.test(url) && project.test(line('remote', 'get-url', '--all', 'origin')) &&
      project.test(line('remote', 'get-url', '--push', '--all', 'origin')), 'origin 必须只指向指定 GitHub 仓库')
    check(line('config', '--type=bool', '--default', 'false', '--get', 'remote.origin.mirror') === 'false', 'origin 不得镜像推送')
  }
  function refs() {
    checkOrigin()
    const rows = line('ls-remote', '--refs', 'origin', dev, 'refs/heads/master').split('\n')
    const versions = Object.fromEntries(rows.map(row => row.split('\t').reverse()))
    check(oid.test(versions[dev] || '') && oid.test(versions['refs/heads/master'] || ''), '远端缺少 dev 或 master')
    return { draft: versions[dev], master: versions['refs/heads/master'] }
  }
  function fetchCommit(commit) {
    git(['fetch', '--no-tags', '--no-write-fetch-head', '--recurse-submodules=no', 'origin', commit])
  }
  function refresh(head) {
    check(replan && head !== base, '远端 dev 已变化，须按新基线重新核对')
    fetchCommit(head)
    git(['merge-base', '--is-ancestor', base, head])
    const changed = line('diff', '--name-only', '--no-renames', base, head)
    check((!changed || changed === file) && line('ls-tree', head, '--', file).startsWith('100644 blob '),
      '并发更新超出当期稿件，须核对分支')
    worktree(base)
    checkFile(file, base, before)
    checkFile(registry, base, published)
    git(['merge', '--ff-only', '--no-autostash', head])
    worktree(head)
    throw new DraftAdvanced('已跟进远端稿件，需要重新试排')
  }
  let pushInterrupted = false
  function confirm(commit) {
    const current = refs()
    check(current.master === master, '远端 master 已变化')
    const head = current.draft
    fetchCommit(head)
    if (head !== commit) {
      check(head !== base, '远端 dev 仍在原基线 ' + base)
      try { git(['merge-base', '--is-ancestor', commit, head]) }
      catch {
        if (replan && pushInterrupted) refresh(head)
        throw new Error('远端 dev 已变化，未确认包含此提交。当前提交 ' + head)
      }
    }
    const actual = git(['show', head + ':' + file], { encoding: 'buffer' })
    check(actual.equals(Buffer.from(after)) || (head !== commit && includesChange?.(actual.toString('utf8'))),
      '远端稿件与已审文本不符')
  }
  worktree(base)
  const { draft, master } = refs()
  if (!replan) check(draft === base, '远端 dev 已变化，须按新基线重新核对')
  fetchCommit(master)
  git(['merge-base', '--is-ancestor', master, base])
  const published = git(['show', master + ':' + registry])
  checkFile(registry, base, published)
  let records
  try { records = readEditions(root) } catch { throw new Error('公开期刊登记表无效') }
  check(isDeepStrictEqual(records, JSON.parse(published)) && isNext(records.at(-1).key, key), '目标不是已登记期刊的下一期')
  const listed = new Set(records.map(record => record.key + '.md'))
  function onlyDraft() {
    const paths = git(['ls-tree', '-r', '--name-only', '-z', base]) +
      git(['ls-files', '--cached', '--others', '-z', '--', ':(top,glob)[0-9][0-9][0-9][0-9]/phase-*.md'])
    const drafts = new Set(paths.split('\0').filter(path => issuePath.test(path) && !listed.has(path)))
    check(drafts.size === 1 && drafts.has(file), '须有唯一下一期稿件')
  }
  onlyDraft()
  checkFile(file, base, before)
  if (draft !== base) refresh(draft)
  function requireBaseline() {
    const current = refs()
    check(current.master === master, '远端 master 已变化')
    if (current.draft !== base && replan) refresh(current.draft)
    check(current.draft === base, '远端基线已变化')
  }
  function advanceLocal(commit) {
    worktree(base)
    checkFile(file, base, before)
    git(['merge', '--ff-only', '--no-autostash', commit])
    worktree(commit)
    checkFile(file, commit, after)
    checkFile(registry, commit, published)
  }
  if (before === after) {
    confirm(base)
    return { status: 'unchanged', commit: base }
  }

  checkCommitPolicy()
  // Build from the approved tree in a private index, never from the user's staged files.
  const tmp = mkdtempSync(join(tmpdir(), 'weekly-submission-'))
  let commit
  try {
    const env = {
      GIT_INDEX_FILE: join(tmp, 'index'),
      GIT_AUTHOR_NAME: 'weekly-submission', GIT_COMMITTER_NAME: 'weekly-submission',
      GIT_AUTHOR_EMAIL: 'weekly-submission@users.noreply.github.com',
      GIT_COMMITTER_EMAIL: 'weekly-submission@users.noreply.github.com',
    }
    git(['read-tree', base], { env })
    const blob = git(['hash-object', '-w', '--stdin'], { input: after }).trimEnd()
    git(['update-index', '--cacheinfo', '100644,' + blob + ',' + file], { env })
    const tree = git(['write-tree'], { env }).trimEnd()
    commit = git(['commit-tree', tree, '-p', base, '-m', '收稿 ' + key], { env }).trimEnd()
    check(oid.test(commit) && git(['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', base, commit]) === file + '\0' &&
      git(['show', commit + ':' + file]) === after, '本地提交与已审单文件变更不符')

    requireBaseline()
    worktree(base)
    onlyDraft()
    checkFile(registry, base, published)
    checkFile(file, base, before)
    // The CLI can replan. Keep its candidate off the local branch until
    // remote acceptance, so a competing push never strands a divergent dev.
    if (!replan) advanceLocal(commit)
    onlyDraft()
    requireBaseline()
    worktree(replan ? base : commit)
    checkFile(file, replan ? base : commit, replan ? before : after)
    checkFile(registry, replan ? base : commit, published)
    try {
      git(['push', '--no-follow-tags', '--recurse-submodules=no', 'origin', commit + ':' + dev])
    } catch {
      // The server may have accepted before the acknowledgement was lost.
      pushInterrupted = true
    }
    confirm(commit)
    if (replan) advanceLocal(commit)
    return { status: 'synced', commit }
  } catch (error) {
    if (error instanceof DraftAdvanced) throw error
    let progress = '本地 dev 状态待核对'
    if (replan && commit) {
      // Keep a recoverable local object if permission, acknowledgment or
      // readback failed. Only refs/heads/dev is ever pushed.
      git(['update-ref', 'refs/weekly-pending/' + commit, commit])
      progress = '待核对的本地提交 ' + commit
    }
    try {
      const now = line('rev-parse', dev)
      if (now === base && replan && commit) progress += '，本地 dev 尚未更新'
      else if (now === base) progress = '本地 dev 尚未更新'
      else if (now === commit) progress = '本地 dev 已提交 ' + commit
      else if (oid.test(now)) progress = '本地 dev 当前为 ' + now
    } catch {
      progress = '未能读回本地 dev，请先核对当前提交'
    }
    const reason = pushInterrupted ? '普通推送未正常返回。' : ''
    throw new Error(progress + '，远端同步未确认。' + reason + error.message)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}
