import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { load } from "cheerio";
import MarkdownIt from "markdown-it";
import { isNext, readEditions } from "./editions.mjs";
import { readSubmission } from "./issue-content.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const origin = "https://frontend-weekly.com";
const mediaOrigin = "https://static.frontend-weekly.com";
const period = /^(\d{4})\/phase-([1-9]\d*)$/;
const use = "用法：node scripts/check-issue.mjs YYYY/phase-N [--built [输出目录]] [--date YYYY-MM-DD] [--json]";
const argumentsList = process.argv.slice(2);

function requireThat(condition, message) {
  if (!condition) throw new Error(message);
}

function parseArguments([issue, ...options]) {
  requireThat(period.test(issue ?? ""), use);
  const parsed = { issue };
  const seen = new Set();
  for (let index = 0; index < options.length; index += 1) {
    const name = options[index];
    requireThat(!seen.has(name), `选项重复 ${name}`);
    seen.add(name);
    if (name === "--built") {
      const path = options[index + 1];
      parsed.output = resolve(root, path && !path.startsWith("--") ? options[++index] : "dist");
    } else if (name === "--date") {
      parsed.date = options[++index];
      requireThat(/^\d{4}-\d{2}-\d{2}$/.test(parsed.date ?? ""), use);
    } else {
      requireThat(name === "--json", use);
    }
  }
  return parsed;
}

function legacyCover(source) {
  const tokens = new MarkdownIt().parse(source, {});
  for (const token of tokens) {
    if (token.type === "heading_open" && token.tag === "h2" && token.level === 0) break;
    if (token.type !== "inline") continue;

    let link;
    for (const child of token.children) {
      if (child.type === "link_open") link = child.attrGet("href");
      if (child.type === "link_close") link = undefined;
      if (child.type === "image") return { src: child.attrGet("src"), href: link };
    }
  }
}

function hasHref($, href) {
  return $("a[href]").toArray().some(link => $(link).attr("href") === href);
}

function normalizeMarkup(html) {
  return html.replace(/>\s+</g, "><").trim();
}

function sectionMarkup($) {
  return normalizeMarkup($(".edition-section").toArray().map(node => $.html(node)).join(""));
}

function sameCoverSource(actual, expected, digest) {
  if (!actual) return false;
  const image = URL.parse(actual, origin);
  if (!image) return false;
  return image.href === expected.href || (digest && expected.origin === origin &&
    image.origin === mediaOrigin && image.pathname === `/media/${digest}${expected.pathname}` &&
    image.search === expected.search && image.hash === expected.hash);
}

function builtCoverMatches($, cover, expected, digest, legacy) {
  return $("main img[src]").toArray().some(image => {
    const node = $(image);
    const figure = node.closest("figure");
    const sourceLink = node.closest("a").attr("href");
    const captionSources = figure.find("figcaption a").toArray().map(link => $(link).attr("href"));
    const credit = figure.find(".cover-credit").text();
    return sameCoverSource(node.attr("src"), expected, digest) &&
      (legacy || (node.attr("alt") === cover.alt && credit.replace(/\s+/g, " ").trim() === cover.credit.replace(/\s+/g, " ").trim())) &&
      (!cover.href || sourceLink === cover.href || captionSources.includes(cover.href));
  });
}

async function verifyBuiltCover($, home, cover, output, latest, legacy, issueHref) {
  const expected = URL.parse(cover.src, `${origin}${issueHref}`);
  requireThat(expected, "稿件封面链接无效");
  let digest;
  if (expected.origin === origin && expected.pathname.startsWith("/img/")) {
    const path = decodeURIComponent(expected.pathname);
    requireThat(!path.includes("\\") && !path.split("/").includes(".."), "稿件封面路径无效");
    const original = await readFile(join(root, "public", path));
    const built = await readFile(join(output, path));
    requireThat(original.equals(built), "构建封面和原图字节不一致");
    digest = createHash("sha256").update(original).digest("hex");
  }
  const og = $('head meta[property="og:image"]');
  requireThat(og.length === 1 && /^https?:\/\//.test(og.attr("content") ?? "") &&
    sameCoverSource(og.attr("content"), expected, digest), "期刊分享图须唯一且指向原始封面");
  requireThat(builtCoverMatches($, cover, expected, digest, legacy), "期刊正文封面、说明、署名或来源与稿件不一致");
  if (latest) {
    requireThat(builtCoverMatches(home, cover, expected, digest, legacy), "首页当期封面、说明、署名或来源与稿件不一致");
  }
}

