// Invoked by the editor at a trusted private entry point. There is deliberately
// no public webhook, Actions trigger, Issue write, or publishing credential.
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isNext, readEditions } from './editions.mjs'
import { articleIdentity, requireThat } from './issue-input.mjs'
import { issueEditLayout } from './issue-content.mjs'
import { articleIndex, directLink, directSelection, parseSelection, readInbox, readInboxWithGh, readingRows, verifiedSelections } from './submission-inbox.mjs'
import { editDraft, mergeSelections } from './submission-draft.mjs'
import { DraftAdvanced, syncDraft, withDraftLock } from './submission-sync.mjs'

function workspace(root) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  const base = git('rev-parse', 'HEAD')
  const editions = readEditions(root)
  const last = editions.at(-1).key
  const published = new Set(editions.map(row => row.key + '.md'))
  const drafts = git('ls-tree', '-r', '--name-only', base).split('\n')
    .filter(file => /^\d{4}\/phase-[1-9]\d*\.md$/.test(file) && !published.has(file))
    .map(file => file.slice(0, -3))
  requireThat(drafts.length === 1 && isNext(last, drafts[0]), '请先核对 dev 上唯一的下一期草稿')
  const [key] = drafts
  requireThat(!git('diff', '--name-only', base, '--', 'content/editions.json', ...published, key + '.md'),
    '登记表、往期或当期原稿有未提交的改动，请先核对并保留')
  const read = issue => readFileSync(join(root, issue + '.md'), 'utf8')
  const history = articleIndex(editions.map(row => ({ ...row, source: read(row.key) })))
  return { root, key, base, history, before: read(key) }
}

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const commands = ['list', 'candidate', 'plan', 'apply']

function listing({ key, base, before, history }, inbox, source) {
  const current = articleIndex([{ key, source: before }])
  const rows = inbox.map(({ links, ...row }) => ({
    ...row,
    candidates: links.map(url => {
      const identity = articleIdentity(url)
      return { url, published: history.get(identity), draft: current.get(identity) }
    }),
  }))
  return { key, base, listVersion: digest([key, source]), rows }
}

function draftListing({ key, base, before }) {
  const entries = issueEditLayout(before).sections.flatMap(({ name, entries }) =>
    entries.map(({ href, title, comments }) => ({ url: href, title, topic: name, hasComment: comments.length > 0 })))
  const rows = entries.map((entry, index) => ({ number: index + 1, ...entry }))
  return { key, base, listVersion: digest([key, 'editor']), rows }
}

function checkList(input, latest) {
  requireThat(input?.key === latest.key, '期号已变化，请按最新草稿核对')
  requireThat(input.listVersion === latest.listVersion, '待确认的来源清单已变化或未展示，请重列清单')
}

// Compare only the recommendations a confirmed operation will affect. Source
// line offsets move on unrelated insertions, so they cannot identify consent.
function affected(source, urls) {
  const entries = new Map(issueEditLayout(source).sections.flatMap(({ name, entries }) =>
    entries.map(({ identity, href, title, intro, comments, commentResources }) =>
      [identity, [name, href, title, intro, comments, commentResources]])))
  return urls.map(url => entries.get(articleIdentity(url)) ?? null)
}

function groupingForDraft(source, grouping, confirmed) {
  if (!confirmed || !Array.isArray(grouping)) return grouping
  // A later addition stays exactly where it is. A changed move or a topic
  // that can no longer be removed changes the approval digest below.
  const covered = new Set(grouping.map(row => articleIdentity(row.url)))
  const extra = issueEditLayout(source).sections.flatMap(({ name, entries }) =>
    entries.filter(row => !covered.has(row.identity)).map(row => ({ url: row.href, topic: name })))
  return [...grouping, ...extra]
}

function existingRecommendations(source) {
  return new Map(issueEditLayout(source).sections.flatMap(({ name, entries }) =>
    entries.map(({ identity, title, intro }) => [identity, { title, intro, topic: name }])))
}

function proposedMoves(existing, grouping) {
  return (grouping ?? []).flatMap(({ url, topic }) => {
    const row = existing.get(articleIdentity(url))
    return row && row.topic !== topic ? [{ url, title: row.title, from: row.topic, to: topic }] : []
  })
}

function acceptSelections(source, selections, existing = existingRecommendations(source)) {
  const append = selections.filter(row => row.comment && existing.has(articleIdentity(row.url)))
  const urls = new Set(append.map(row => row.url))
  const selection = mergeSelections(source, selections.map(row => urls.has(row.url) ? { ...row, comment: undefined } : row))
  if (!append.length) return selection

  const { source: edited, comments } = editDraft(selection.source, {
    comments: append.map(({ url, comment }) => ({ url, action: 'append', comment })),
  })
  const actions = new Map(append.map(({ number, url }, index) => [number ?? url, comments[index].action]))
  return { source: edited, changes: selection.changes.map(row => ({ ...row, action: actions.get(row.number ?? row.url) ?? row.action })) }
}

