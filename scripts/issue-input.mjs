// Parse editorial metadata and validate local images without network requests.
import { createHash } from "node:crypto";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { load } from "cheerio";
import MarkdownIt from "markdown-it";
import sharp from "sharp";
import { parseDocument } from "yaml";
import legacyMedia from "../content/legacy-media.json" with { type: "json" };

const coverPattern = /^\/img\/bing\/(\d{8})\.(jpe?g|png|webp)$/i;
const bingHosts = new Set(["bing.com", "www.bing.com", "cn.bing.com"]);
export const wechatInvite = {
  heading: "加群交流",
  note: "添加好友，备注“加群”",
  original: "/img/a/refined-x.jpg",
};
const footerNames = new Set([wechatInvite.heading, "前端周刊", "开发者周刊"]);
const dayMs = 86_400_000;
export const issueMarkdown = new MarkdownIt({ html: false });

export function isFooterHeading(name) {
  return footerNames.has(name);
}

export function requireThat(condition, message) {
  if (!condition) throw new Error(message);
}

export function dateTime(date, description) {
  const time = Date.parse(date);
  requireThat(/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(time) &&
    new Date(time).toISOString().slice(0, 10) === date, `${description}无效，使用 YYYY-MM-DD`);
  return time;
}

export function readFrontmatter(source) {
  const lines = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  if (lines[0].trimEnd() !== "---") return { body: lines.join("\n"), metadata: {}, offset: 0 };

  const end = lines.findIndex((line, index) => index > 0 && line.trimEnd() === "---");
  requireThat(end !== -1, "Frontmatter 缺少结束的 ---");
  const document = parseDocument(lines.slice(1, end).join("\n"), {
    prettyErrors: false,
    strict: true,
    stringKeys: true,
  });
  const problem = document.errors[0] ?? document.warnings[0];
  requireThat(!problem, `Frontmatter 格式错误${problem ? `（${problem.message}）` : ""}`);
  const data = document.toJS({ maxAliasCount: 0 });
  const metadata = data === null && document.contents === null ? {} : data;
  requireThat(metadata && typeof metadata === "object" && !Array.isArray(metadata), "Frontmatter 必须是键值映射");

  for (const field of Object.keys(metadata)) {
    const value = metadata[field];
    if (field === "hold") {
      requireThat(typeof value === "boolean", "Frontmatter 的 hold 必须为布尔值 true 或 false");
    } else if (field === "headline" || field === "summary") {
      requireThat(typeof value === "string" && value.trim(), `Frontmatter 的 ${field} 必须是非空文本`);
      metadata[field] = value.trim();
    } else if (field === "tags") {
      requireThat(Array.isArray(value) && value.every(tag => typeof tag === "string" && tag.trim()),
        "Frontmatter 的 tags 必须为非空文本组成的数组");
      metadata.tags = [...new Set(value.map(tag => tag.trim()))];
    } else {
      throw new Error(`Frontmatter 有未识别的字段 ${field}`);
    }
  }
  return { body: lines.slice(end + 1).join("\n"), metadata, offset: end + 1 };
}

