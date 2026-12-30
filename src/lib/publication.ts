import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import sharp from 'sharp'
import { load } from 'cheerio'
import { readSubmission } from '../../scripts/issue-content.mjs'
import { readEditions, isNext } from '../../scripts/editions.mjs'
import { legacyGuide, legacyIssue } from './legacy'
import type { Cover, Guide, Issue } from './types'

type Edition = { key: string; date?: string; legacy?: true }

export const root = process.cwd()

export async function readPage(key: string) {
  return readFile(resolve(root, key + '.md'), 'utf8')
}

async function dimensions(photo?: Omit<Cover, 'width' | 'height'>): Promise<Cover | undefined> {
  if (!photo) return undefined
  const path = photo.src.split('?')[0]
  if (!/^\/img\/(?:bing|covers)\/[\w.-]+$/.test(path)) throw new Error('封面路径无效 ' + photo.src)
  const { autoOrient: { width, height } } = await sharp(resolve(root, 'public' + path)).metadata()
  if (!width || !height) throw new Error('封面尺寸无效 ' + photo.src)
  return { ...photo, width, height }
}

async function loadIssue(record: Edition, preview = false): Promise<Issue> {
  const { key, date, legacy } = record
  const source = await readPage(key)
  const [yearKey, slug] = key.split('/')
  const number = slug.startsWith('phase-') ? Number(slug.slice(6)) : undefined
  const label = number ? yearKey + ' 年第 ' + number + ' 期' : slug
  const base = { key, url: '/' + key + '.html', year: Number(yearKey), number, label, date }
  if (legacy) {
    const issue = legacyIssue(key, source)
    return { ...base, ...issue, cover: await dimensions(issue.cover), legacy: true }
  }
  const parsed = await readSubmission(source, { key, root, preview, date: date ?? new Date().toISOString().slice(0, 10) })
  if (parsed.status !== 'ready' && !preview) throw new Error(key + ' · ' + parsed.reason)
  if (preview) console.log('[本地草稿]', key, parsed.status, parsed.reason)
  const { html, title, headlines, summary, topics, cover, communityInvite } = parsed
  return {
    ...base, title: title || label, html, headlines, topics, summary, anchors: [], communityInvite,
    headline: parsed.headline || headlines[0] || topics[0] || title || label,
    cover: await dimensions(cover), legacy: false,
  }
}

export function previewKey(): string | undefined {
  // Both checks are intentional: a release build cannot inherit a preview.
  return import.meta.env.DEV ? process.env.WEEKLY_PREVIEW_DRAFT : undefined
}

let loaded: Promise<Issue[]> | undefined
export function issues(): Promise<Issue[]> {
  if (loaded && !import.meta.env.DEV) return loaded
  const records: Edition[] = readEditions(root)
  const preview = previewKey()
  if (preview) {
    if (!isNext(records.at(-1)?.key, preview)) throw new Error('不是下一期草稿')
    records.push({ key: preview })
  }
  loaded = Promise.all(records.reverse().map(record => loadIssue(record, preview === record.key)))
  return loaded
}

export async function guide(key: 'program' | 'tools'): Promise<Guide> {
  return legacyGuide(key, await readPage(key))
}

// The public data has no field for a second body. Reuse this representation
// for metadata, feeds and search, without reparsing Markdown in those paths.
export function issueDescription(issue: Issue) {
  const excerpt = [issue.headline, issue.summary].filter((v, i, values) => v && values.indexOf(v) === i).join('。')
  return [...(issue.label + '。' + excerpt)].slice(0, 155).join('')
}

export function absoluteBody(html: string, baseUrl: string) {
  const $ = load(html, null, false)
  // Feeds do not need the site's responsive presentation.
  $('.community-invite img').removeAttr('srcset')
  for (const attr of ['href', 'src']) {
    $('[' + attr + ']').each((_, node) => {
      const raw = $(node).attr(attr)
      if (raw) $(node).attr(attr, new URL(raw, baseUrl).href)
    })
  }
  return $.html()
}
