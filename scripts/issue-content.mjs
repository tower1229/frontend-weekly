import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import {
  articleIdentity, isFooterHeading, issueMarkdown as markdown,
  requireThat, dateTime, readFrontmatter, verifyCover, verifyIllustrations, webUrl, wechatInvite,
} from "./issue-input.mjs";
import policy from "./weekly-policy.json" with { type: "json" };

const minimum = policy.minimumRecommendations;
requireThat(Number.isSafeInteger(minimum) && minimum > 0, "发刊篇数规则无效");
const escape = markdown.utils.escapeHtml;
const issuePattern = /^\d{4}\/phase-[1-9]\d*$/;

/** @typedef {{ src: string, alt: string, href: string, credit: string }} Cover */
/**
 * @typedef {object} Submission
 * @property {"ready" | "deferred" | "error"} status
 * @property {string} reason
 * @property {number} count
 * @property {number} characters
 * @property {string} html
 * @property {Cover} [cover]
 * @property {{ path: string, bytes: number, sha256: string }[]} [illustrations]
 * @property {string[]} topics
 * @property {string[]} headlines
 * @property {string} summary
 * @property {string} title
 * @property {string} [headline]
 * @property {boolean} [communityInvite]
 */

function splitBlocks(tokens) {
  const blocks = [];
  let start = 0;
  let depth = 0;
  for (let index = 0; index < tokens.length; index += 1) {
    depth += tokens[index].nesting;
    if (depth === 0) {
      blocks.push(tokens.slice(start, index + 1));
      start = index + 1;
    }
  }
  return blocks;
}

function inlineText(tokens = []) {
  return tokens.map(token => {
    if (token.type === "text" || token.type === "code_inline") return token.content;
    if (token.type === "softbreak" || token.type === "hardbreak") return "\n";
    return "";
  }).join("");
}

function childrenOf(block) {
  return block?.find(token => token.type === "inline")?.children ?? [];
}

function significant(tokens) {
  return tokens.filter(token => token.type !== "text" || token.content.trim());
}

function wholeLink(tokens) {
  const [first, ...rest] = tokens;
  if (first?.type !== "link_open" || rest.at(-1)?.type !== "link_close") return;
  const content = rest.slice(0, -1);
  if (content.some(token => token.type === "link_open" || token.type === "link_close")) return;
  return { href: first.attrGet("href"), content };
}

function standalonePicture(block) {
  if (block?.[0].type !== "paragraph_open") return;
  const tokens = significant(childrenOf(block));
  const link = wholeLink(tokens);
  const [picture, ...others] = link?.content ?? tokens;
  if (picture?.type === "image" && !others.length) return { picture, href: link?.href };
}

function coverAtStart(blocks) {
  const image = standalonePicture(blocks[0]);
  if (!image) return;
  const { picture, href } = image;
  blocks.shift();
  const credit = [];
  let hasCredit = false;
  while (["paragraph_open", "blockquote_open"].includes(blocks[0]?.[0].type)) {
    const text = inlineText(childrenOf(blocks[0])).trim();
    const attribution = /^(?:摄影(?:师)?|署名|图片署名|版权)\s*[:：]\s*\S|^©\s*\S/u.test(text);
    if (!attribution && !/^(?:图注|图片说明|图片来源|来源)\s*[:：]\s*\S/.test(text)) break;
    blocks.shift();
    credit.push(text);
    hasCredit ||= attribution;
  }

  return {
    src: picture.attrGet("src"),
    alt: inlineText(picture.children).trim(),
    href,
    credit: credit.join("\n"),
    hasCredit,
  };
}

function visibleWords(tokens) {
  const parts = [];
  let heading = false;
  for (const token of tokens) {
    if (token.type === "heading_open") heading = true;
    if (token.type === "heading_close") heading = false;
    if (heading) continue;
    if (token.type === "inline") parts.push(inlineText(token.children));
    if (token.type === "fence" || token.type === "code_block") parts.push(token.content);
  }
  return parts.join(" ").replace(/(?:https?:\/\/|mailto:)[^\s<>()，。；、！？]+/gi, "").trim();
}

function characterCount(text) {
  return [...text.replace(/[\p{White_Space}\p{Cf}]/gu, "")].length;
}

