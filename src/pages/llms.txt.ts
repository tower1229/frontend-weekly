import { issues } from '../lib/publication'
import { absolute, intro, name } from '../lib/seo'
import { textResponse } from '../lib/feeds'

export async function GET() {
  const latest = (await issues()).slice(0, 7).map(issue => {
    const label = (issue.label + ' · ' + issue.headline).replace(/[\[\]\n]/g, ' ')
    return '- [' + label + '](' + absolute(issue.url) + ')'
  })
  return textResponse([
    '# ' + name, '', '> ' + intro + '。原名「前端周刊」，收录技术选文、作者评论和个人手记。',
    '', '## 归档与订阅', '',
    '- [历史归档](' + absolute('/archive.html') + ')',
    '- [RSS 订阅](' + absolute('/rss.xml') + ')',
    '', '## 常青指南', '',
    '- [英文文档阅读套装](' + absolute('/tools.html') + ')',
    '- [0 元建站方案](' + absolute('/program.html') + ')',
    '', '## 近期周刊', '', ...latest, '',
  ].join('\n'))
}
