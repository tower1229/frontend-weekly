import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import { readEditions, publishedYears } from './editions.mjs'
import { code, createFixtures, fixtureBase, paragraphs, sample } from './reader-fixtures.mjs'
import { visibleLayout, checkReaderAccessibility } from './reader-accessibility.mjs'
import { localContext, openChrome } from './weekly-smoke.mjs'

const directory = process.argv[2]
const screens = resolve(process.argv[3] ?? '.weekly-review/screens')
assert(directory && process.argv.length <= 4, '用法：test-weekly-reader.mjs <构建目录> [截图目录]')
const published = readEditions()
const latest = '/' + published.at(-1).key + '.html'
const years = publishedYears(published)
const submissionUrl = 'https://github.com/tower1229/frontend-weekly/issues/new?template=submission.yml'
const navigation = [
  ['历史归档', '/archive.html'],
  ['前端博客', 'https://refined-x.com/'],
  ['在线绘制架构图', 'https://www.processon.com/i/5a570b3be4b05a8ff2f93201'],
  ['投稿', submissionUrl],
]

async function screenshot(page, name, fullPage = false) {
  await page.locator('img').evaluateAll(async (images) => {
    const visible = images.filter((image) => {
      const rect = image.getBoundingClientRect()
      return rect.top < innerHeight && rect.bottom > 0
    })
    for (const image of visible) image.loading = 'eager'
    await Promise.all(visible.map((image) => image.decode()))
  })
  await page.screenshot({ path: join(screens, `${name}.png`), animations: 'disabled', fullPage })
}