function verifyRss(xml, issueUrl, publicBody) {
  const rss = load(xml, { xml: true });
  const item = rss("rss > channel > item").filter((_, node) => rss(node).children("link").text() === issueUrl);
  requireThat(item.length === 1 && item.children("guid").text() === issueUrl, "订阅源缺少本期的唯一主网址和 GUID");
  const content = item.children().filter((_, node) => node.name === "content:encoded").text();
  const actual = load(content, null, false);
  for (const attr of ["href", "src"]) {
    publicBody(`[${attr}]`).each((_, node) => {
      const link = publicBody(node);
      link.attr(attr, new URL(link.attr(attr), issueUrl).href);
    });
  }
  requireThat(sectionMarkup(actual) === sectionMarkup(publicBody), "订阅源正文与静态页面的公开内容不一致");
}

async function verifyBuilt(issue, output, submission, { latest, legacy, source }) {
  const read = path => readFile(join(output, path), "utf8");
  const issueHref = `/${issue}.html`;
  const issueUrl = `${origin}${issueHref}`;
  const [$, home, archive, sitemap] = await Promise.all([
    read(`${issue}.html`).then(html => load(html)),
    read("index.html").then(html => load(html)),
    read("archive.html").then(html => load(html)),
    read("sitemap.xml").then(xml => load(xml, { xml: true })),
  ]);

  const canonical = $('head link[rel="canonical"]');
  requireThat(canonical.length === 1 && canonical.attr("href") === issueUrl, "期刊页缺少正确且唯一的 canonical");
  requireThat($("main h1").length === 1, "构建期刊缺少唯一正文主标题");
  requireThat(hasHref(archive, issueHref), "归档缺少本期入口");
  if (latest) requireThat(hasHref(home, issueHref), "首页缺少当期入口");
  requireThat(sitemap("urlset > url > loc").toArray().filter(node => sitemap(node).text() === issueUrl).length === 1,
    "站点地图缺少本期的唯一主网址");
  const cover = legacy ? legacyCover(source) : submission.cover;
  if (cover) await verifyBuiltCover($, home, cover, output, latest, legacy, issueHref);

  if (!legacy) {
    requireThat($("main h1").text().trim() === submission.title, "构建期刊主标题与稿件不一致");
    const expected = load(submission.html, null, false);
    requireThat(sectionMarkup($) === sectionMarkup(expected), "构建正文、推荐顺序或段落锚点与稿件不一致");
    verifyRss(await read("rss.xml"), issueUrl, expected);
    const loader = $("[data-pagefind-src]").attr("data-pagefind-src");
    requireThat(/^\/pagefind\/[0-9a-f]{16}\/pagefind\.js$/.test(loader ?? "") &&
      (await readFile(join(output, loader))).length > 0, "构建目录缺少带版本的 Pagefind 加载器");
  }
}

let result = { status: "error", reason: "", count: 0, characters: 0 };
try {
  const { issue, output, date } = parseArguments(argumentsList);
  const editions = readEditions(root);
  const latest = editions.at(-1).key;
  const edition = editions.find(item => item.key === issue);

  if (!edition) {
    requireThat(!output, "构建核验只能用于已登记的期刊");
    requireThat(isNext(latest, issue), `候选期号 ${issue} 未接续已登记期号 ${latest}`);
  }
  const source = await readFile(join(root, `${issue}.md`), "utf8");

  if (edition?.legacy === true) {
    if (output) await verifyBuilt(issue, output, null, { latest: issue === latest, legacy: true, source });
    result = {
      status: "ready",
      reason: output ? "历史期登记与构建入口核验通过" : "历史期已登记，原稿可读",
      count: 0,
      characters: 0,
    };
  } else {
    requireThat(!edition || edition.date, "已登记的新稿缺少拟发刊日期");
    requireThat(!date || !edition || date === edition.date, "指定日期与登记的拟发刊日期不一致");
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
    const submission = await readSubmission(source, { key: issue, root, date: date ?? edition?.date ?? today });
    const { status, reason, count, characters } = submission;
    result = { status, reason, count, characters };
    if (status === "ready" && output) {
      await verifyBuilt(issue, output, submission, { latest: issue === latest, legacy: false, source });
      result.reason = "正文、必应封面与构建入口核验通过";
    }
  }
} catch (error) {
  result.status = "error";
  result.reason = error.message;
}

if (argumentsList.includes("--json")) {
  console.log(JSON.stringify(result));
} else {
  const statusLabels = { ready: "核验通过", deferred: "顺延", error: "错误" };
  console.log(`${statusLabels[result.status]}｜${result.reason}（${result.count} 条带导读推荐，正文 ${result.characters} 字）`);
}
if (result.status === "error") process.exitCode = 1;
