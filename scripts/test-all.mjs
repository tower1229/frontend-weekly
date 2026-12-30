// Build once per run. No publisher, credentials, production host or deployment is involved.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readEditions } from './editions.mjs'

const [mode, ...extra] = process.argv.slice(2)
assert(!extra.length && [undefined, '--browser', '--release'].includes(mode))
const root = fileURLToPath(new URL('../', import.meta.url))
process.chdir(root)
const run = (program, ...args) => execFileSync(program, args, { cwd: root, stdio: 'inherit' })
const node = (script, ...args) => run(process.execPath, 'scripts/' + script + '.mjs', ...args)
const python = (...args) => run('python3', '-B', ...args)
const release = mode === '--release'
const browser = release || mode === '--browser'
if (mode !== '--browser') {
  run(process.execPath, '--test', 'scripts/test-issue-content.mjs', 'scripts/check-issue.test.mjs',
    'scripts/weekly-inbox.test.mjs', 'scripts/submission-approval.test.mjs', 'scripts/submission-draft.test.mjs', 'scripts/submission-sync.test.mjs',
    'scripts/dependency-compat.test.mjs', 'scripts/search-index.test.mjs', 'scripts/pages-mirror.test.mjs',
    'scripts/test-site-boundaries.mjs', 'scripts/reader-fonts.test.mjs', 'scripts/workflows.test.mjs')
  for (const name of ['monday', 'actions', 'illustrations', 'publish', 'targets', 'technical']) python('scripts/test-weekly-' + name + '.py')
  node('test-weekly-parallel')
}
node('build-weekly')
const { commit } = JSON.parse(readFileSync('dist/weekly-edge.json'))
const { key } = readEditions().at(-1)
node('check-issue', key, '--built', 'dist')
node('check-site', 'dist', ...(release ? ['--report'] : []))
const work = mkdtempSync(join(tmpdir(), 'weekly-tests-'))
try {
  const candidate = join(work, 'candidate')
  const inventory = join(work, 'inventory.json')
  const zip = join(work, 'release.zip')
  node('weekly-edge-candidate', 'dist', commit, key, candidate, inventory)
  node('check-site', 'dist', candidate, ...(release ? ['--report'] : []))
  node('test-weekly-edge', 'dist', candidate, ...(browser ? ['--browser'] : []))
  node('test-weekly-pipeline', candidate, inventory, 'dist')
  python('deploy/aliyun/direct.py', 'pack', candidate, inventory, zip)
  if (browser) {
    node('test-weekly-preview', '--static')
    node('weekly-smoke', '--local', 'dist')
    node('test-weekly-reader', 'dist')
    node('test-weekly-search', 'dist', 'performance')
    const mirror = join(work, 'pages')
    node('pages-mirror', 'dist', mirror)
    execFileSync(process.execPath, ['--test', 'scripts/pages-mirror.test.mjs'], {
      cwd: root, stdio: 'inherit', env: { ...process.env, WEEKLY_PAGES_CANDIDATE: mirror },
    })
  }
  if (release) {
    const php = process.env.PHP_BIN || 'php'
    const previous = process.env.WEEKLY_PREVIOUS_ARCHIVE
    const priorInventory = process.env.WEEKLY_PREVIOUS_INVENTORY
    assert(!priorInventory || previous, '上期清单需要配套的上期 ZIP')
    run(php, 'deploy/aliyun/test-aliyun-ingress.php')
    if (!previous) console.warn('未指定 WEEKLY_PREVIOUS_ARCHIVE，旧包恢复只测模拟样本。')
    python('deploy/aliyun/test-direct.py', zip, '--php', php, ...(previous ? ['--previous-archive', previous] : []),
      ...(priorInventory ? ['--previous-inventory', priorInventory] : []))
  }
  console.log('离线回归通过 · ' + key + ' · ' + commit)
} finally {
  // All subprocesses are synchronous. Only remove the test's private directory.
  rmSync(work, { recursive: true, force: true })
}
