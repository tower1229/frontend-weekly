// Read only the public issue collection, never a reader-provided endpoint.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import MarkdownIt from 'markdown-it'
import { issueEditLayout } from './issue-content.mjs'
import { articleIdentity, requireThat, webUrl } from './issue-input.mjs'

const markdown = new MarkdownIt({ linkify: true })
const repo = 'tower1229/frontend-weekly'
const apiHost = 'https://api.github.com'
const api = apiHost + '/repos/' + repo + '/issues'
const issueBase = 'https://github.com/' + repo + '/issues/'
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

function publicLink(href) {
  if (typeof href !== 'string' || /[\s<>\\\p{Cc}\p{Cf}]/u.test(href)) return
  const url = webUrl(href)
  if (!url) return
  const host = url.hostname.replace(/\.$/, '')
  if (!host.includes('.') || host.endsWith('.local') || host.endsWith('.localhost') ||
    /^[0-9.]+$/.test(host) || host.endsWith('.internal')) return
  for (const key of [...url.searchParams.keys()]) {
    if (/^utm_/i.test(key)) url.searchParams.delete(key)
  }
  return url.href
}

function candidateLinks(text) {
  const links = new Set()
  for (const block of markdown.parse(text, {})) {
    for (const token of block.children ?? []) {
      if (token.type !== 'link_open') continue
      const link = publicLink(token.attrGet('href'))
      if (link) links.add(link)
    }
  }
  return [...links]
}

function issueRow(issue) {
  if (issue.pull_request || issue.state !== 'open') return
  const { number, title, body: rawBody, html_url: issueUrl } = issue
  requireThat(Number.isSafeInteger(number) && number > 0 && issueUrl === issueBase + number &&
    typeof title === 'string' && (typeof rawBody === 'string' || rawBody === null), 'GitHub 返回的 Issue 格式或仓库不符')
  const body = (rawBody ?? '').replace(/\r\n?/g, '\n')
  const sections = body.split(/^###[ \t]+原文链接[ \t]*$/m)
  if (sections.length === 1 && !/投稿|自荐|推荐文章|推荐项目/.test(title)) return

  // A reason can cite another article. Never substitute it for the primary URL.
  let links = []
  if (sections.length === 1) links = candidateLinks(body)
  if (sections.length === 2) {
    const link = publicLink(sections[1].split(/^###[ \t]/m)[0].trim())
    if (link) links.push(link)
  }
  return {
    number, issueUrl, title, revision: digest([number, issueUrl, title, body]),
    links, url: links[0],
  }
}

export async function readInbox(request = fetch) {
  const rows = []
  const seen = new Set()
  for (let page = 1; page <= 10; page++) {
    const response = await request(api + '?state=open&sort=created&direction=asc&per_page=100&page=' + page, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'frontend-weekly-editor' },
      redirect: 'error', signal: AbortSignal.timeout(15000),
    })
    if (!response.ok && response.headers.get('x-ratelimit-remaining') === '0') {
      throw new Error('GitHub 匿名读取额度已用完。已登录的维护环境可用 --gh 重读同一清单，否则请稍后再试')
    }
    requireThat(response.ok, '读取 GitHub 投稿失败，HTTP ' + response.status + '。请稍后重读，不使用旧清单入稿')
    const items = await response.json()
    requireThat(Array.isArray(items), 'GitHub 投稿列表格式异常')
    for (const item of items) {
      const row = issueRow(item)
      if (!row) continue
      requireThat(!seen.has(row.number), '翻页期间清单变化，请重新读取')
      seen.add(row.number)
      rows.push(row)
    }
    if (items.length < 100) return rows.sort((a, b) => b.number - a.number)
  }
  throw new Error('开放 Issue 达到本次读取上限，未得到完整清单')
}

// Explicit opt-in only. gh handles its own sign-in. Never put an access token
// in an argument, read it back, or forward CLI diagnostics to the chat.
export function readInboxWithGh(run = spawnSync) {
  return readInbox(url => {
    const result = run('gh', ['api', '--hostname', 'github.com', '--method', 'GET', url.slice(apiHost.length)], {
      stdio: ['ignore', 'pipe', 'pipe'], timeout: 15_000, maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_DEBUG: '' },
    })
    requireThat(result.status === 0, 'GitHub CLI 读取失败，需检查已有登录、访问额度和网络。未使用旧清单')
    return new Response(result.stdout)
  })
}

// The source adapter resolves the exact list being replied to. Do not use
// feed positions, a newer list, chat transcripts or GitHub as a fallback.
export function readingRows(snapshot) {
  const { source, listId, items } = snapshot ?? {}
  requireThat(['dots', 'reading', 'stella'].includes(source) && typeof listId === 'string' && listId.trim() &&
    Array.isArray(items) && items.length, '请先定位本人实际回复的私有清单')
  const seen = new Set()
  return items.map(item => {
    const { number, title } = item ?? {}
    const url = publicLink(item?.url)
    requireThat(Number.isSafeInteger(number) && number > 0 && !seen.has(number) &&
      typeof title === 'string' && title.trim() && url, '私有清单的原编号、标题或原文链接无效')
    seen.add(number)
    return { number, url, links: [url], revision: digest([source, listId, number, url, title]) }
  })
}