function plainConfirmation(reply) {
  const choices = parseSelection(reply)
  requireThat(choices.every(row => row.comment === undefined), '带评回复先列为候选，请确认明确展示过的原话')
  return choices
}

// The opaque receipt commits to every original row. When a private reply
// accepts a subset, only those rows need to still exist in the live inbox.
function rowCandidateId(list, input, reply, hashes) {
  const binding = digest([list.listVersion, reply, input.reviewed, input.direct, hashes])
  return [binding, ...hashes].join('.')
}

function previewRows(before, selections) {
  const existing = existingRecommendations(before)
  const accepted = acceptSelections(before, selections, existing)
  const { changes } = accepted
  const rows = selections.map(selection => ({ ...selection, ...existing.get(articleIdentity(selection.url)) }))
  const prior = affected(before, selections.map(row => row.url))
  const hashes = rows.map((row, i) => digest([row, changes[i], prior[i]]))
  return { existing, accepted, changes, rows, hashes }
}

function selectedCandidate(input, state, list, inbox, reply) {
  const { before, history } = state
  const { grouping } = input
  const selections = input.direct ? [directSelection({ ...input, reply }, history)]
    : verifiedSelections({ ...input, reply }, inbox, history)
  const { existing, accepted, changes, rows, hashes } = previewRows(before, selections)
  const identity = rowCandidateId(list, input, reply, hashes)
  if (grouping === undefined) {
    return { selections, rows, result: { source: accepted.source, changes }, candidateId: identity }
  }

  requireThat(Array.isArray(grouping), '收稿栏目方案须为整期原文数组')
  requireThat(changes.some(row => row.action === 'added'), '只有新增选文时可随收稿调整栏目，纯补评请保留现有归属')
  const { source, removedTopics } = editDraft(accepted.source, { grouping: groupingForDraft(accepted.source, grouping, input.candidate) })
  const originalTopics = new Set(issueEditLayout(before).sections.map(section => section.name))
  const finalSections = issueEditLayout(source).sections
  const moves = finalSections.flatMap(({ name, entries }) => entries.flatMap(({ identity, href, title }) => {
    const original = existing.get(identity)
    return original && original.topic !== name ? [{ url: href, title, from: original.topic, to: name }] : []
  }))
  const finalTopics = new Map(finalSections.flatMap(({ name, entries }) => entries.map(entry => [entry.identity, name])))
  const result = { source, changes, moved: moves.length, removedTopics: removedTopics.filter(topic => originalTopics.has(topic)) }
  return {
    selections, rows: rows.map(row => ({ ...row, topic: finalTopics.get(articleIdentity(row.url)) })), moves, result,
    candidateId: digest([identity, grouping, moves, result.removedTopics, affected(before, moves.map(row => row.url))]),
  }
}

function confirmSelection(input, state, list, inbox) {
  if (!input.candidate) {
    requireThat(input.grouping === undefined, '请先展示并确认包含整期栏目方案的收稿候选')
    if (input.direct) {
      requireThat(input.direct.comment === undefined, '请先展示并确认完整评论')
      return acceptSelections(state.before, [directSelection(input, state.history)])
    }
    plainConfirmation(input.reply)
    return acceptSelections(state.before, verifiedSelections(input, inbox, state.history))
  }
  const { reply, candidateId } = input.candidate
  const all = typeof input.reply === 'string' && /^确认[。！!]?$/u.test(input.reply.trim())
  if (!all && !input.direct && input.grouping === undefined) {
    const original = parseSelection(reply)
    const hashes = String(candidateId).split('.').slice(1)
    requireThat(hashes.length === original.length && rowCandidateId(list, input, reply, hashes) === candidateId,
      '候选内容已变化，请在私聊重新展示后确认')
    const choices = plainConfirmation(input.reply)
    const indices = choices.map(({ number }) => {
      const index = original.findIndex(row => row.number === number)
      requireThat(index >= 0, '确认编号未在当前候选清单中 #' + number)
      return index
    })
    const selected = indices.map(index => original[index])
    const reviewed = input.reviewed.filter(item => selected.some(row => row.number === item.number))
    const selections = verifiedSelections({ reviewed }, inbox, state.history, selected)
    const preview = previewRows(state.before, selections)
    requireThat(indices.every((index, i) => preview.hashes[i] === hashes[index]), '候选内容已变化，请核对选中文章')
    return preview.accepted
  }
  const candidate = selectedCandidate(input, state, list, inbox, reply)
  requireThat(candidateId === candidate.candidateId, '候选内容已变化，请在私聊重新展示后确认')
  if (all) return candidate.result
  requireThat(!input.direct, '直接投稿只接受唯一候选下的确认')
  const choices = plainConfirmation(input.reply)
  const available = new Set(candidate.selections.map(row => row.number))
  requireThat(choices.every(row => available.has(row.number)), '确认编号未在当前候选清单中')
  requireThat(choices.length === available.size, '只确认部分选文时，请按确认的编号重列候选及整期栏目方案')
  return candidate.result
}

