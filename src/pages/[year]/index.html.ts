import type { APIRoute } from 'astro'
import { readEditions, publishedYears } from '../../../scripts/editions.mjs'
import { absolute } from '../../lib/seo'

export function getStaticPaths() {
  return publishedYears(readEditions()).map(year => ({ params: { year } }))
}

export const GET: APIRoute = ({ params }) => {
  const year = params.year
  const href = '/archive.html#archive-' + year
  return new Response(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>${year} 年归档 · 开发者周刊</title>
<meta http-equiv="refresh" content="0;url=${href}">
<link rel="canonical" href="${absolute('/archive.html')}"></head>
<body><a href="${href}">${year} 年开发者周刊归档</a></body></html>`, {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  })
}
