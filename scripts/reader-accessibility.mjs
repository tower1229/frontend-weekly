import assert from 'node:assert/strict'
import { fixtureBase, sample } from './reader-fixtures.mjs'

export async function visibleLayout(page, path) {
  const response = await page.goto(path)
  assert.equal(response.status(), 200, path)
  const layout = await page.evaluate(() => ({
    pageWidth: document.documentElement.scrollWidth,
    width: document.documentElement.clientWidth,
    headings: document.querySelectorAll('main h1').length,
  }))
  assert.equal(layout.headings, 1, path)
  assert(layout.pageWidth <= layout.width, `${path} 横向溢出 ${layout.pageWidth} > ${layout.width}`)
  return layout
}

async function checkSearchControls(page) {
  const trigger = page.getByRole('button', { name: '搜索周刊', exact: true })
  const dialog = page.getByRole('dialog', { name: '搜索周刊' })
  const input = dialog.getByRole('searchbox')
  const close = dialog.getByRole('button', { name: '关闭搜索', exact: true })
  const cdp = await page.context().newCDPSession(page)

  try {
    for (const width of [195, 390]) {
      await page.setViewportSize({ width, height: 844 })
      await page.goto('/')
      await trigger.click()
      assert.equal(await close.innerText(), '关闭')
      const fitsKeyboard = await dialog.evaluate(box => {
        // Simulate a virtual keyboard without shrinking the layout viewport.
        const view = window.visualViewport
        Object.defineProperties(view, {
          height: { configurable: true, value: 322 },
          offsetTop: { configurable: true, value: 58 },
        })
        view.dispatchEvent(new Event('resize'))
        const { top, bottom } = box.getBoundingClientRect()
        delete view.height
        delete view.offsetTop
        view.dispatchEvent(new Event('resize'))
        return top >= 58 && bottom <= 380 && box.scrollHeight > 322
      })
      assert(fitsKeyboard, '搜索结果应可在软键盘上方滚动')
      const closeBox = await close.boundingBox()
      assert(closeBox.width >= 44 && closeBox.height >= 44)
      await input.fill('Dijkstra')
      const { root } = await cdp.send('DOM.getDocument')
      const { nodeId } = await cdp.send('DOM.querySelector', {
        nodeId: root.nodeId, selector: '#weekly-search input[type="search"]',
      })
      const { node } = await cdp.send('DOM.describeNode', { nodeId, depth: -1, pierce: true })
      const pending = [...node.shadowRoots ?? []]
      let clear
      while (pending.length > 0) {
        const child = pending.shift()
        if (child.attributes?.includes('-webkit-search-cancel-button')) {
          clear = child
          break
        }
        pending.push(...child.children ?? [])
      }
      assert(clear, '搜索输入框应保留 Chrome 原生清空控件')
      const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId: clear.backendNodeId })
      const [left, top, right, , , bottom] = model.content
      assert(left < right && right < closeBox.x && top < bottom, '清空和关闭应是独立可点按的区域')
      await page.mouse.click((left + right) / 2, (top + bottom) / 2)
      assert.equal(await input.inputValue(), '')
      await dialog.getByRole('status').filter({ hasText: '近期周刊' }).waitFor()

      await input.fill('Dijkstra')
      await input.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      assert(await trigger.evaluate(button => button === document.activeElement))

      await trigger.click()
      await close.click()
      await dialog.waitFor({ state: 'hidden' })
      assert(await trigger.evaluate(button => button === document.activeElement))
    }
  } finally {
    await cdp.detach()
  }
}

async function accessibilityTree(page) {
  const cdp = await page.context().newCDPSession(page)
  try {
    const { nodes } = await cdp.send('Accessibility.getFullAXTree')
    return nodes.filter(node => !node.ignored)
  } finally {
    await cdp.detach()
  }
}

async function checkCoverAccessibility(page) {
  await page.setViewportSize({ width: 390, height: 844 })
  await visibleLayout(page, '/2026/phase-2.html')
  const figure = page.locator('.issue-cover')
  const alt = await figure.locator('img').getAttribute('alt')
  assert(alt)
  assert.equal(await figure.getByRole('link', { name: alt, exact: true }).count(), 1)
  const caption = figure.locator('#cover-source-caption')
  assert((await caption.innerText()).includes(alt))
  const license = figure.getByRole('link', { name: 'CC BY 4.0', exact: true })
  assert.equal(await license.getAttribute('href'), 'https://creativecommons.org/licenses/by/4.0/')

  const nodes = await accessibilityTree(page)
  const matching = nodes.filter(node => node.name?.value === alt)
  assert.deepEqual(matching.map(node => node.role.value).sort(), ['image', 'link'])
  assert(nodes.some(node => node.role?.value === 'link' && node.name?.value === 'CC BY 4.0'))

  for (const [locator, selector] of [[caption, '.cover-source'], [license, '.cover-credit a']]) {
    await locator.scrollIntoViewIfNeeded()
    assert(await locator.evaluate((element, target) => {
      const rect = element.getBoundingClientRect()
      return Boolean(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)?.closest(target))
    }, selector))
  }
}

