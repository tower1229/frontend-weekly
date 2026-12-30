import { createHash } from 'node:crypto'
import MarkdownIt from 'markdown-it'
import { load } from 'cheerio'
import { wechat } from './community.ts'
import type { Guide } from './types'

const md = new MarkdownIt({ html: false, linkify: true })
const aliases = new Map([
  ['program/0 元建站方案', '_0元建站方案'],
  ['program/CDN 加速', 'cdn加速'],
  ['program/免费 SSL 证书', '免费ssl证书'],
  ['2020/phase-6/前端周刊：2020-6 期', '前端周刊-2020-6期'],
  ['2024/phase-3/用正确的方法刻意练习，每个人都能写出一手漂亮的字', '用正确的方法刻意练习-每个人都能写出一手漂亮的字'],
])
const special = new Map([
  ['2018/2018-03-19', '这个周宝宝出生了，所以周刊开天窗了，哈哈'],
  ['2019/2019-01-28', '本期保留了前端开发和行业周边两个栏目标题'],
  ['2019/2019-04-29', '劳动节快乐！与 996 黑名单'],
])

// Keep the previously published fragments, including old aliases, even when
// the new theme changes the heading level or moves the cover into a figure.
function renderLegacy(key: string, source: string) {
  const $ = load(md.render(source.replaceAll(':tada:', '🎉')), null, false)
  const seen = new Set<string>()
  const anchors: string[] = []
  $('h1,h2,h3,h4,h5,h6').each((_, node) => {
    const el = $(node)
    const label = el.text().trim()
    const base = label.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '-').replace(/^-|-$/g, '').replace(/^(?=\d)/, '_')
    let id = base
    for (let n = 1; seen.has(id); n++) id = base + '-' + n
    seen.add(id)
    const alias = aliases.get(key + '/' + label)
    el.attr('id', id)
    if (alias && alias !== id) el.prepend($('<span>').attr('id', alias))
    if (node.name === 'h1') {
      anchors.push(id)
      if (alias && alias !== id) anchors.push(alias)
    }
  })
  $('blockquote > p').each((_, node) => {
    const alias = aliases.get(key + '/' + $(node).text().trim())
    if (alias) $(node).attr('id', alias)
  })
  // A recommendation keeps its fragment if a different article is inserted.
  const links = $('li > a:first-child, li > p > a:first-child, p > a:only-child')
  links.each((_, link) => {
    const title = $(link).text().trim()
    const href = $(link).attr('href')
    if (!title || !href?.match(/^https?:\/\//)) return
    const id = 'link-' + createHash('sha256').update(href).digest('hex').slice(0, 12)
    if (!seen.has(id)) {
      seen.add(id)
      $(link).attr('id', id)
    }
  })
  return { $, anchors }
}

// Replace only the old closing notice, after its bookmark IDs have been assigned.
function retireClosingNotice($: ReturnType<typeof load>) {
  const heading = $.root().children('h2#前端周刊')
  if (heading.html() !== '前端周刊') return
  const notice = heading.next('p:last-child')
  const link = notice.children('a:only-child')
  if (notice.text() !== '更新内容请访问《前端周刊》' || link.html() !== '《前端周刊》' ||
    link.attr('href') !== 'https://frontend-weekly.com/') return

  heading.replaceWith('<span id="前端周刊" aria-hidden="true"></span>')
  // An earlier link to the homepage may already own the bookmark.
  const id = link.attr('id')
  if (id) notice.replaceWith($('<span aria-hidden="true">').attr('id', id))
  else notice.remove()
}

// Keep the original image URL, wording and fragment, including in the feed.
function formatCommunityInvite($: ReturnType<typeof load>) {
  const heading = $.root().children('h2#加群交流')
  const note = heading.next('p')
  const code = note.next('p')
  const image = code.children('img:only-child')
  if (heading.html() !== wechat.heading || note.html() !== wechat.note ||
    image.attr('src') !== wechat.original || code.text().trim()) return false

  image.attr({ alt: '微信加群二维码', srcset: wechat.code, width: '164', height: '164', loading: 'lazy' })
  heading.add(note).add(code).wrapAll('<section class="community-invite" data-pagefind-ignore></section>')
  return true
}

export function legacyIssue(key: string, source: string) {
  if (key === '2018/2018-03-19') source = '# 前端周刊：2018-03-19\n\n' + source
  const { $, anchors } = renderLegacy(key, source)
  retireClosingNotice($)
  const communityInvite = formatCommunityInvite($)
  const title = $('h1').first().text().trim()
  if (!title) throw new Error('旧稿缺少标题 ' + key)
  $('h1').first().remove()
  const photo = $('img').first()
  let cover
  const src = photo.attr('src')
  if (src && /^\/img\/(bing|covers)\//.test(src)) {
    const href = photo.parent('a').attr('href')
    if (!href) throw new Error('旧稿封面缺失来源 ' + key)
    const paragraph = photo.closest('p')
    const byline = paragraph.next('p')
    const signed = /^(?:摄影|封面|署名)[：:]/.test(byline.text())
    const query = new URL(href).searchParams.get('q')
    cover = {
      src, href, alt: photo.attr('alt') || query || title,
      credit: signed ? byline.text() : '',
      creditHtml: signed ? byline.html() ?? undefined : undefined,
    }
    if (signed) byline.remove()
    paragraph.remove()
  }
  const topics: string[] = []
  const headlines: string[] = []
  let footer = false
  let leadText = ''
  $('h2, a[id^="link-"]').each((_, node) => {
    const text = $(node).text().trim()
    if (node.name === 'h2') {
      if (/^(加群交流|前端周刊)$/.test(text)) footer = true
      if (!footer && text) topics.push(text)
    } else if (!footer && text && !/^【(?:腾讯云|阿里云|七牛云)】/.test(text)) {
      if (!headlines.length) {
        // Only use the lead item's own published introduction. A shared
        // list may have a quote attached to some other recommendation.
        const list = $(node).closest('ul,ol')
        if (list.children('li').length === 1) {
          leadText = list.next('blockquote').text().trim().replace(/\s+/g, ' ')
        }
      }
      headlines.push(text)
    }
  })
  const headline = special.get(key) ?? headlines[0] ?? title
  const summary = special.get(key) ?? (leadText || headlines.slice(1, 4).join(' · ') || topics.join(' · ') || headline)
  return { title, cover, anchors, html: $.html(), topics, headlines, headline, summary, communityInvite }
}

const guideDescriptions = {
  tools: '如何阅读英文技术文档？介绍双语对照、划词翻译和查阅原始资料的工具与使用经验。',
  program: '从 GitHub Pages、对象存储和 CDN 到域名、证书与备案，梳理静态网站搭建中的服务选择和实践经验。',
}

export function legacyGuide(key: keyof typeof guideDescriptions, source: string): Guide {
  const { $ } = renderLegacy(key, source.replace(/^## /, '# '))
  return {
    url: '/' + key + '.html', title: $('h1').text().trim(),
    description: guideDescriptions[key], html: $.html(),
  }
}
