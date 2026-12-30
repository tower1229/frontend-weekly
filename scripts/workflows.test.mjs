import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'

const workflow = file => parse(readFileSync('.github/workflows/' + file + '.yml', 'utf8'))
const weekly = workflow('weekly-publish')
const pages = workflow('deploy')
const { prepare, preflight, rebuild, publish, mirror } = weekly.jobs

test('两次无签名构建的结果一致才交给定时发刊，手动入口保持只读', () => {
  assert.deepEqual(weekly.permissions, { contents: 'read' })
  assert.equal(weekly.concurrency['cancel-in-progress'], false)
  assert.equal(weekly.on.schedule[0].cron, '30 0 * * 1')
  assert.match(preflight.if, /workflow_dispatch/)
  assert.equal(preflight.permissions.contents, 'read')
  assert(!preflight.steps.some(step => step.run?.includes('weekly-publish.py')))
  for (const job of [prepare, rebuild]) {
    assert(!job.environment && !JSON.stringify(job).includes('secrets.'))
    assert(job.steps.some(step => step.run?.includes('--frozen-lockfile')))
    assert(job.steps.some(step => step.run?.includes('weekly-actions.py build')))
    assert.equal(job.steps[0].with['persist-credentials'], false)
  }
  assert.match(prepare.steps.find(step => step.id === 'build').if, /steps.select.outputs.ready == 'true'/)
  assert.match(rebuild.if, /needs.prepare.outputs.ready == 'true'/)
  assert.match(publish.if, /needs.prepare.outputs.ready == 'true'/)
  assert.deepEqual(publish.needs, ['prepare', 'rebuild'])
  for (const condition of ["github.event_name == 'schedule'", 'github.run_attempt == 1',
    "vars.WEEKLY_PUBLISH_ENABLED == 'true'", 'needs.prepare.outputs.proof == needs.rebuild.outputs.proof']) {
    assert(publish.if.includes(condition))
  }
  assert.equal(publish.environment, 'weekly-production')
  assert.deepEqual(publish.permissions, { contents: 'write' })
  assert(!publish.steps.some(step => step.run?.includes('yarn build') || step.run?.includes('weekly-actions.py build')))
})

test('本次投递意图先落盘，双域验收成功才能调用同提交的 Pages 镜像', () => {
  const steps = publish.steps
  const index = name => steps.findIndex(step => step.id === name)
  assert(index('retained') > 0 && index('retained') < index('issue'))
  assert.match(steps[index('issue')].env.WEEKLY_INTENT_ID, /steps\.retained\.outputs\.artifact-id/)
  const uploads = [...prepare.steps, ...steps].filter(step => step.uses?.startsWith('actions/upload-artifact@'))
  assert.deepEqual(uploads.map(step => step.with.name), ['weekly-input', 'weekly-intent', 'weekly-progress'])
  for (const upload of uploads) {
    assert(upload.with['retention-days'] >= 28)
    assert(!upload.with.path.includes('.local-secrets') && !upload.with.path.includes('**'))
  }
  assert.equal(mirror.needs, 'publish')
  assert.equal(mirror.uses, './.github/workflows/deploy.yml')
  assert(mirror.with.commit.includes('needs.publish.outputs.commit'))
  assert.equal(pages.on.workflow_call.inputs.commit.required, true)
  assert(pages.jobs.build.steps[0].with.ref.includes('inputs.commit'))
  assert.match(pages.jobs.deploy.if, /refs\/heads\/master/)
  for (const job of Object.values({ ...weekly.jobs, ...pages.jobs })) {
    for (const step of job.steps ?? []) if (step.uses) assert.match(step.uses, /^actions\/[\w-]+@[0-9a-f]{40}$/)
  }
})

test('两种 Node 环境都验证镜像子路径，只有主分支上传转换后的站点', () => {
  const steps = pages.jobs.build.steps
  const setup = steps.find(step => step.uses?.startsWith('actions/setup-node@'))
  assert.equal(setup.with['node-version'], "${{ github.ref == 'refs/heads/master' && '24.22.3' || '24.18.0' }}")
  const convert = steps.findIndex(step => step.run?.startsWith('node scripts/pages-mirror.mjs'))
  const check = steps.findIndex(step => step.run === 'node --test scripts/pages-mirror.test.mjs')
  const validate = steps.findIndex(step => step.run === 'corepack yarn test:site')
  const upload = steps.findIndex(step => step.uses?.startsWith('actions/upload-pages-artifact@'))
  assert(validate >= 0 && validate < convert && convert < check && check < upload)
  assert.equal(steps[convert].if, undefined)
  assert.equal(steps[check].env.WEEKLY_PAGES_CANDIDATE, 'pages-dist')
  assert.equal(steps[convert].run, 'node scripts/pages-mirror.mjs dist pages-dist')
  assert.equal(steps[upload].with.path, "${{ github.ref == 'refs/heads/master' && 'pages-dist' || 'dist' }}")
  assert.equal(pages.jobs.deploy.if, "github.ref == 'refs/heads/master'")
})

test('Edge 发刊与预检共用目标，不要求阿里云密钥或过期的面板用量', () => {
  assert.equal(weekly.env.WEEKLY_TARGET, "${{ vars.WEEKLY_TARGET || 'aliyun' }}")
  for (const job of [preflight, publish]) {
    const step = job.steps.find(item => item.env?.WEEKLY_SIGNING_KEY)
    assert.match(step.env.WEEKLY_SIGNING_KEY, /vars\.WEEKLY_TARGET == 'aliyun'.*&& secrets\.WEEKLY_SIGNING_KEY \|\| ''/)
    assert.equal(step.env.WEEKLY_USED_MIB, undefined)
    assert.match(step.run, /if \[\[ "\$WEEKLY_TARGET" == edge \]\]; then\s+exec python3 -B scripts\/weekly-/)
    assert(step.run.indexOf('exec python3') < step.run.indexOf('mkdir .local-secrets'))
  }
})

test('Edge 的回执、正文和发现入口须重新验证，仅有版本标识的目录可长缓存', () => {
  const { headers } = JSON.parse(readFileSync('edgeone.json'))
  const cache = new Map(headers.map(({source, headers}) => [source, headers.find(row => row.key === 'Cache-Control').value]))
  assert.equal(cache.size, headers.length)
  for (const source of ['/', '/*.html', '/20*/', '/weekly-release.json', '/weekly-edge.json', '/rss.xml',
    '/sitemap.xml', '/robots.txt', '/llms.txt']) assert.match(cache.get(source), /no-cache.*must-revalidate/)
  const immutable = [...cache].filter(([,value]) => /immutable/.test(value)).map(([key]) => key)
  assert.deepEqual(immutable.sort(), ['/_astro/*', '/media/*', '/pagefind/*'])
})
