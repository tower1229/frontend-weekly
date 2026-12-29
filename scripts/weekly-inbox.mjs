// Invoked by the editor in a private, trusted session. There is deliberately
// no public webhook, Actions trigger, Issue write, or publishing credential.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isNext, readEditions } from './editions.mjs'
import { articleIdentity, requireThat } from './issue-input.mjs'
import { issueEditLayout } from './issue-content.mjs'
import { articleIndex, parseSelection, readInbox, readInboxWithGh, readingRows, verifiedSelections } from './submission-inbox.mjs'
import { editDraft, mergeSelections } from './submission-draft.mjs'
import { syncDraft } from './submission-sync.mjs'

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
  return { key, base, listVersion: digest([key, base, before, source, inbox]), rows }
}

function draftListing({ key, base, before }) {
  const entries = issueEditLayout(before).sections.flatMap(({ name, entries }) =>
    entries.map(({ href, title, comments }) => ({ url: href, title, topic: name, hasComment: comments.length > 0 })))
  const rows = entries.map((entry, index) => ({ number: index + 1, ...entry }))
  return { key, base, listVersion: digest([key, base, before, 'editor']), rows }
}

function checkList(input, latest) {
  requireThat(input?.key === latest.key, '期号已变化，请按最新草稿核对')
  requireThat(input.listVersion === latest.listVersion, '待确认的来源清单已变化或未展示，请重列清单')
}

function existingRecommendations(source) {
  return new Map(issueEditLayout(source).sections.flatMap(({ name, entries }) =>
    entries.map(({ identity, title, intro }) => [identity, { title, intro, topic: name }])))
}

function acceptSelections(source, selections, existing = existingRecommendations(source)) {
  const append = selections.filter(row => row.comment && existing.has(articleIdentity(row.url)))
  const numbers = new Set(append.map(row => row.number))
  const selection = mergeSelections(source, selections.map(row => numbers.has(row.number) ? { ...row, comment: undefined } : row))
  if (!append.length) return selection

  const { source: edited, comments } = editDraft(selection.source, {
    comments: append.map(({ url, comment }) => ({ url, action: 'append', comment })),
  })
  const actions = new Map(append.map(({ number }, index) => [number, comments[index].action]))
  return { source: edited, changes: selection.changes.map(row => ({ ...row, action: actions.get(row.number) ?? row.action })) }
}

function plainConfirmation(reply) {
  const choices = parseSelection(reply)
  requireThat(choices.every(row => row.comment === undefined), '带评回复先列为候选，请确认明确展示过的原话')
  return choices
}

function selectedCandidate(input, state, list, inbox, reply) {
  const { before, history } = state
  const { grouping } = input
  const selections = verifiedSelections({ ...input, reply }, inbox, history)
  const existing = existingRecommendations(before)
  const accepted = acceptSelections(before, selections, existing)
  const { changes } = accepted
  const rows = selections.map(selection => ({ ...selection, ...existing.get(articleIdentity(selection.url)) }))
  const identity = [list.listVersion, reply, selections]
  if (grouping === undefined) {
    return { selections, rows, result: { source: accepted.source, changes }, candidateId: digest(identity) }
  }

  requireThat(Array.isArray(grouping), '收稿栏目方案须为整期原文数组')
  requireThat(changes.some(row => row.action === 'added'), '只有新增选文时可随收稿调整栏目，纯补评请保留现有归属')
  const { source, removedTopics } = editDraft(accepted.source, { grouping })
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
    candidateId: digest([...identity, grouping, source]),
  }
}