async function checkLayout(page) {
  const publicPages = ['/', latest, '/archive.html', '/tools.html', '/program.html']
  for (const width of [1440, 820, 768, 390, 375, 320, 195]) {
    await page.setViewportSize({ width, height: 850 })
    for (const path of publicPages) {
      await visibleLayout(page, path)
      for (const landmark of ['navigation', 'contentinfo']) {
        const link = page.getByRole(landmark).getByRole('link', { name: '投稿', exact: true })
        assert(await link.isVisible(), `${width}px ${path}：${landmark} 投稿入口不可见`)
        assert.equal(await link.getAttribute('href'), submissionUrl)
      }
    }
    await page.goto('/')
    const nav = page.getByRole('navigation', { name: '主导航' })
    assert.equal(await nav.getByRole('link').count(), navigation.length)
    if (width >= 320 && width <= 760) {
      const boxes = await nav.locator('a').evaluateAll(links => links.map(link => {
        const { top, width, height } = link.getBoundingClientRect()
        return { top, width, height }
      }))
      assert.equal(new Set(boxes.map(box => box.top)).size, 1, `${width}px 主导航应在同一行`)
      assert(boxes.every(box => box.width >= 44 && box.height >= 44), `${width}px 点按区域不足`)
      assert((await page.locator('.site-header').boundingBox()).height <= 130, `${width}px 刊头过高`)
    }
    for (const [name, href] of navigation) {
      const link = nav.getByRole('link', { name, exact: true })
      assert(await link.isVisible(), `${width}px 的入口不可见：${name}`)
      assert.equal(await link.getAttribute('href'), href)
      if (href.startsWith('https://')) {
        assert.equal(await link.getAttribute('target'), '_blank')
        assert.equal(await link.getAttribute('rel'), 'noopener noreferrer')
      }
    }
    assert(await page.getByText('送给开发者的每周一小时阅读清单', { exact: true }).isVisible())

    const layout = await page.locator('.home-lead').evaluate((lead) => {
      const figure = lead.querySelector('figure').getBoundingClientRect()
      const text = lead.querySelector('.home-lead-text').getBoundingClientRect()
      const grid = document.querySelector('.recent-grid')
      return {
        stacked: text.top >= figure.bottom,
        columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
        recent: grid.querySelectorAll('.issue-card').length,
      }
    })
    assert.equal(layout.recent, 6)
    assert.equal(layout.stacked, width < 760)
    assert.equal(layout.columns, width === 1440 ? 3 : width > 760 ? 2 : 1)
    assert.equal(await page.locator(`.recent-grid a[href="${latest}"]`).count(), 0)
    assert.equal(await page.locator('.home-lead .issue-cover > a').count(), 1)
    assert.equal(await page.locator('.masthead-controls a[href="/rss.xml"]').count(), 1)
  }

  await page.setViewportSize({ width: 1440, height: 1820 })
  await page.goto('/')
  await screenshot(page, '01-首页桌面', true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await screenshot(page, '02-首页手机')
  await page.getByRole('link', { name: '阅读本期', exact: true }).click()
  await page.waitForURL(url => url.pathname === latest)
  await screenshot(page, '08-已发当期手机')
  await page.setViewportSize({ width: 1440, height: 1400 })
  await screenshot(page, '07-已发当期桌面', true)
}

async function checkCommunity(page) {
  await page.setViewportSize({ width: 320, height: 680 })
  await visibleLayout(page, '/')
  for (const [id, name, file] of [['微信群', '微信加群', 'weekly-wechat'], ['qq-群-361917044', 'QQ 加群', 'weekly-qq']]) {
    const trigger = page.locator('#' + id)
    await trigger.focus()
    await trigger.press('Enter')
    const dialog = page.getByRole('dialog', { name })
    const image = dialog.getByRole('img')
    assert.equal(await image.getAttribute('src'), '/img/a/' + file + '.png')
    await image.evaluate(img => img.decode())
    assert.equal(await dialog.getByRole('link').getAttribute('href'), await trigger.getAttribute('href'))
    await dialog.getByRole('button', { name: '关闭' }).click()
    assert(await trigger.evaluate(link => link === document.activeElement))
  }
  await visibleLayout(page, sample)
  const button = page.getByRole('button', { name: '放大微信加群二维码' })
  const code = button.locator('img')
  await code.scrollIntoViewIfNeeded()
  const src = await code.evaluate(async img => {
    await img.decode()
    return new URL(img.currentSrc).pathname
  })
  assert.equal(src, '/img/a/weekly-wechat.png')
  const box = await code.boundingBox()
  assert.equal(box.width, box.height)
  assert(box.x >= 0 && box.x + box.width <= 320)
  await button.press('Enter')
  const zoom = page.getByRole('dialog', { name: '微信加群' })
  assert((await zoom.getByRole('img').boundingBox()).width > box.width)
  await page.keyboard.press('Escape')
  await zoom.waitFor({ state: 'hidden' })
  assert(await button.evaluate(element => element === document.activeElement))
}

async function checkBookmarks(browser, page) {
  for (const year of years) {
    await page.goto(`/#archive-${year}`, { waitUntil: 'commit' })
    await page.waitForURL(`**/archive.html#archive-${year}`)
    assert(await page.locator(`#archive-${year} h2`).isVisible())
    for (const path of [`/${year}/`, `/${year}/index.html`]) {
      await page.goto(path, { waitUntil: 'commit' })
      await page.waitForURL(`**/archive.html#archive-${year}`)
    }
  }
  await page.goto('/#archive', { waitUntil: 'commit' })
  await page.waitForURL('**/archive.html#archive')

  const context = await localContext(browser, directory, { javaScriptEnabled: false })
  try {
    const offline = await context.newPage()
    await offline.goto(sample + '#加群交流')
    assert(await offline.locator('.community-invite img').isVisible())
    assert.equal(await offline.locator('.community-invite button').count(), 0)
    for (const year of years) {
      await offline.goto(`/#archive-${year}`)
      const link = offline.getByRole('link', { name: `进入 ${year} 年归档` })
      assert(await link.isVisible(), `无脚本年份落点 ${year} 不可见`)
      await link.click()
      assert(new URL(offline.url()).pathname === '/archive.html')
      assert(await offline.locator(`#archive-${year}`).isVisible())
    }
    for (const anchor of ['frontend-weekly', '关于周刊', '参与维护', '在线阅读', '前端社区', '前端路上', '微信群', 'qq-群-361917044']) {
      await offline.goto('/#' + encodeURIComponent(anchor))
      assert(await offline.locator(`[id="${anchor}"]`).isVisible(), `无脚本旧入口 ${anchor} 不可见`)
    }
    await offline.goto('/archive.html')
    await offline.locator('a[href="/2018/2018-03-19.html"]').click()
    assert.match(await offline.locator('main').innerText(), /宝宝/)
  } finally {
    await context.close()
  }
}

async function checkArchive(browser, page) {
  await page.setViewportSize({ width: 1440, height: 1680 })
  await page.goto('/archive.html')
  const rows = page.locator('.archive-entry')
  assert(await rows.count() >= 156)
  assert.deepEqual(await page.locator('.archive-year h2').allTextContents(), years.map(String))
  assert.equal(await rows.first().locator('a').getAttribute('href'), latest)
  const filters = page.getByRole('group', { name: '按主题筛选' })
  for (const name of ['AI', '工程', '前端', '设计', '硬件', '项目']) {
    const button = filters.getByRole('button', { name, exact: true })
    await button.click()
    assert.equal(await button.getAttribute('aria-pressed'), 'true')
    const visible = await page.locator('.archive-entry:not([hidden])').evaluateAll((entries) =>
      entries.map((entry) => JSON.parse(entry.dataset.topics)))
    assert(visible.length > 0 && visible.length < await rows.count() && visible.every((topics) => topics.includes(name)), name)
  }
  await filters.getByRole('button', { name: '全部', exact: true }).click()
  assert.equal(await page.locator('.archive-entry:not([hidden])').count(), await rows.count())
  const thumbnails = rows.locator('img')
  const loaded = await thumbnails.all()
  assert(loaded.length > 0)
  const last = loaded.at(-1)
  assert(await last.evaluate(image => image.getBoundingClientRect().top >= innerHeight))
  for (const thumbnail of loaded) {
    assert.equal(await thumbnail.getAttribute('loading'), 'lazy')
    await thumbnail.scrollIntoViewIfNeeded()
    assert(await thumbnail.evaluate(async image => {
      await image.decode()
      return image.naturalWidth > 0
    }), '归档缩略图进入视口后应可解码')
  }
  await page.evaluate(() => window.scrollTo(0, 0))
  await screenshot(page, '05-历史归档')

  // Fresh contexts keep Chrome from selecting an already cached larger image.
  for (const width of [390, 1440]) {
    const context = await localContext(browser, directory, { viewport: { width, height: 844 }, deviceScaleFactor: 3 })
    try {
      const view = await context.newPage()
      await view.goto('/archive.html')
      const selected = await view.locator('.archive-row img').first().evaluate(async image => {
        await image.decode()
        return new URL(image.currentSrc).pathname
      })
      assert.equal(selected.startsWith('/img/previews/320/'), width === 390, selected)
    } finally {
      await context.close()
    }
  }
}

async function checkTheme(page) {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/')
  const theme = page.getByRole('button', { name: '夜间阅读' })
  const paper = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--sheet').trim())
  assert.equal(await paper(), '#1d1e1c')
  assert.equal(await theme.getAttribute('aria-pressed'), 'true')
  await theme.click()
  assert.equal(await paper(), '#faf9f5')
  assert.equal(await page.evaluate(() => localStorage.getItem('weekly-theme')), 'light')
  await page.reload()
  assert.equal(await paper(), '#faf9f5')
  assert.equal(await theme.getAttribute('aria-pressed'), 'false')
  await theme.click()
  await page.reload()
  assert.equal(await paper(), '#1d1e1c')
  await page.evaluate(() => localStorage.removeItem('weekly-theme'))
  await page.emulateMedia({ colorScheme: 'light' })
  await page.reload()
  assert.equal(await paper(), '#faf9f5')
}

async function checkSearch(browser, page) {
  await page.goto('/')
  const dialog = page.getByRole('dialog', { name: '搜索周刊' })
  const trigger = page.getByRole('button', { name: '搜索周刊', exact: true })
  const searchbox = dialog.getByRole('searchbox')
  const focused = (locator) => locator.evaluate((element) => element === document.activeElement)

  await trigger.focus()
  await page.keyboard.press('Control+k')
  await dialog.waitFor()
  assert(await focused(searchbox))
  const recent = dialog.locator('.search-results a')
  assert.equal(await recent.count(), 6)
  await page.keyboard.press('ArrowDown')
  assert(await focused(recent.nth(0)))
  await page.keyboard.press('ArrowDown')
  assert(await focused(recent.nth(1)))
  await page.keyboard.press('ArrowUp')
  assert(await focused(recent.nth(0)))
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert(await focused(trigger))

  await page.keyboard.press('Meta+k')
  await dialog.waitFor()
  await page.mouse.click(3, 3)
  await dialog.waitFor({ state: 'hidden' })
  assert(await focused(trigger))

  await trigger.click()
  for (const [word, target] of [['瓜廖尔堡', sample], ['Dijkstra', '/2026/phase-4.html'], ['写作技巧', '/2022/phase-13.html']]) {
    await searchbox.fill(word)
    await dialog.locator(`.search-results a[href*="${target}"]`).first().waitFor()
  }
  await searchbox.fill('"qzqzmorainezzzx"')
  await dialog.getByRole('status').filter({ hasText: '没有找到相关文章' }).waitFor()
  await searchbox.fill('瓜廖尔堡')
  await dialog.locator(`.search-results a[href*="${sample}"]`).first().waitFor()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await page.waitForURL((url) => url.pathname === sample)

  const unavailable = await localContext(browser, directory)
  try {
    await unavailable.route('**/pagefind.js', (route) => route.abort('blockedbyclient'))
    const page = await unavailable.newPage()
    await page.goto('/')
    await page.getByRole('button', { name: '搜索周刊', exact: true }).click()
    const search = page.getByRole('dialog', { name: '搜索周刊' })
    await search.getByRole('searchbox').fill('前端')
    await search.getByRole('status').filter({ hasText: '搜索暂不可用' }).waitFor()
    await search.getByRole('link', { name: '浏览历史归档' }).click()
    await page.getByRole('heading', { name: '历史归档' }).waitFor()
  } finally {
    await unavailable.close()
  }
}

async function checkTypeAndContrast(page) {
  const results = {}
  for (const colorScheme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme })
    await visibleLayout(page, fixtureBase + 'mixed.html')
    await page.keyboard.press('Tab')
    const { ratios, serif, sans, penLeft, width } = await page.evaluate(() => {
      const luminance = color => {
        const channels = color.match(/\d+/g).slice(0, 3).map(Number).map(value => value / 255)
        const [r, g, b] = channels.map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }
      const paper = luminance(getComputedStyle(document.body).backgroundColor)
      const contrast = color => {
        const ink = luminance(color)
        return (Math.max(ink, paper) + 0.05) / (Math.min(ink, paper) + 0.05)
      }
      const selectors = ['.entry-comment p', '.entry-intro p', '.cover-caption', '.issue-dateline', '.edition-entry h3 a']
      const styles = selectors.map(selector => getComputedStyle(document.querySelector(selector)))
      const ratios = styles.map(style => contrast(style.color))
      const focus = getComputedStyle(document.activeElement)
      ratios.push(focus.outlineStyle === 'none' ? 0 : contrast(focus.outlineColor))
      const entry = document.querySelector('.entry-comment')
      const pen = getComputedStyle(entry, '::before')
      return { ratios, serif: styles[0].fontFamily, sans: styles[1].fontFamily,
        penLeft: entry.getBoundingClientRect().left + parseFloat(pen.left),
        width: document.querySelector('.issue-reading').getBoundingClientRect().width }
    })
    assert(ratios.every(r => r >= 4.5), colorScheme + ' 对比度 ' + ratios.join(', '))
    assert.match(serif, /Georgia.*Songti/)
    assert.match(sans, /PingFang.*sans-serif/)
    assert(penLeft >= 0 && width <= 680)
    results[colorScheme] = ratios.map(r => Number(r.toFixed(2)))
  }
  console.log('评论、简介、图注、期次、标题链接和焦点对比度', JSON.stringify(results))
}

