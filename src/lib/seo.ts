import { issueDescription } from './publication'
import type { Cover, Issue } from './types'

export const origin = 'https://frontend-weekly.com'
export const name = '开发者周刊'
export const intro = '送给开发者的每周一小时阅读清单'
export const absolute = (url: string) => new URL(url, origin).href

type Metadata = {
  url: string
  title: string
  description: string
  cover?: Cover
  date?: string
  data?: Record<string, unknown>
  article?: boolean
  noindex?: boolean
}

export function homeMeta(feature?: Issue): Metadata {
  const title = name + ' · ' + intro + '（原前端周刊）'
  return {
    url: '/', title, cover: feature?.cover,
    description: name + '（原前端周刊）每周分享软件、硬件与 AI 领域的技术实践、工具和个人思考。' +
      (feature ? '本期读《' + feature.headline + '》。' : ''),
    data: {
      '@context': 'https://schema.org', '@type': 'WebSite',
      name, alternateName: ['前端周刊', 'frontend-weekly'], url: absolute('/'), inLanguage: 'zh-CN',
    },
  }
}

export function issueMeta(issue: Issue): Metadata {
  const title = [...new Set([issue.title, issue.headline, name])].join(' · ')
  const description = issueDescription(issue)
  return {
    title, url: issue.url, description, article: true, cover: issue.cover, date: issue.date,
    data: {
      '@context': 'https://schema.org', '@type': 'Article', inLanguage: 'zh-CN',
      headline: issue.title, description,
      mainEntityOfPage: absolute(issue.url), url: absolute(issue.url),
      publisher: { '@type': 'Organization', name, url: absolute('/') },
      datePublished: issue.date, image: issue.cover && absolute(issue.cover.src.split('?')[0]),
      articleSection: issue.topics.length ? issue.topics : undefined,
    },
  }
}

export function archiveMeta(issues: Issue[]): Metadata {
  return {
    url: '/archive.html', title: '历史归档 · ' + name,
    description: '按年份与主题浏览开发者周刊（原前端周刊）自 ' + issues.at(-1)?.year +
      ' 年起的 ' + issues.length + ' 期选文与手记。',
    data: {
      '@context': 'https://schema.org', '@type': 'ItemList',
      numberOfItems: issues.length,
      itemListElement: issues.map((item, i) => ({
        '@type': 'ListItem', position: i + 1, name: item.label + ' ' + item.headline, url: absolute(item.url),
      })),
    },
  }
}

export type { Metadata }