function editCandidate(input, state, list) {
  const { comments = [], grouping } = input.edits ?? {}
  requireThat(Array.isArray(comments) && (grouping === undefined || Array.isArray(grouping)), '编辑候选格式错误')
  const edits = {
    comments: comments.map(item => ({ url: item?.url, action: item?.action, comment: item?.comment })),
    grouping: grouping?.map(item => ({ url: item?.url, topic: item?.topic })),
  }
  const { source, ...changes } = editDraft(state.before, {
    ...edits, grouping: groupingForDraft(state.before, edits.grouping, input.candidateId),
  })
  const existing = existingRecommendations(state.before)
  const moves = proposedMoves(existing, edits.grouping)
  const urls = [...edits.comments, ...moves].map(row => row.url)
  return { source, changes, edits, moves, candidateId: digest([list.listVersion, edits, changes, affected(state.before, urls)]) }
}

export async function executeIntake(mode, input, state, { reading = false, editing = false, direct = false, read = readInbox, sync = syncDraft } = {}) {
  requireThat(commands.includes(mode), '使用 weekly-inbox.mjs list | candidate | plan | apply')
  requireThat(direct === (input?.direct !== undefined) && !(direct && (reading || editing)),
    '请核对直接投稿与 --direct 参数，不能混用来源')
  requireThat(!(reading && editing) && reading === (input?.reading !== undefined), '请核对私有清单与 --reading 参数，不能替换选稿来源')
  requireThat((editing && mode !== 'list') === (input?.edits !== undefined),
    '请核对稿件编辑与 --edit 参数')
  requireThat(input?.grouping === undefined || (!editing && mode !== 'list'), '请在收稿候选提交栏目方案，编辑模式使用 edits.grouping')
  const url = direct && directLink(input.direct)
  const inbox = direct ? [{ url, links: [url] }] : editing ? [] : reading ? readingRows(input.reading) : await read()
  const source = direct ? ['direct', url] : reading ? [input.reading.source, input.reading.listId] : 'github'
  const list = editing ? draftListing(state) : listing(state, inbox, source)
  if (mode === 'list') return list
  checkList(direct && input.listVersion === undefined ? { ...input, listVersion: list.listVersion } : input, list)

  let merged
  let changes
  if (editing) {
    const candidate = editCandidate(input, state, list)
    if (mode === 'candidate') return {
      status: 'candidate', key: list.key, listVersion: list.listVersion,
      candidateId: candidate.candidateId, edits: candidate.edits, moves: candidate.moves, ...candidate.changes,
    }
    requireThat(input.candidateId === candidate.candidateId && typeof input.reply === 'string' &&
      /^确认[。！!]?$/u.test(input.reply.trim()), '请在明确展示编辑操作与原话后确认，编辑候选也不得变动')
    merged = candidate.source
    changes = candidate.changes
  } else if (mode === 'candidate') {
    const { candidateId, rows, moves, result } = selectedCandidate(input, state, list, inbox, input.reply)
    return {
      status: 'candidate', key: list.key, listVersion: list.listVersion, candidateId,
      rows, changes: result.changes, ...(moves && { moves, moved: result.moved, removedTopics: result.removedTopics }),
    }
  } else {
    ({ source: merged, ...changes } = confirmSelection(input, state, list, inbox))
  }

  // Bind the preview to its exact candidate, confirmation and draft. A digest
  // does not attest to a person's identity or to which message they replied.
  const { root, key, base, before } = state
  const approvalId = digest([key, list.listVersion, input.reply, input.candidate, input.candidateId,
    input.direct, input.reviewed, input.grouping, input.edits, changes])
  const planId = base + '.' + digest([key, base, before, merged, approvalId])
  const receipt = { key, base, ...changes, approvalId, planId }
  if (mode === 'plan') return { status: 'planned', ...receipt }
  requireThat(input.planId === planId, '试排与提交不一致，请重新核对原文和稿件')
  return { ...receipt, ...sync({ root, key, base, before, after: merged }) }
}

