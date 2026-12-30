import { createHash } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import { extname, join } from 'node:path'
import sharp from 'sharp'
import legacy from '../../content/legacy-media.json'
import { illustrationReferences } from '../../scripts/issue-input.mjs'
import type { Cover } from './types'
import { issues, root } from './publication'
import { wechat, qq } from './community'

const contentTypes: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.png': 'image/png', '.pdf': 'application/pdf', '.svg': 'image/svg+xml',
}
const existing: Record<string, string> = legacy

// Thumbnails are Edge assets. The original always remains the cover, social image
// and RSS image. Query parameters on a historical URL belong to that URL only.
const thumbPrefix = '/img/previews/'
const thumbWidths = [320, 640, 800, 1100, 1360] as const
type ThumbWidth = typeof thumbWidths[number]
const widthPrefix = (width: ThumbWidth) => width === 640 ? thumbPrefix : thumbPrefix + width + '/'
export function coverThumbnail(src: string, width: ThumbWidth = 640) {
  const prefix = widthPrefix(width)
  return prefix + src.split('?')[0].slice('/img/'.length) + '.webp'
}

// Keep existing 320/640 files at their original URLs, even after a new issue is published.
function widthsFor(cover: Cover) {
  return thumbWidths.filter(width => width <= 640 || width < cover.width)
}

export function coverSources(cover: Cover, compact = false) {
  const choices = new Map<number, string>()
  for (const width of widthsFor(cover)) {
    if (compact && width > 640) continue
    choices.set(Math.min(width, cover.width), coverThumbnail(cover.src, width))
  }
  if (!compact) choices.set(cover.width, cover.src)
  return [...choices].map(([width, src]) => src + ' ' + width + 'w').join(', ')
}

export async function publicMedia() {
  const allowed = new Set([...Object.keys(existing), wechat.code, qq.code])
  for (const issue of await issues()) {
    if (issue.cover) {
      for (const width of widthsFor(issue.cover)) allowed.add(coverThumbnail(issue.cover.src, width))
    }
    if (issue.legacy) continue
    if (issue.cover) allowed.add(issue.cover.src)
    for (const path of illustrationReferences(issue.html, issue.key)) allowed.add(path)
  }
  return [...allowed].sort()
}

export async function serveAsset(asset: string) {
  const thumbnail = asset.startsWith(thumbPrefix)
  const width = thumbWidths.find(size => size !== 640 && asset.startsWith(widthPrefix(size))) ?? 640
  const prefix = widthPrefix(width)
  const path = thumbnail ? '/img/' + asset.slice(prefix.length, -'.webp'.length) : asset
  const community = path === wechat.code || path === qq.code
  const dest = join(root, community ? 'src/assets' : 'public', path)
  if (await realpath(dest) !== dest) throw new Error('只允许使用常规媒体文件 ' + path)
  const data = await readFile(dest)
  if (existing[path] && createHash('sha256').update(data).digest('hex') !== existing[path]) {
    throw new Error('历史媒体内容变化 ' + path)
  }
  const type = contentTypes[extname(asset).toLowerCase()]
  if (!type) throw new Error('不支持的媒体 ' + path)
  const payload = thumbnail
    ? await sharp(data).autoOrient().resize({ width, withoutEnlargement: true }).webp({ quality: 73, effort: 3 }).toBuffer()
    : data
  return new Response(new Uint8Array(payload), { headers: { 'Content-Type': type } })
}