function confirmSelection(input, state, list, inbox) {
  if (!input.candidate) {
    requireThat(input.grouping === undefined, '请先展示并确认包含整期栏目方案的收稿候选')
    plainConfirmation(input.reply)
    return acceptSelections(state.before, verifiedSelections(input, inbox, state.history))
  }
  const { reply, candidateId } = input.candidate
  const candidate = selectedCandidate(input, state, list, inbox, reply)
  requireThat(candidateId === candidate.candidateId, '候选内容已变化，请在私聊重新展示后确认')
  if (typeof input.reply === 'string' && /^确认[。！!]?$/u.test(input.reply.trim())) return candidate.result
  const choices = plainConfirmation(input.reply)
  const available = new Map(candidate.selections.map(selection => [selection.number, selection]))
  const selections = choices.map(({ number }) => {
    requireThat(available.has(number), '确认编号未在当前候选清单中 #' + number)
    return available.get(number)
  })
  if (input.grouping !== undefined) {
    requireThat(selections.length === candidate.selections.length, '只确认部分选文时，请按确认的编号重列候选及整期栏目方案')
    return candidate.result
  }
  return acceptSelections(state.before, selections)
}

function editCandidate(input, state, list) {
  const { comments = [], grouping } = input.edits ?? {}
  requireThat(Array.isArray(comments) && (grouping === undefined || Array.isArray(grouping)), '编辑候选格式错误')
  const edits = {
    comments: comments.map(item => ({ url: item?.url, action: item?.action, comment: item?.comment })),
    grouping: grouping?.map(item => ({ url: item?.url, topic: item?.topic })),
  }
  const { source, ...changes } = editDraft(state.before, edits)
  return { source, changes, edits, candidateId: digest([list.listVersion, edits, source]) }
}

export async function executeIntake(mode, input, state, { reading = false, editing = false, read = readInbox, sync = syncDraft } = {}) {
  requireThat(commands.includes(mode), '使用 weekly-inbox.mjs list | candidate | plan | apply')
  requireThat(!(reading && editing) && reading === (input?.reading !== undefined), '请核对私有清单与 --reading 参数，不能替换选稿来源')
  requireThat((editing && mode !== 'list') === (input?.edits !== undefined),
    '请核对稿件编辑与 --edit 参数')
  requireThat(input?.grouping === undefined || (!editing && mode !== 'list'), '请在收稿候选提交栏目方案，编辑模式使用 edits.grouping')
  const inbox = editing ? [] : reading ? readingRows(input.reading) : await read()
  const source = reading ? [input.reading.source, input.reading.listId] : 'github'
  const list = editing ? draftListing(state) : listing(state, inbox, source)
  if (mode === 'list') return list
  checkList(input, list)

  let merged
  let changes
  if (editing) {
    const candidate = editCandidate(input, state, list)
    if (mode === 'candidate') return {
      status: 'candidate', key: list.key, listVersion: list.listVersion,
      candidateId: candidate.candidateId, edits: candidate.edits, ...candidate.changes,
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
  const planId = digest([key, base, before, merged, list.listVersion, input.reply, input.candidate, input.candidateId, input.reviewed, changes])
  const receipt = { key, base, ...changes, planId }
  if (mode === 'plan') return { status: 'planned', ...receipt }
  requireThat(input.planId === planId, '试排与提交不一致，请重新核对原文和稿件')
  return { ...receipt, ...sync({ root, key, base, before, after: merged }) }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [mode, ...extra] = process.argv.slice(2)
    const [option] = extra
    requireThat(extra.length <= 1 && [undefined, '--reading', '--gh', '--edit'].includes(option) && commands.includes(mode),
      '用法：node scripts/weekly-inbox.mjs list|candidate|plan|apply [--reading|--gh|--edit]，数据从标准输入传入')
    const reading = option === '--reading'
    const editing = option === '--edit'
    const read = option === '--gh' ? readInboxWithGh : readInbox
    const root = fileURLToPath(new URL('..', import.meta.url))
    let input
    if (mode !== 'list' || reading) {
      try {
        input = JSON.parse(readFileSync(0, 'utf8'))
      } catch {
        throw new Error('选稿数据须为有效的 JSON，未开始入稿')
      }
    }
    const result = await executeIntake(mode, input, workspace(root), { reading, editing, read })
    console.log(JSON.stringify(result, null, 2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
