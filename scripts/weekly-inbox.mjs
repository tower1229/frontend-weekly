// Invoked by the editor in a private, trusted session. There is deliberately
// no public webhook, Actions trigger, Issue write, or publishing credential.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isNext, readEditions } from './editions.mjs'
import { articleIdentity, requireThat } from './issue-input.mjs'
import { articleIndex, readInbox, readInboxWithGh, readingRows, verifiedSelections } from './submission-inbox.mjs'
import { mergeSelections } from './submission-draft.mjs'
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

function listing({ key, base, before, history }, inbox) {
  const current = articleIndex([{ key, source: before }])
  const rows = inbox.map(({ links, ...row }) => ({
    ...row,
    candidates: links.map(url => {
      const identity = articleIdentity(url)
      return { url, published: history.get(identity), draft: current.get(identity) }
    }),
  }))
  return { key, base, rows }
}

function prepareDraft(state, input, inbox) {
  const { key, base, before, history } = state
  requireThat(input?.key === key, '期号已变化，请按最新草稿核对')
  const selections = verifiedSelections(input, inbox, history)
  const { source: after, changes } = mergeSelections(before, selections)
  // This binds preview and write to the same draft and chosen originals.
  // It is a consistency check, not evidence of the human's approval.
  const planId = createHash('sha256').update(JSON.stringify([
    key, base, before, after, input.reply, selections, input.reviewed.map(r => r.revision),
  ])).digest('hex')
  return { after, receipt: { key, base, changes, planId } }
}

export async function executeIntake(mode, input, state, { reading = false, read = readInbox, sync = syncDraft } = {}) {
  requireThat(['list', 'plan', 'apply'].includes(mode), '使用 weekly-inbox.mjs list | plan | apply')
  requireThat(reading === (input?.reading !== undefined), '请核对私有清单与 --reading 参数，不能替换选稿来源')
  const inbox = reading ? readingRows(input.reading) : await read()
  if (mode === 'list') return listing(state, inbox)
  const { after, receipt } = prepareDraft(state, input, inbox)
  if (mode === 'plan') return { status: 'planned', ...receipt }
  requireThat(input.planId === receipt.planId, '试排与提交不一致，请重新核对原文和稿件')
  const { root, key, base, before } = state
  return { ...receipt, ...sync({ root, key, base, before, after }) }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [mode, ...extra] = process.argv.slice(2)
    const [option] = extra
    requireThat(extra.length <= 1 && [undefined, '--reading', '--gh'].includes(option) && ['list', 'plan', 'apply'].includes(mode),
      '用法：node scripts/weekly-inbox.mjs list|plan|apply [--reading|--gh]，核读数据从标准输入传入')
    const reading = option === '--reading'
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
    const result = await executeIntake(mode, input, workspace(root), { reading, read })
    console.log(JSON.stringify(result, null, 2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