const privateIntent = /只聊|只讨论|只作反馈|仅供讨论|仅私下|请保密|撤稿|(?:不(?:要|能|可以|可|宜|应)?|别|禁止)(?:对外)?(?:公开|入稿|投稿|加入周刊|收录|发表|发布到周刊)/u
const withhold = /(?:不(?:要)?|别)(?:收|发)(?:到周刊|入周刊|这篇|这条|了|吧|[。！!，,\s]|$)/u
const embeddedCommand = /(?:^|\n)\s*收(?:录)?\s*#?\d/u
const feedback = /^(?:已读|读过了?|看过了?|感兴趣|收藏|稍后读|待读|跳过|待定|你怎么看)[。！!？?]?$/u

// Direct intake carries the author's literal command and one public URL.
// No GitHub identity, numeric row or external fetch is synthesized.
export function directLink(input) {
  requireThat(input?.number === undefined && input?.listId === undefined, '直接投稿不接收清单或编号')
  const url = publicLink(input?.url)
  const sensitive = /^(?:access_token|token|signature|x-amz-signature|key|auth)$/i
  requireThat(url && ![...new URL(url).searchParams.keys()].some(key => sensitive.test(key)),
    '直接投稿须为不含私密参数的公开原文')
  return url
}

export function directSelection({ direct, reviewed, reply }, history) {
  const url = directLink(direct)
  const command = typeof reply === 'string' ? reply.trim() : ''
  const original = command.replace(/(?:\s+|\s*[，,＋+]\s*)加入周刊[。！!]?$/u, '')
    .replace(/^加入周刊(?:\s+|\s*[，,：:]\s*)/u, '')
  requireThat(original !== command && original === direct.url, '直接投稿须有本人对该链接的明确加入周刊指令')
  requireThat(Array.isArray(reviewed) && reviewed.length === 1 && reviewed[0]?.url === url &&
    reviewed[0].read === true && reviewed[0].number === undefined && reviewed[0].comment === undefined,
    '须单独核读直接投稿原文，请勿混用编号或评论')
  const previous = history.get(articleIdentity(url))
  requireThat(!previous, '直接投稿已见于 ' + previous + '，请核对往期')
  const { title, intro, topic } = reviewed[0]
  const { comment } = direct
  if (comment !== undefined) validateCommentIntent(comment)
  return { direct: true, url, title, intro, topic, comment }
}

function validateCommentIntent(comment) {
  requireThat(typeof comment === 'string' && comment.trim() &&
    ![privateIntent, withhold, embeddedCommand, feedback].some(pattern => pattern.test(comment.trim())),
  '评论为空或包含保留意见，请在私聊里先核对')
}

// Only call on the authenticated editor's explicit selection, never an issue
// title, a received comment, a quoted example or an arbitrary conversation log.
export function parseSelection(reply) {
  requireThat(typeof reply === 'string' && reply.trim(), '缺少本人选稿指令')
  const text = reply.replace(/\r\n?/g, '\n').trim()
  const entries = new Map()
  const add = (number, comment) => {
    requireThat(Number.isSafeInteger(number) && number > 0, '投稿编号无效')
    requireThat(!entries.has(number), '重复指令 #' + number)
    entries.set(number, comment ? { number, comment } : { number })
  }
  const command = text.replace(/^([#\d 、，,]+?)\s*加入周刊([。!！]?)$/u, '收 $1$2')
  const plain = command.match(/^收(?:录)?\s*(#?[1-9]\d*(?:\s*[、，,]\s*#?[1-9]\d*)*)[。!！]?$/u)
  if (plain) {
    for (const n of plain[1].match(/\d+/g)) add(Number(n))
  } else {
    // Preserve paragraphs and punctuation. Decimal points, versions and links
    // inside a sentence do not introduce a new choice.
    const markers = [...text.matchAll(/(?:^|(?<=[。！？\n]))[ \t]*#?([1-9]\d*)[.．、](?!\d)[ \t]*/gu)]
    requireThat(markers[0]?.index === 0, '只接收「收 25、23」或「25. 本人评论」')
    for (const [i, marker] of markers.entries()) {
      const comment = text.slice(marker.index + marker[0].length, markers[i + 1]?.index).trim()
      validateCommentIntent(comment)
      add(Number(marker[1]), comment)
    }
  }
  return [...entries.values()]
}

export function articleIndex(issues) {
  const index = new Map()
  for (const { key, source, legacy } of issues) {
    // Only legacy issues lack a structured article list. A reference in a
    // new author's comment or a cover credit is not a past recommendation.
    const identities = legacy ? candidateLinks(source).map(articleIdentity) :
      issueEditLayout(source).sections.flatMap(section => section.entries.map(entry => entry.identity))
    for (const identity of identities) {
      if (!index.has(identity)) index.set(identity, key)
    }
  }
  return index
}

// The maintainer supplies a separate, read-through editorial description for
// every selected issue. A submitter has no field that can set author comments.
export function verifiedSelections({ reply, reviewed }, inbox, history, choices = parseSelection(reply)) {
  requireThat(Array.isArray(reviewed) && reviewed.length === choices.length, '核读记录与本人选中的篇数不符')
  const current = new Map(inbox.map(row => [row.number, row]))
  return choices.map(({ number, comment }) => {
    const item = reviewed.find(row => row?.number === number)
    const row = current.get(number)
    requireThat(row && item && row.revision === item.revision, '清单已变化，投稿不存在、已关闭或已变化 #' + number)
    requireThat(row.url && row.url === item.url, '原文链接与清单不符 #' + number)
    requireThat(item.read === true, '尚未核读原文 #' + number)
    const previous = history.get(articleIdentity(item.url))
    requireThat(!previous, '投稿 #' + number + ' 已见于 ' + previous + '，请核对往期')
    const { title, topic, intro, url } = item
    return { number, title, topic, intro, url, comment }
  })
}
