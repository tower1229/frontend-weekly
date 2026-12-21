// Use a clean browser context, never the operator's profile.
import {createRequire} from 'node:module'
import {homedir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const require = createRequire(import.meta.url)
const fallback = join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core')
const {chromium} = require(process.env.PLAYWRIGHT_CORE || fallback)
const [issue, marker, count] = process.argv.slice(2)
const browser = await chromium.launch({channel:'chrome',headless:true})
try {
  if (issue !== '--check') {
    const {edge} = JSON.parse(readFileSync(marker))
    const page = await browser.newPage()
    page.setDefaultTimeout(20000)
    const direct = 'https://www.frontend-weekly.com/' + issue + '.html'
    await page.goto('https://frontend-weekly.com/')
    await page.getByRole('link',{name:/ICP/}).waitFor()
    await page.getByRole('link',{name:issue,exact:true}).click()
    const title = issue.replace('/phase-', '-')
    async function check() {
      await page.getByRole('heading',{level:1,name:new RegExp(title+' 期')}).waitFor()
      await page.waitForFunction(src => document.querySelector('meta[property="og:image"]')?.content === src &&
        document.querySelector('main img')?.src === src, edge.image)
      assert.equal(await page.locator('main li > a:first-child').count(), Number(count))
      const images = await page.locator('main img').evaluateAll(async imgs => Promise.all(imgs.map(async img => {
        img.loading = 'eager'
        await img.decode()
        return [new URL(img.src).hostname,img.naturalWidth]
      })))
      assert(images.length && images.every(([host,w]) => host === 'static.frontend-weekly.com' && w>0))
    }
    await check()
    await page.getByRole('button',{name:'Search',exact:true}).click()
    await page.getByRole('searchbox').fill('前端周刊：'+title+' 期')
    await page.getByRole('option',{name:new RegExp(title+' 期')}).first().waitFor()
    await page.goto(direct)
    await check()
    console.log('Chrome: ICP, navigation, articles, search, images, og:image, www OK')
  }
} finally { await browser.close() }