function quoteKind(block) {
  if (block[0].type !== "blockquote_open") return;
  const text = inlineText(childrenOf(block));
  if (/^\s*项目\s*[:：]/.test(text)) return "project";
  if (/^\s*备忘\s*[:：]/.test(text)) return "memo";
  return "quote";
}

function hash(value, length) {
  return createHash("sha256").update(value).digest("hex").slice(0, length);
}

function recommendation(item, line, key) {
  const [lead, ...other] = splitBlocks(item.slice(1, -1));
  const children = significant(childrenOf(lead));
  if (lead?.[0].type !== "paragraph_open") return;
  const link = wholeLink(children);
  if (!link) {
    if (children[0]?.type === "link_open" || /^\s*\[[^\]]*\]\s*[([:]/.test(children[0]?.content ?? "")) {
      throw new Error(`第 ${line} 行推荐标题必须是一条完整的 Markdown 链接`);
    }
    return;
  }
  const { content, href } = link;
  const title = inlineText(content).trim();
  const url = webUrl(href);
  requireThat(title && url, `第 ${line} 行推荐需填写标题和 HTTP(S) 原文链接`);

  const source = url.hostname.replace(/^www\./, "");
  const identity = articleIdentity(href);

  return {
    entry: { title, content, href, identity, source, id: `entry-${hash(`${key}\n${identity}`, 16)}`, line, comments: [] },
    other,
  };
}

function parseSections(blocks, key, offset) {
  let current = { name: "", items: [] };
  const sections = [current];
  const names = new Set();
  const links = new Set();
  let pending;
  const lineOf = token => (token.map?.[0] ?? 0) + offset + 1;

  function finishEntry() {
    requireThat(!pending, `第 ${pending?.line} 行「${pending?.title}」缺少有内容的导读（> …）`);
  }

  function addBlock(block) {
    const kind = quoteKind(block);
    if (pending) {
      if (block[0].type === "paragraph_open" && !standalonePicture(block)) {
        if (characterCount(inlineText(childrenOf(block)))) pending.comments.push(block);
        return;
      }
      if (kind === "quote") {
        const intro = block.slice(1, -1);
        requireThat(characterCount(visibleWords(intro)),
          `第 ${pending.line} 行「${pending.title}」的导读没有可读文字`);
        pending.intro = intro;
        pending.introLine = lineOf(block[0]) - 1;
        pending.introEndLine = block[0].map[1] + offset;
        pending = undefined;
        return;
      }
      finishEntry();
    }
    current.items.push({ block, kind });
  }

  for (const block of blocks) {
    if (block[0].type === "heading_open" && block[0].tag === "h2") {
      const name = inlineText(childrenOf(block)).trim();
      finishEntry();
      requireThat(name, `第 ${lineOf(block[0])} 行栏目标题为空`);
      requireThat(!names.has(name), `栏目重复「${name}」`);
      names.add(name);
      current = { name, heading: block, items: [] };
      sections.push(current);
    } else if (block[0].type === "bullet_list_open") {
      let ordinaryItems = [];
      const flushOrdinaryList = () => {
        if (!ordinaryItems.length) return;
        addBlock([block[0], ...ordinaryItems, block.at(-1)]);
        ordinaryItems = [];
      };
      for (const item of splitBlocks(block.slice(1, -1))) {
        const parsed = recommendation(item, lineOf(item[0]), key);
        if (!parsed) {
          ordinaryItems.push(...item);
          continue;
        }
        flushOrdinaryList();
        finishEntry();
        const { entry, other } = parsed;
        requireThat(!links.has(entry.identity), `同一推荐原文链接只能收录一次 ${entry.identity}`);
        links.add(entry.identity);
        current.items.push({ entry });
        pending = entry;
        for (const nested of other) addBlock(nested);
      }
      flushOrdinaryList();
    } else {
      addBlock(block);
    }
  }
  finishEntry();
  return { sections, count: links.size };
}

function renderTokens(tokens, env) {
  return markdown.renderer.render(tokens, markdown.options, env);
}

function renderEntry(entry, titleTag, numberHtml, env) {
  const title = markdown.renderer.renderInline(entry.content, markdown.options, env);
  const hasComment = entry.comments.length > 0;
  const tokens = hasComment ? entry.comments.flat() : entry.intro;
  // A paragraph removed from a tight list item is an ordinary body paragraph.
  for (const token of tokens) {
    if (token.level === tokens[0]?.level && token.tag === "p") token.hidden = false;
  }

  return {
    prose: visibleWords(tokens),
    html: [
      `<li><article class="edition-entry" id="${entry.id}">\n`,
      `<div class="entry-byline">${numberHtml}<span class="entry-source">${escape(entry.source)}</span></div>\n`,
      `<${titleTag}><a href="${escape(entry.href)}">${title}</a></${titleTag}>\n`,
      hasComment
        ? '<div class="entry-comment" role="group" aria-label="作者评论">\n'
        : '<div class="entry-intro">\n',
      renderTokens(tokens, env),
      "</div>\n</article></li>\n",
    ].join(""),
  };
}

function renderSections(sections, count, env) {
  const body = [];
  const titles = [];
  const rendered = [];
  let number = 0;

  for (const section of sections) {
    const entries = section.items.flatMap(item => item.entry ? [item.entry] : []);
    const ordered = [
      ...entries.filter(entry => entry.comments.length),
      ...entries.filter(entry => !entry.comments.length),
    ];
    let listOpen = false;
    let next = 0;
    const html = [];
    let notes = [];

    const flushNotes = () => {
      if (!notes.length) return;
      html.push('<div class="edition-note">\n', renderTokens(notes, env), "</div>\n");
      notes = [];
    };

    for (const item of section.items) {
      if (item.entry) {
        flushNotes();
        const entry = ordered[next++];
        if (!listOpen) {
          html.push(`<ol class="edition-list" role="list" start="${number + 1}">\n`);
          listOpen = true;
        }
        number += 1;
        titles.push(entry.title);
        const titleTag = section.name ? "h3" : "h2";
        const numberHtml = count > 1 ? `<span class="entry-number">${String(number).padStart(2, "0")}</span>\n` : "";
        const output = renderEntry(entry, titleTag, numberHtml, env);
        if (output.prose) body.push(output.prose);
        html.push(output.html);
      } else {
        if (listOpen) {
          html.push("</ol>\n");
          listOpen = false;
        }
        const prose = visibleWords(item.block);
        if (prose) body.push(prose);
        if (item.kind === "project" || item.kind === "memo") {
          flushNotes();
          const content = renderTokens(item.block.slice(1, -1), env)
            .replace(/^(<p>\s*)((?:项目|备忘)\s*[:：])/, "$1<strong>$2</strong>");
          html.push(`<aside class="edition-${item.kind}">\n`, content, "</aside>\n");
        } else {
          notes.push(...item.block);
        }
      }
    }
    if (listOpen) html.push("</ol>\n");
    flushNotes();

    const headingHtml = [];
    if (section.heading) {
      const heading = section.heading[0];
      heading.attrSet("id", `section-${hash(section.name, 12)}`);
      headingHtml.push('<header class="section-heading">\n', renderTokens(section.heading, env));
      if (entries.length) headingHtml.push(`<span class="section-count">${entries.length} 篇</span>\n`);
      headingHtml.push("</header>\n");
    }
    rendered.push(`<section class="edition-section">\n${headingHtml.join("")}${html.join("")}</section>\n`);
  }
  return { html: rendered.join(""), headlines: titles, text: body.join(" ") };
}

function parseIssue(source) {
  const { body, metadata, offset } = readFrontmatter(source);
  const env = {};
  const blocks = splitBlocks(markdown.parse(body, env));
  const titleBlock = blocks.shift();
  const title = inlineText(childrenOf(titleBlock)).trim();
  requireThat(titleBlock?.[0].type === "heading_open" && titleBlock[0].tag === "h1" && title,
    "稿件第一块须为非空一级标题");

  const footer = blocks.findIndex(block => block[0].type === "heading_open" && block[0].tag === "h2" &&
    isFooterHeading(inlineText(childrenOf(block)).trim()));
  let footerLine;
  let communityInvite = false;
  if (footer !== -1) {
    footerLine = blocks[footer][0].map[0] + offset;
    // Only the known invitation opts into the template. Never render free-form footer text.
    const image = standalonePicture(blocks[footer + 2]);
    communityInvite = blocks[footer][1]?.content.trim() === wechatInvite.heading &&
      blocks[footer + 1]?.[0].type === "paragraph_open" &&
      blocks[footer + 1][1]?.content.trim() === wechatInvite.note &&
      !image?.href && image?.picture.attrGet("src") === wechatInvite.original;
    blocks.length = footer;
  }
  return { title, metadata, env, blocks, offset, footerLine, communityInvite };
}

function detachCover(blocks) {
  requireThat(!blocks.some(block => block.some(token => token.type === "heading_open" && token.tag === "h1")),
    "稿件只能包含一个一级标题");
  return coverAtStart(blocks);
}

// Source locations are zero-based Markdown lines. Empty headings also have
// an insertion point, though they are omitted from publication.
export function issueEditLayout(source) {
  const { blocks, offset, footerLine } = parseIssue(source);
  detachCover(blocks);
  const { sections } = parseSections(blocks, "", offset);
  return {
    footerLine,
    sections: sections.map(({ name, heading, items }, index) => ({
      name,
      headingLines: heading?.[0].map.map(line => line + offset),
      endLine: sections[index + 1] ? sections[index + 1].heading[0].map[0] + offset : footerLine,
      entries: items.flatMap(({ entry }) => entry ? [{
        identity: entry.identity,
        href: entry.href,
        title: entry.title,
        intro: entry.intro.filter(token => token.type === "inline").map(token => inlineText(token.children)).join("\n"),
        introLine: entry.introLine,
        entryLines: [entry.line - 1, entry.introEndLine],
        commentLines: entry.comments.map(block => block[0].map.map(line => line + offset)),
        comments: entry.comments.map(block => block.find(token => token.type === "inline").content),
        commentResources: entry.comments.flatMap(block => childrenOf(block).flatMap(token => {
          if (token.type === "link_open") return [token.attrGet("href")];
          if (token.type === "image") return [token.attrGet("src")];
          return [];
        })),
      }] : []),
    })),
  };
}

/**
 * @param {string} source
 * @param {{ key: string, root: string, date: string, preview?: boolean }} options
 * @returns {Promise<Submission>}
 */
export async function readSubmission(source, options) {
  /** @type {Submission} */
  const result = { status: "error", reason: "", count: 0, characters: 0, html: "", topics: [], headlines: [], summary: "", title: "" };
  try {
    requireThat(typeof source === "string", "稿件须为 Markdown 文本");
    const { key, root, date } = options ?? {};
    requireThat(issuePattern.test(key), "无效期号，使用 YYYY/phase-N");
    requireThat(typeof root === "string" && isAbsolute(root), "稿件根目录须为绝对路径");
    const releaseTime = dateTime(date, "拟发刊日");
    const { title, metadata, env, blocks, offset, communityInvite } = parseIssue(source);
    if (communityInvite) result.communityInvite = true;
    result.title = title;
    const cover = detachCover(blocks);
    const { sections, count } = parseSections(blocks, key, offset);
    const nonempty = sections.filter(section => section.items.length);
    const { html, headlines, text } = renderSections(nonempty, count, env);
    result.count = count;
    result.characters = characterCount(text);
    result.illustrations = await verifyIllustrations(html, key, root);
    result.html = html;
    result.topics = [...new Set([...(metadata.tags ?? []), ...nonempty.map(section => section.name).filter(Boolean)])];
    result.headlines = headlines;
    result.summary = metadata.summary ?? [...text.replace(/\s+/g, " ").trim()].slice(0, 150).join("");
    if (metadata.headline) result.headline = metadata.headline;

    if (metadata.hold || count < minimum) {
      if (options.preview && cover) {
        // Deferred drafts can preview a valid cover without making it a publication requirement.
        try {
          result.cover = await verifyCover(cover, root, releaseTime);
        } catch {
          // An invalid illustration must stay out of previews even on a held draft.
          result.cover = undefined;
        }
      }
      result.status = "deferred";
      result.reason = metadata.hold ? "Frontmatter 标记 hold: true，本周暂缓" : `本期有 ${count} 篇有效推荐，不足 ${minimum} 篇，顺延`;
      return result;
    }

    result.cover = await verifyCover(cover, root, releaseTime);
    result.status = "ready";
    result.reason = "正文和当周必应封面核验通过";
  } catch (error) {
    result.reason = error.message;
  }
  return result;
}
