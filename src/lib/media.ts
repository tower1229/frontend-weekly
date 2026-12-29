import { createHash } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { load } from 'cheerio'
import sharp from 'sharp'
import legacy from '../../content/legacy-media.json'
import { issues, root } from './publication'

const contentTypes: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.png': 'image/png', '.pdf': 'application/pdf', '.svg': 'image/svg+xml',
}
const existing: Record<string, string> = legacy

// Thumbnails are Edge assets. The original always remains the cover, social image
// and RSS image. Query parameters on a historical URL belong to that URL only.
const thumbPrefix = '/img/previews/'
const compactPrefix = thumbPrefix + '320/'
export function coverThumbnail(src: string, width: 320 | 640 = 640) {
  const prefix = width === 320 ? compactPrefix : thumbPrefix
  return prefix + src.split('?')[0].slice('/img/'.length) + '.webp'
}

export async function publicMedia() {
  const allowed = new Set(Object.keys(existing))
  for (const issue of await issues()) {
    if (issue.cover) {
      allowed.add(coverThumbnail(issue.cover.src, 320))
      allowed.add(coverThumbnail(issue.cover.src, 640))
    }
    if (issue.legacy) continue
    if (issue.cover) allowed.add(issue.cover.src)
    const $ = load(issue.html, null, false)
    $('[src^="/img/"],[href^="/img/"]').each((_, node) => {
      const path = decodeURIComponent(($(node).attr('src') || $(node).attr('href') || '').split(/[?#]/)[0])
      if (existing[path]) return
      // New illustrations must be scoped to this edition. A draft cover in
      // public/img/bing must not be able to escape via another item's body.
      if (!path.startsWith('/img/issues/' + issue.key + '/') || !/^\/img\/issues\/\d{4}\/phase-\d+\/[\w-]+\.(webp|png|jpe?g)$/.test(path)) {
        throw new Error('正文图片尚未登记 ' + path)
      }
      allowed.add(path)
    })
  }
  return [...allowed].sort()
}

export async function serveAsset(asset: string) {
  const prefix = asset.startsWith(compactPrefix) ? compactPrefix : thumbPrefix
  const thumbnail = asset.startsWith(prefix)
  const path = thumbnail ? '/img/' + asset.slice(prefix.length, -'.webp'.length) : asset
  const dest = join(root, 'public', path)
  if (await realpath(dest) !== dest) throw new Error('只允许使用常规媒体文件 ' + path)
  const data = await readFile(dest)
  if (existing[path] && createHash('sha256').update(data).digest('hex') !== existing[path]) {
    throw new Error('历史媒体内容变化 ' + path)
  }
  const type = contentTypes[extname(asset).toLowerCase()]
  if (!type) throw new Error('不支持的媒体 ' + path)
  const width = prefix === compactPrefix ? 320 : 640
  const payload = thumbnail
    ? await sharp(data).autoOrient().resize({ width, withoutEnlargement: true }).webp({ quality: 73, effort: 3 }).toBuffer()
    : data
  return new Response(new Uint8Array(payload), { headers: { 'Content-Type': type } })
}
