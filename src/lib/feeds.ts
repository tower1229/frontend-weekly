import { absoluteBody, issueDescription } from './publication'
import { absolute, intro, name } from './seo'
import type { Issue } from './types'

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }

export function xml(text: string) {
  return text.replace(/[&<>"']/g, char => entities[char])
}

export function textResponse(body: string, type = 'text/plain') {
  return new Response(body, { headers: { 'Content-Type': type + '; charset=utf-8' } })
}

function rssItem(issue: Issue) {
  const url = absolute(issue.url)
  const html = absoluteBody(issue.html, url)
  const image = issue.cover
    ? '<figure><a href="' + xml(issue.cover.href) + '"><img src="' + xml(absolute(issue.cover.src)) +
      '" alt="' + xml(issue.cover.alt) + '"></a><figcaption>' +
      (issue.cover.creditHtml || xml(issue.cover.credit)) + '</figcaption></figure>' : ''
  const title = issue.label + ' · ' + issue.headline
  return [
    '<item><title>' + xml(title) + '</title><link>' + url + '</link>',
    '<guid isPermaLink="true">' + url + '</guid>',
    issue.date ? '<pubDate>' + new Date(issue.date + 'T00:00:00+08:00').toUTCString() + '</pubDate>' : '',
    '<description>' + xml(issueDescription(issue)) + '</description>',
    '<content:encoded>' + xml(image + html) + '</content:encoded></item>',
  ].join('')
}

export function rss(editions: Issue[]) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:atom="http://www.w3.org/2005/Atom"><channel>',
    '<title>' + name + '</title><description>' + intro + '</description>',
    '<language>zh-CN</language><link>' + absolute('/') + '</link>',
    '<atom:link href="' + absolute('/rss.xml') + '" rel="self" type="application/rss+xml"/>',
    ...editions.map(rssItem),
    '</channel></rss>',
  ].join('\n')
}
