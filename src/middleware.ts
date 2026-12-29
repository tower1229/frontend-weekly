import { defineMiddleware } from 'astro:middleware'

// Draft previews share the public subsetter, but never write a font to disk.
const previews = new Map<string, Uint8Array<ArrayBuffer>>()
const prefix = '/_weekly-preview/fonts/'

function storeFont(path: string, bytes: Buffer) {
  const url = prefix + path.split('/').at(-1)
  previews.delete(url)
  previews.set(url, Uint8Array.from(bytes))
  if (previews.size > 32) previews.delete(previews.keys().next().value!)
  return url
}

export const onRequest = defineMiddleware(async ({ url, request }, next) => {
  if (!import.meta.env.DEV || request.method !== 'GET') return next()
  if (url.pathname.startsWith(prefix)) {
    const bytes = previews.get(url.pathname)
    return bytes
      ? new Response(bytes, { headers: { 'Content-Type': 'font/woff2', 'Cache-Control': 'no-store' } })
      : new Response(null, { status: 404 })
  }
  const response = await next()
  if (!response.ok || !response.headers.get('content-type')?.startsWith('text/html')) return response
  const { withReaderFonts } = await import('../scripts/reader-fonts.mjs')
  const html = await withReaderFonts(await response.text(), storeFont)
  const headers = new Headers(response.headers)
  headers.delete('content-length')
  return new Response(html, { status: response.status, headers })
})