export function webUrl(href) {
  if (typeof href !== "string" || !/^https?:\/\//i.test(href)) return;
  const url = URL.parse(href);
  if (url && !url.username && !url.password) return url;
}

export function articleIdentity(href) {
  const url = typeof href === "string" && webUrl(issueMarkdown.normalizeLink(href));
  requireThat(url, "原文必须是无凭据的 HTTP(S) 链接");
  url.hash = "";
  url.pathname = url.pathname.replace(/\/$/, "") || "/";
  for (const name of [...url.searchParams.keys()]) {
    if (/^utm_/i.test(name)) url.searchParams.delete(name);
  }
  url.searchParams.sort();
  return url.href;
}

function checkBingPage(href, imageDate, imageTime) {
  const url = webUrl(href);
  requireThat(url && url.protocol === "https:" && !url.port && bingHosts.has(url.hostname),
    "封面来源须链接到 HTTPS 必应壁纸页面");

  const path = url.pathname.replace(/\/$/, "");
  const hasQuery = (...names) => names.some(name => url.searchParams.get(name)?.trim());
  const searchPage = ["/search", "/images/search"].includes(path) && hasQuery("q");
  const spotlight = path === "/spotlight" && hasQuery("spotlightid", "story", "id");
  const wallpaper = path === "/wallpaper" && hasQuery("id", "date", "image");
  requireThat(searchPage || spotlight || wallpaper, "封面链接须指向对应的必应壁纸详情或搜索页");

  const filters = url.searchParams.get("filters") ?? "";
  const explicitDate = url.searchParams.get("date");
  if (explicitDate) {
    requireThat(/^\d{8}$|^\d{4}-\d{2}-\d{2}$/.test(explicitDate) &&
      explicitDate.replaceAll("-", "") === imageDate, "封面来源日期与壁纸文件名不一致");
  }
  if (/HpDate:/i.test(filters)) {
    const match = filters.match(/HpDate:\s*"?(\d{8})(?:_(\d{4}))?(?:"|\s|$)/i);
    requireThat(match, "封面来源的 HpDate 格式错误");
    const previous = new Date(imageTime - dayMs).toISOString().slice(0, 10).replaceAll("-", "");
    // Bing 中国的 16:00 UTC 壁纸标记对应北京时间次日。
    requireThat(match[1] === imageDate || (match[1] === previous && match[2] === "1600"),
      "封面来源 HpDate 与壁纸文件名不一致");
  }
}

export async function verifyCover(cover, root, releaseTime) {
  requireThat(cover, "期刊主标题下缺少当周必应封面");
  const { src, alt, href, credit, hasCredit } = cover;
  const match = src?.match(coverPattern);
  requireThat(match, "封面须使用本地 /img/bing/YYYYMMDD.jpg、.jpeg、.png 或 .webp");
  const [, date, extension] = match;
  const isoDate = date.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
  const imageTime = dateTime(isoDate, "封面壁纸日期");
  requireThat(imageTime <= releaseTime && imageTime >= releaseTime - 6 * dayMs,
    "封面壁纸日期不在拟发刊日及往前 6 天内");
  checkBingPage(href, date, imageTime);
  requireThat(alt, "必应封面缺少图片说明");
  requireThat(hasCredit, "必应封面缺少摄影署名（摄影：…、署名：… 或 © …）");

  const file = join(await realpath(root), "public", src);
  let input;
  try {
    requireThat(await realpath(file) === file && (await stat(file)).isFile(), "封面必须是仓库内的普通文件");
    input = await readFile(file);
  } catch (error) {
    if (error.code === "ENOENT") throw new Error(`本地必应封面文件缺失 ${src}`);
    throw error;
  }
  let format;
  try {
    const picture = sharp(input, { failOn: "warning" });
    ({ format } = await picture.metadata());
    await picture.stats();
  } catch {
    throw new Error(`本地必应封面无法解码 ${src}`);
  }
  requireThat(format === extension.toLowerCase().replace(/^jpg$/, "jpeg"),
    `本地必应封面扩展名与实际图片格式不一致 ${src}`);
  return { src, alt, href, credit };
}

const siteHosts = new Set(["frontend-weekly.com", "www.frontend-weekly.com", "static.frontend-weekly.com"]);
const illustrationPrefix = "/img/issues/";
const illustrationName = /^[A-Za-z0-9_-]+\.(?:jpe?g|png|webp)$/;
const priorDigests = new Set(Object.values(legacyMedia));
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const jpegSignature = Buffer.from([0xff, 0xd8, 0xff]);

