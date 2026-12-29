import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { readEditions, isNext } from './editions.mjs'

const args = process.argv.slice(2)
const at = args.indexOf('--draft')
const env = { ...process.env }
delete env.WEEKLY_PREVIEW_DRAFT
if (at >= 0) {
  const [, key] = args.splice(at, 2)
  if (!key || !isNext(readEditions().at(-1).key, key)) throw new Error('请指定唯一下一期，例如 --draft 2027/phase-1')
  if (args.some(arg => arg.startsWith('--host'))) throw new Error('草稿预览仅可绑定本机')
  env.WEEKLY_PREVIEW_DRAFT = key
  console.log('仅限本地预览 · ' + key)
}
const child = spawn(process.execPath, [resolve('node_modules/astro/bin/astro.mjs'), 'dev', ...args], {
  stdio: 'inherit', env,
})
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
child.on('exit', code => { process.exitCode = code ?? 0 })
