import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const [issue, mode, output, ...extra] = process.argv.slice(2);
const dist = resolve(root, output || '.vitepress/dist');
function requireThat(value, message) {
  if (!value) throw new Error(message);
}
try {
  requireThat(/^\d{4}\/phase-[1-9]\d*$/.test(issue ?? "") &&
    !extra.length && (mode === undefined || mode === "--built"), "用法：node scripts/check-issue.mjs YYYY/phase-N [--built]");
  const read = (path) => readFileSync(resolve(root, path), "utf8");
  const source = read(issue + ".md").replaceAll("\r\n", "\n");
  const sections = source.split(/^##[ \t]+(.+?)[ \t]*$/m);
  const defaults = ["技术实践", "行业周边"];
  const footer = new Set(["加群交流", "前端周刊"]);
  const categories = new Map();
  const urls = new Set();
  for (let pos = 1; pos < sections.length; pos += 2) {
    const name = sections[pos];
    if (footer.has(name)) break;
    requireThat(!categories.has(name), "栏目重复：" + name);
    const category = new Set();
    categories.set(name, category);
    for (const m of sections[pos + 1].matchAll(/^- \[[^\n]+?\]\((https?:\/\/[^\s]+)\)[ \t]*\n(?:[ \t]*\n)*>[ \t]*(\S[^\n]*)/gm)) {
      const url = new URL(m[1]);
      url.hash = "";
      for (const key of [...url.searchParams.keys()]) {
        if (/^utm_/i.test(key)) url.searchParams.delete(key);
      }
      if (url.pathname !== "/") url.pathname = url.pathname.replace(/\/$/, "");
      requireThat(!urls.has(url.href), "同一文章只可归入一次：" + url.href);
      category.add(url.href);
      urls.add(url.href);
    }
  }
  const categoryOrder = [...categories.keys()];
  requireThat(defaults.every((name, index) => categoryOrder[index] === name),
    "正文前两栏须依次为「技术实践」「行业周边」");
  for (const [name, entries] of categories) {
    if (!defaults.includes(name)) requireThat(entries.size >= 3, "专题至少需要 3 篇有导读的不同文章：" + name);
  }
  console.log(`${issue}：${urls.size} 篇不同文章有导读（门槛 7）`);
  requireThat(urls.size >= 7, "未达门槛，不得发布");
  if (mode === "--built") {
    const cover = sections[0].match(/!\[[^\]\n]*\]\((\/img\/bing\/[0-9]{8}\.(?:jpe?g|png|webp))\)/i)?.[1];
    requireThat(cover, "缺少本地 Bing 封面或命名不符合日期规则");
    const src = readFileSync(resolve(root, "public" + cover));
    requireThat(src.length > 0 && src.equals(readFileSync(resolve(dist, "." + cover))), "构建产物的封面和原文件不一致");
    const html = readFileSync(resolve(dist, issue + ".html"), "utf8");
    const head = html.split("</head>", 1)[0];
    const ogImage = [...head.matchAll(/<meta\b[^>]*\bproperty=["']og:image["'][^>]*>/g)];
    requireThat(ogImage.length === 1 &&
      ogImage[0][0].includes(`content="https://frontend-weekly.com${cover}"`),
      "构建页面缺少唯一且指向本期封面的分享图");
    const escapeHtml = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    requireThat(html.includes(cover) && [...categories.keys()].every((name) => html.includes(escapeHtml(name))), "构建正文缺封面或栏目");
    requireThat(readFileSync(resolve(dist, "index.html"), "utf8").includes(`href="/${issue}.html"`), "构建首页缺侧栏入口");
    console.log("构建正文、封面、侧栏已核对（不等于线上发布）");
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