function scopedIllustration(value, issue, isImage) {
  const url = URL.parse(value, `https://frontend-weekly.com/${issue}.html`);
  requireThat(url, "正文媒体地址无效 " + value);
  if (!siteHosts.has(url.hostname.replace(/\.$/, ""))) {
    requireThat(!isImage || url.protocol === "https:" || url.protocol === "http:", "正文图片不允许内嵌数据或特殊协议");
    return;
  }

  // URL resolves dot segments and backslashes. Check the original spelling as
  // well so an alias cannot bypass the literal-path comparison.
  const path = decodeURIComponent(url.pathname);
  const spelling = decodeURIComponent(value.split(/[?#]/, 1)[0]).replaceAll("\\", "/");
  const scope = /(?:^|\/)img(?:\/|%2f)issues(?:\/|%2f)/i;
  if (scope.test(path) || scope.test(spelling)) {
    const prefix = illustrationPrefix + issue + "/";
    requireThat(value === path && path.startsWith(prefix) && illustrationName.test(path.slice(prefix.length)),
      "本期插图须使用独占目录下的原始路径 " + value);
    return path;
  }

  const media = path.startsWith("/img/") || /^\/(?:assets\/img|media)\//.test(path);
  if (isImage || media) {
    requireThat(path.startsWith("/img/") && Object.hasOwn(legacyMedia, path),
      "正文媒体不在历史清单或本期插图目录中 " + value);
  }
}

/** Return the current issue's inert, canonical image references from public HTML. */
export function illustrationReferences(html, issue) {
  const $ = load(html, null, false);
  const images = new Set();
  const names = new Set();
  const links = new Set();
  $("img[src],a[href]").each((_, element) => {
    const isImage = element.name === "img";
    const link = scopedIllustration($(element).attr(isImage ? "src" : "href"), issue, isImage);
    if (!link) return;
    if (isImage) {
      const name = link.toLowerCase();
      requireThat(!names.has(name), "本期插图重复引用 " + link);
      names.add(name);
      images.add(link);
    } else {
      links.add(link);
    }
  });
  for (const link of links) requireThat(images.has(link), "本期插图只有链接，没有正文图片引用 " + link);
  return [...images].sort();
}

export async function verifyIllustrations(html, issue, root) {
  const paths = illustrationReferences(html, issue);
  const prefix = illustrationPrefix + issue + "/";
  const folder = join(await realpath(root), "public/img/issues", issue);
  const names = new Set(paths.map(path => path.slice(prefix.length)));

  let entries;
  try {
    const resolved = await realpath(folder);
    requireThat(resolved === folder, "本期插图目录必须是仓库内的普通目录");
    entries = await readdir(folder, { withFileTypes: true });
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    entries = [];
  }

  for (const entry of entries) {
    requireThat(entry.isFile() && names.has(entry.name), "本期插图存在未引用或非普通文件 " + prefix + entry.name);
  }
  const existing = new Set(entries.map(entry => entry.name));
  const digests = new Set();
  const illustrations = [];
  for (const path of paths) {
    const name = path.slice(prefix.length);
    requireThat(existing.has(name), "本期插图文件缺失 " + path);
    const data = await readFile(join(folder, name));
    const extension = name.split(".").at(-1).replace(/^jpg$/, "jpeg");
    const matchesHeader = extension === "png" ? data.subarray(0, 8).equals(pngSignature)
      : extension === "jpeg" ? data.subarray(0, 3).equals(jpegSignature)
      : data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP";
    requireThat(matchesHeader, "本期插图扩展名与实际图片格式不一致 " + path);
    let format;
    try {
      const picture = sharp(data, { failOn: "warning", animated: true });
      ({ format } = await picture.metadata());
      if (format === extension) await picture.stats();
    } catch {
      throw new Error("本期插图无法解码 " + path);
    }
    requireThat(format === extension, "本期插图扩展名与实际图片格式不一致 " + path);
    const sha256 = createHash("sha256").update(data).digest("hex");
    requireThat(!digests.has(sha256) && !priorDigests.has(sha256), "本期插图内容重复 " + path);
    digests.add(sha256);
    illustrations.push({ path, bytes: data.length, sha256 });
  }
  return illustrations;
}
