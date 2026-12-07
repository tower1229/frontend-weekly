import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const [issue, mode] = process.argv.slice(2);
function requireThat(value, message) {
  if (!value) throw new Error(message);
}
try {
  requireThat(/^\d{4}\/phase-[1-9]\d*$/.test(issue ?? "") &&
    (mode === undefined || mode === "--built"), "用法：node scripts/check-issue.mjs YYYY/phase-N [--built]");
  const read = (path) => readFileSync(resolve(root, path), "utf8");
  const source = read(issue + ".md").replaceAll("\r\n", "\n");
  const sections = source.split(/^##\s+(.+)$/m);
  const urls = new Set();
  for (const name of ["技术实践", "行业周边"]) {
    const pos = sections.indexOf(name);
    requireThat(pos > 0, "缺少栏目：" + name);
    for (const m of sections[pos + 1].matchAll(/^- \[[^\n]+?\]\((https?:\/\/[^\s]+)\)[ \t]*\n(?:[ \t]*\n)*>[ \t]*(\S[^\n]*)/gm)) {
      const url = new URL(m[1]);
      url.hash = "";
      for (const key of [...url.searchParams.keys()]) {
        if (/^utm_/i.test(key)) url.searchParams.delete(key);
      }
      if (url.pathname !== "/") url.pathname = url.pathname.replace(/\/$/, "");
      urls.add(url.href);
    }
  }
  console.log(`${issue}：${urls.size} 篇不同文章有导读（门槛 7）`);
  requireThat(urls.size >= 7, "未达门槛，不得发布");
  if (mode === "--built") {
    const cover = sections[0].match(/!\[[^\]\n]*\]\((\/img\/bing\/[0-9]{8}\.(?:jpe?g|png|webp))\)/i)?.[1];
    requireThat(cover, "缺少本地 Bing 封面或命名不符合日期规则");
    const src = readFileSync(resolve(root, "public" + cover));
    requireThat(src.length > 0 && src.equals(readFileSync(resolve(root, ".vitepress/dist" + cover))), "构建产物的封面和原文件不一致");
    const html = read(".vitepress/dist/" + issue + ".html");
    requireThat(html.includes(cover) && html.includes("技术实践") && html.includes("行业周边"), "构建正文缺封面或栏目");
    requireThat(read(".vitepress/dist/index.html").includes(`href="/${issue}.html"`), "构建首页缺侧栏入口");
    console.log("构建正文、封面、侧栏已核对（不等于线上发布）");
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