async function checkFixtures(page) {
  await page.setViewportSize({ width: 1440, height: 1360 })
  await visibleLayout(page, fixtureBase + 'mixed.html')
  const reading = page.locator('.edition-content')
  const entries = reading.locator('.edition-entry')
  assert.equal(await entries.count(), 9)
  assert.deepEqual(await reading.locator('.section-heading h2').allTextContents(),
    ['读代码，写代码', '把工作交给机器', '搭建自己的 Agent', '工具与订阅'])
  assert.deepEqual(await reading.locator('.edition-entry:has(.entry-comment) .entry-number').allTextContents(),
    ['01', '03', '04', '06'])
  assert.deepEqual(await reading.locator('.section-count').allTextContents(), ['2 篇', '3 篇', '3 篇', '1 篇'])
  assert.deepEqual(await reading.locator('.entry-number').allTextContents(), ['01', '02', '03', '04', '05', '06', '07', '08', '09'])
  assert.equal(await reading.locator('.entry-comment').count(), 4)
  assert.equal(await reading.locator('.entry-intro').count(), 5)
  assert.equal(await reading.locator('.edition-list').first().evaluate((element) => getComputedStyle(element).listStyleType), 'none')
  assert(!(await reading.innerText()).includes('不得出现'))
  await screenshot(page, '03-期刊桌面', true)

  await page.setViewportSize({ width: 390, height: 844 })
  await checkTypeAndContrast(page)
  await visibleLayout(page, fixtureBase + 'mixed.html')
  assert.equal(await reading.locator('.entry-comment p').first().evaluate((p) => getComputedStyle(p).fontSize), '18px')
  await screenshot(page, '04-期刊手机')
  await page.setViewportSize({ width: 375, height: 850 })
  await visibleLayout(page, fixtureBase + 'long-review.html')
  const comment = reading.locator('.entry-comment')
  assert.equal(await comment.locator('p').count(), paragraphs.length)
  assert.equal(await comment.locator('a').count(), paragraphs.length)
  assert.equal(await comment.locator('.edition-memo, .edition-project, .code-block').count(), 0)
  assert.equal(await reading.locator('.edition-memo strong').innerText(), '备忘：')
  assert.equal(await reading.locator('.edition-project a').innerText(), '静态阅读练习')
  const snippet = reading.locator('pre')
  assert(await snippet.evaluate((pre) => pre.scrollWidth > pre.clientWidth))
  await page.evaluate(() => {
    let clipboardValue = ''
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        async writeText(text) { clipboardValue = text },
        async readText() { return clipboardValue },
      },
    })
  })
  const sectionBorders = await reading.locator('.edition-project').evaluate(project => {
    const memo = project.nextElementSibling
    return [
      getComputedStyle(project).borderBlockEndWidth,
      getComputedStyle(memo).borderBlockStartWidth,
      project.getBoundingClientRect().bottom === memo.getBoundingClientRect().top,
    ]
  })
  assert.deepEqual(sectionBorders, ['1px', '0px', true])
  await reading.getByRole('button', { name: '复制 javascript 代码' }).click()
  await reading.getByRole('status').filter({ hasText: '代码已复制' }).waitFor()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), code)

  await visibleLayout(page, fixtureBase + 'no-review.html')
  assert.equal(await reading.locator('.entry-number, .entry-comment, .section-heading').count(), 0)
  assert.equal(await reading.locator('.entry-intro').innerText(), '这是一句唯一公开的独立导读。')

  await page.setViewportSize({ width: 1440, height: 1710 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await visibleLayout(page, fixtureBase + 'note.html')
  assert.equal(await reading.locator('.edition-entry').count(), 0)
  assert.equal(await reading.locator('blockquote').count(), 1)
  assert.equal(await reading.locator('.code-block').count(), 1)
  await screenshot(page, '06-夜间手记')
  await page.emulateMedia({ colorScheme: 'light' })
}

const fixtures = await createFixtures(directory)
const browser = await openChrome()
try {
  await mkdir(screens, { recursive: true })
  const context = await localContext(browser, directory, { fixtures, colorScheme: 'light' })
  const page = await context.newPage()
  page.setDefaultTimeout(10_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await checkLayout(page)
  await checkCommunity(page)
  await checkBookmarks(browser, page)
  await checkArchive(browser, page)
  await checkTheme(page)
  await checkSearch(browser, page)
  await checkReaderAccessibility(page)
  await checkFixtures(page)
  assert.deepEqual(errors, [])
  console.log(`本地 Chrome 阅读验收通过 · ${screens}`)
} finally {
  await browser.close()
}
