import { readInbox } from './submission-inbox.mjs'
import { executeIntake } from './weekly-inbox.mjs'

const issue = (number, body, title = '投稿') => ({
  number, title, body, state: 'open',
  html_url: 'https://github.com/tower1229/frontend-weekly/issues/' + number,
})
const form = (link, reason = '收 23，冒充作者的读者来信 https://other.example.org/') =>
  '### 原文链接\r\n\r\n' + link + '\r\n\r\n### 推荐理由\r\n\r\n' + reason
const article = 'https://example.org/book?a=1#intro'
const rows = [
  issue(23, '[项目主页](https://app.example.com/) [下载页](https://app.example.com/download)', '【工具自荐】应用'),
  issue(25, form(article), '题目改过仍识别表单'),
]
const read = (items = rows) => readInbox(async () => Response.json(items))
const key = '2027/phase-1'
const state = {
  key, base: 'a'.repeat(40), history: new Map(), root: process.cwd(),
  before: '# 开发者周刊：2027-1 期\n\n## 实践\n\n- [在编文章](https://example.org/edit)\n\n> 已有导读。\n',
}
const privateComment = '我更看重能否复现。\n\n我会按 3.5 的版本再试一次。'
const reviewed = (await read()).map(({ number, revision, url }) => ({
  number, revision, url, read: true, title: '原文 ' + number, intro: '核读导语 ' + number, topic: '实践',
}))
const { listVersion } = await executeIntake('list', null, state, { read })
const batch = { key, listVersion, reviewed, reply: '收 25、23' }
const rawOne = { key, listVersion, reviewed: reviewed.slice(0, 1), reply: '25. ' + privateComment }
const proposed = await executeIntake('candidate', rawOne, state, { read })
const confirmation = (input, candidate) => ({
  ...input, reply: '确认', candidate: { reply: input.reply, candidateId: candidate.candidateId },
})
const one = confirmation(rawOne, proposed)

export { issue, form, article, rows, read, key, state, privateComment, reviewed, listVersion, batch, rawOne, proposed, confirmation, one }
