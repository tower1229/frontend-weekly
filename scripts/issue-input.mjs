// Parse editorial metadata and validate the local Bing cover without any network requests.
import { readFile, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import MarkdownIt from "markdown-it";
import sharp from "sharp";
import { parseDocument } from "yaml";

const coverPattern = /^\/img\/bing\/(\d{8})\.(jpe?g|png|webp)$/i;
const bingHosts = new Set(["bing.com", "www.bing.com", "cn.bing.com"]);
const footerNames = new Set(["加群交流", "前端周刊", "开发者周刊"]);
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
