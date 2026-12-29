import MarkdownIt from "markdown-it";
import { issueEditLayout } from "./issue-content.mjs";
import { articleIdentity, isFooterHeading, requireThat, webUrl } from "./issue-input.mjs";

// This parser is only for inspection. Inspect prohibited HTML and link targets
// as tokens before any selection can be inserted into the draft.
const inspector = new MarkdownIt({ html: true });
inspector.validateLink = () => true;
const invisible = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const plainMarkup = new Set(["image", "html_inline", "link_open"]);
const allowedParagraph = new Set(["paragraph_open", "inline", "paragraph_close"]);

function plainText(text, field) {
  requireThat(typeof text === "string" && text.trim() && text.trim() === text && !invisible.test(text),
    field + "须为单行非空纯文本，且无控制字符或首尾空白");
  const [inline] = inspector.parseInline(text, {});
  requireThat(!inline.children.some(token => plainMarkup.has(token.type)), field + "不得包含 Markdown 链接、图片或 HTML");
  return text;
}

function readComment(text) {
  if (text === undefined) return { text: "", paragraphs: [], resources: [] };
  requireThat(typeof text === "string", "作者评论须为文本");
  const normalized = text.replaceAll("\r\n", "\n");
  requireThat(!invisible.test(normalized.replaceAll("\n", "")), "作者评论含控制字符");
  if (!normalized.trim()) return { text: "", paragraphs: [], resources: [] };

  const env = {};
  const tokens = inspector.parse(normalized, env);
  requireThat(!env.references && tokens.length && tokens.every(token => allowedParagraph.has(token.type)),
    "作者评论只能由普通段落组成，不得包含标题、引用、列表、代码块或链接定义");
  const paragraphs = [];
  const resources = [];
  for (const inline of tokens.filter(token => token.type === "inline")) {
    paragraphs.push(inline.content);
    for (const token of inline.children) {
      requireThat(token.type !== "image" && token.type !== "html_inline", "作者评论不得包含图片或 HTML");
      if (token.type !== "link_open") continue;
      const href = token.attrGet("href");
      requireThat(webUrl(href), "作者评论的行内链接须使用无凭据的 HTTP(S) 地址");
      resources.push(href);
    }
  }
  return { text: normalized, paragraphs, resources };
}

function validateSelection(selection) {
  requireThat(selection && Number.isSafeInteger(selection.number) && selection.number > 0, "选文序号须为正整数");
  const { number, url } = selection;
  try {
    requireThat(typeof url === "string" && !/[\s<>\\]/u.test(url) && !invisible.test(url) && webUrl(url),
      "原文须为无凭据的 HTTP(S) 链接");
    const title = plainText(selection.title, "标题");
    const intro = plainText(selection.intro, "导读");
    const topic = selection.topic === "" ? "" : plainText(selection.topic, "主题");
    requireThat(!isFooterHeading(topic), "主题与通用页尾标题冲突");
    requireThat(!/^(?:项目|备忘)\s*[:：]/.test(intro), "导读不能使用项目或备忘前缀");
    return { number, url, title, intro, topic, identity: articleIdentity(url), comment: readComment(selection.comment) };
  } catch (error) {
    throw new Error("选文 " + number + " · " + error.message, { cause: error });
  }
}

