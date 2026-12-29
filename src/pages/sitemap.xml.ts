import { canonicalPaths, readEditions } from '../../scripts/editions.mjs'
import { absolute } from '../lib/seo'
import { textResponse, xml } from '../lib/feeds'

export function GET() {
  const urls = canonicalPaths(readEditions()).map(path => '<url><loc>' + xml(absolute(path)) + '</loc></url>')
  return textResponse([
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls, '</urlset>',
  ].join('\n'), 'application/xml')
}