// Validate the exact plan on its original bytes first. Reusing the author's
// approval never makes an old plan executable against a different checkout.
async function applyLatest(input, root, options) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  const originalBase = input?.planId?.split('.')[0]
  requireThat(/^[0-9a-f]{40}$/.test(originalBase), '请先生成本次试排')
  for (let attempt = 0; attempt < 3; attempt++) {
    const state = workspace(root)
    const { key, base, before } = state
    requireThat(input.key === key, '期号已变化，请核对最新稿件')
    const previous = { ...state, base: originalBase }
    if (originalBase !== base) {
      git('merge-base', '--is-ancestor', originalBase, base)
      requireThat(!git('diff', '--name-only', originalBase, base, '--', 'content/editions.json'),
        '公开登记已变化，请核对最新期号')
      previous.before = git('show', originalBase + ':' + key + '.md')
    }
    let proposal
    const capture = change => { proposal = change }
    const approved = await executeIntake('apply', input, previous, { ...options, sync: capture })
    const moved = proposedMoves(existingRecommendations(previous.before), input.grouping ?? input.edits?.grouping)
    const urls = [
      ...(approved.changes ?? []).map(row => row.url ?? input.reviewed.find(item => item.number === row.number).url),
      ...[...(input.edits?.comments ?? []), ...moved].map(row => row.url),
    ]
    const desired = digest(affected(proposal.after, urls))
    const includesChange = manuscript => urls.length > 0 && digest(affected(manuscript, urls)) === desired &&
      !(approved.removedTopics ?? []).some(name => issueEditLayout(manuscript).sections.some(section => section.name === name))
    try {
      if (originalBase !== base && includesChange(before)) {
        const receipt = syncDraft({ root, key, base, before, after: before }, { replan: true, includesChange })
        return { key, base, ...receipt }
      }
      let current = approved
      if (originalBase !== base) {
        const fresh = await executeIntake('plan', input, state, options)
        requireThat(fresh.approvalId === approved.approvalId, '实际编辑范围已变化，请重新核对')
        current = await executeIntake('apply', { ...input, planId: fresh.planId }, state, { ...options, sync: capture })
        requireThat(includesChange(proposal.after), '重新试排改变了已确认内容')
      }
      return { ...current, ...syncDraft(proposal, { replan: true, includesChange }) }
    } catch (error) {
      if (!(error instanceof DraftAdvanced)) throw error
    }
  }
  throw new Error('连续三次出现并发更新，保留现有稿件，请稍后重新试排')
}

function releaseScope(root, base) {
  try {
    const master = execFileSync('git', ['rev-parse', '--verify', 'origin/master'], { cwd: root, stdio: 'pipe' }).toString().trim()
    const checked = spawnSync('python3', ['-B', 'scripts/weekly-illustrations.py', master, base, '--root', root],
      { cwd: root, encoding: 'utf8', timeout: 30000 })
    if (checked.status === 0) {
      const { issue } = JSON.parse(checked.stdout)
      if (issue) return { master, status: 'allowed', issue }
    } else if (checked.status === 1) {
      // Git can write warnings to stderr before the checker's final JSON line.
      const report = JSON.parse(checked.stderr.trimEnd().split('\n').at(-1))
      if (report.status === 'blocked') return { master, status: 'blocked', reason: report.reason }
    }
    throw new Error('缺少分支检查结果')
  } catch {
    // Do not include process diagnostics in receipts.
    return { status: 'unknown', reason: '未能检查分支范围，发刊前须复核' }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [mode, ...extra] = process.argv.slice(2)
    const [option] = extra
    requireThat(extra.length <= 1 && [undefined, '--reading', '--gh', '--edit', '--direct'].includes(option) && commands.includes(mode),
      '用法：node scripts/weekly-inbox.mjs list|candidate|plan|apply [--reading|--gh|--edit|--direct]，数据从标准输入传入')
    const reading = option === '--reading'
    const editing = option === '--edit'
    const direct = option === '--direct'
    const read = option === '--gh' ? readInboxWithGh : readInbox
    const root = fileURLToPath(new URL('..', import.meta.url))
    let input
    if (mode !== 'list' || reading || direct) {
      try {
        input = JSON.parse(readFileSync(0, 'utf8'))
      } catch {
        throw new Error('选稿数据须为有效的 JSON，未开始入稿')
      }
    }
    const options = { reading, editing, read, direct }
    const result = mode === 'apply'
      ? await withDraftLock(root, () => applyLatest(input, root, options))
      : await executeIntake(mode, input, workspace(root), options)
    if (mode === 'plan') result.releaseScope = releaseScope(root, result.base)
    console.log(JSON.stringify(result, null, 2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