function escapeInline(text) {
  return text.replace(/[\\*_[\]\x60~<>&#]/g, "\\$&");
}

function newEntry({ url, title, intro, comment }) {
  // Markdown decodes entities in link destinations. Preserve literal query
  // bytes that happen to resemble an entity.
  const href = url.replace(/&(?=(?:#[0-9]+|#x[\da-f]+|[a-z][a-z\d]*);)/gi, "\\&");
  const destination = /[()]/.test(href) ? "<" + href + ">" : href;
  const introText = escapeInline(intro).replace(/^([-+])(?=[ -]|$)/, "\\$1")
    .replace(/^(\d{1,9})([.)])(?= |$)/, "$1\\$2");
  return ["- [" + escapeInline(title) + "](" + destination + ")", comment.text, "> " + introText]
    .filter(Boolean).join("\n\n");
}

function sourceOffsets(source) {
  const starts = [0];
  for (const match of source.matchAll(/\r\n|\r|\n/g)) starts.push(match.index + match[0].length);
  return starts;
}

function applyInsertions(source, insertions, newline) {
  const parts = [];
  let cursor = 0;
  for (const [at, blocks] of [...insertions].sort(([left], [right]) => left - right)) {
    const before = source.slice(0, at);
    parts.push(source.slice(cursor, at));
    if (!/(?:\r\n|\n|\r(?!\n))[ \t]*(?:\r\n|\n|\r(?!\n))$/.test(before)) {
      if (!/[\r\n]$/.test(before)) parts.push(newline);
      parts.push(newline);
    }
    parts.push(blocks.join(newline + newline), at === source.length ? newline : newline + newline);
    cursor = at;
  }
  return parts.join("") + source.slice(cursor);
}

function entriesByIdentity(sections) {
  return new Map(sections.flatMap(({ name, entries }) => entries.map(entry => [entry.identity, { ...entry, topic: name }])));
}

function sameList(first, second) {
  return first.length === second.length && first.every((item, index) => item === second[index]);
}

function verifyInsertions(source, expectedEntries) {
  const actual = entriesByIdentity(issueEditLayout(source).sections);
  requireThat(actual.size === expectedEntries.size, "落稿后的推荐总数不符合预期");
  for (const { identity, topic, intro, title, comments, commentResources } of expectedEntries.values()) {
    const entry = actual.get(identity);
    requireThat(entry && entry.topic === topic && entry.intro === intro && entry.title === title,
      "落稿后的条目归属或标题导读发生变化，请检查 Markdown 边界");
    requireThat(sameList(entry.comments, comments) && sameList(entry.commentResources, commentResources),
      "落稿后的评论结构或行内链接发生变化，请明确处理 Markdown 引用");
  }
}

export function mergeSelections(source, selections) {
  requireThat(typeof source === "string" && Array.isArray(selections), "落稿需要 Markdown 文本和选文数组");
  if (!selections.length) return { source, changes: [] };

  const selected = Array.from(selections, validateSelection);
  requireThat(new Set(selected.map(entry => entry.number)).size === selected.length, "同一批次的选文序号重复");
  requireThat(new Set(selected.map(entry => entry.identity)).size === selected.length, "同一批次的原文链接重复");

  const layout = issueEditLayout(source);
  const expectedEntries = entriesByIdentity(layout.sections);
  const starts = sourceOffsets(source);
  const newline = source.match(/\r\n|\r|\n/)?.[0] ?? "\n";
  const insertions = new Map();
  const newByTopic = new Map();

  function insert(line, block) {
    const at = starts[line] ?? source.length;
    if (!insertions.has(at)) insertions.set(at, []);
    insertions.get(at).push(block.replaceAll("\n", newline));
  }

  const changes = [];
  for (const { number, identity, title, intro, topic, comment, url } of selected) {
    const entry = expectedEntries.get(identity);
    let action = "unchanged";
    if (!entry) {
      if (!newByTopic.has(topic)) newByTopic.set(topic, []);
      newByTopic.get(topic).push(newEntry({ url, title, intro, comment }));
      expectedEntries.set(identity, { identity, topic, intro, title, comments: comment.paragraphs, commentResources: comment.resources });
      action = "added";
    } else if (comment.paragraphs.length && !entry.comments.length) {
      const lineStart = starts[entry.introLine];
      const indentation = source.slice(lineStart).match(/^[ \t]*/)[0];
      insert(entry.introLine, comment.text.split("\n").map(line => line ? indentation + line : "").join("\n"));
      entry.comments = comment.paragraphs;
      entry.commentResources = comment.resources;
      action = "commented";
    } else if (comment.paragraphs.length) {
      requireThat(sameList(entry.comments, comment.paragraphs) && sameList(entry.commentResources, comment.resources),
        "选文 " + number + " 已有不同作者评论，请明确补改");
    }
    changes.push({ number, action });
  }

  // Existing topics may share the last insertion point with new topics.
  // Keep their new recommendations ahead of the first new heading.
  for (const { name, endLine } of layout.sections) {
    if (!newByTopic.has(name)) continue;
    insert(endLine, newByTopic.get(name).join("\n\n"));
    newByTopic.delete(name);
  }
  for (const [topic, entries] of newByTopic) {
    insert(layout.footerLine, ["## " + escapeInline(topic), ...entries].join("\n\n"));
  }

  if (!insertions.size) return { source, changes };
  const merged = applyInsertions(source, insertions, newline);
  verifyInsertions(merged, expectedEntries);
  return { source: merged, changes };
}