async function checkReadingReflow(page) {
  for (const width of [195, 375, 390, 768, 820]) {
    await page.setViewportSize({ width, height: 850 })
    await visibleLayout(page, sample)
    const intro = page.locator('.legacy-content > ul + blockquote').first()
    assert(await intro.evaluate(quote => {
      const style = getComputedStyle(quote)
      const position = quote.getBoundingClientRect()
      const title = quote.previousElementSibling.getBoundingClientRect()
      return style.marginInlineStart === '0px' && style.marginInlineEnd === '0px' &&
        position.left === title.left && position.width === title.width
    }), `${width}px 历史简介应与标题对齐`)

    await visibleLayout(page, fixtureBase + 'note.html')
    assert(await page.locator('.edition-note blockquote').evaluate(quote => {
      const style = getComputedStyle(quote)
      return style.marginInlineStart === '0px' && style.marginInlineEnd === '0px' &&
        quote.getBoundingClientRect().left === quote.parentElement.getBoundingClientRect().left
    }), `${width}px 手记引文应只保留图标内边距`)

    await visibleLayout(page, fixtureBase + 'mixed.html')
    const measurements = await page.evaluate(() => {
      const title = document.querySelector('main h1')
      const comment = document.querySelector('.entry-comment')
      const review = comment.querySelector('p')
      const intro = document.querySelector('.entry-intro p')
      const sizes = () => [title, review, intro].map(element => parseFloat(getComputedStyle(element).fontSize))
      const initial = sizes()
      const rootSize = parseFloat(getComputedStyle(document.documentElement).fontSize)
      document.documentElement.style.fontSize = `${rootSize * 2}px`
      const pen = getComputedStyle(comment, '::before')
      const button = document.querySelector('.theme-toggle').getBoundingClientRect()
      const icon = [...document.querySelectorAll('.theme-toggle svg')].find(el => el.getBoundingClientRect().height)
      const bounds = icon.getBoundingClientRect()
      return {
        initial,
        scaled: sizes(),
        penInset: parseFloat(pen.insetInlineStart),
        penWidth: parseFloat(pen.width),
        reviewIndent: parseFloat(getComputedStyle(review).textIndent),
        readingWidth: comment.closest('.issue-reading').clientWidth,
        width: comment.scrollWidth,
        titleWidth: title.scrollWidth,
        pageWidth: title.closest('main').clientWidth,
        offset: bounds.top + bounds.height / 2 - button.top - button.height / 2,
      }
    })
    assert(measurements.scaled.every((size, index) => size > measurements.initial[index]), `${width}px 阅读字号应随根字号放大`)
    assert(Math.abs(measurements.offset) <= 1, '主题按钮图标应在放大后保持居中')
    assert(measurements.penInset === 0 && measurements.penWidth < measurements.reviewIndent,
      `${width}px 笔尖应留在评论首行，且与文字分开`)
    assert(measurements.width <= measurements.readingWidth && measurements.titleWidth <= measurements.pageWidth,
      `${width}px 放大后主标题或评论溢出`)
  }

  const nodes = await accessibilityTree(page)
  assert.equal(nodes.filter(node => node.role?.value === 'group' && node.name?.value === '作者评论').length, 4)
}

async function checkFontFallback(context) {
  const texts = []
  for (const block of [false, true]) {
    const page = await context.newPage()
    try {
      await page.setViewportSize({ width: 390, height: 844 })
      if (block) await page.route('**/*.woff2', route => route.abort())
      await visibleLayout(page, fixtureBase + 'mixed.html')
      // Simulate a device without any of the Chinese serif fonts in --serif.
      await page.addStyleTag({ content: ':root { --serif: Georgia, "Weekly Serif SC", serif !important }' })
      const result = await page.evaluate(async () => {
        const main = document.querySelector('main')
        const comment = main.querySelector('.entry-comment p')
        comment.getBoundingClientRect()
        await document.fonts.ready
        const faces = [...document.fonts].filter(font => font.family.includes('Weekly Serif SC'))
        return {
          states: faces.map(font => font.status),
          text: main.innerText,
          readable: comment.checkVisibility() && comment.getBoundingClientRect().height > 0 &&
            document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        }
      })
      assert(result.states.includes(block ? 'error' : 'loaded'))
      assert(result.readable && result.text.length > 100 && !result.text.includes('不得出现'))
      texts.push(result.text)
    } finally {
      await page.close()
    }
  }
  assert.equal(texts[1], texts[0], '字库不可用时应能读到相同正文')
}

export async function checkReaderAccessibility(page) {
  await checkSearchControls(page)
  await checkCoverAccessibility(page)
  await checkReadingReflow(page)
  await checkFontFallback(page.context())
}
