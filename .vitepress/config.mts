import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type DefaultTheme, type HeadConfig, type UserConfig } from "vitepress";

const siteOrigin = "https://frontend-weekly.com";
const siteName = "前端周刊";
const siteDescription = "给前端同学准备的每周 1 小时阅读清单，精选技术实践、开发工具和行业动态，提供自 2018 年起的周刊归档。";
const root = fileURLToPath(new URL("../", import.meta.url));

const archiveLink = { text: "历史归档", link: "/#archive" };
const archiveHeading = "## 历史归档 {#archive}";

const site = {
  lang: "zh-CN",
  title: siteName,
  description: siteDescription,
  themeConfig: {
    nav: [
      archiveLink,
      { text: "英文文档阅读套装", link: "/tools.html" },
      { text: "0元建站方案", link: "/program.html" },
      { text: "前端博客", link: "https://refined-x.com/", target: "_blank" },
      {
        text: "在线绘制架构图",
        link: "https://www.processon.com/i/5a570b3be4b05a8ff2f93201",
        target: "_blank",
      },
    ],

    // 发刊时仍将新一期加入对应年份的最前面。这里是公开期次清单，不能用文件名推断发刊状态。
    sidebar: [
      {
        text: "2026 年",
        items: [
          {
            text: "2026/phase-6",
            link: "/2026/phase-6",
          },
          {
            text: "2026/phase-5",
            link: "/2026/phase-5",
          },
          {
            text: "2026/phase-4",
            link: "/2026/phase-4",
          },
          {
            text: "2026/phase-3",
            link: "/2026/phase-3",
          },
          {
            text: "2026/phase-2",
            link: "/2026/phase-2",
          },
          {
            text: "2026/phase-1",
            link: "/2026/phase-1",
          },
        ],
      },
      {
        text: "2024 年",
        items: [
          {
            text: "2024/phase-7",
            link: "/2024/phase-7",
          },
          {
            text: "2024/phase-6",
            link: "/2024/phase-6",
          },
          {
            text: "2024/phase-5",
            link: "/2024/phase-5",
          },
          {
            text: "2024/phase-4",
            link: "/2024/phase-4",
          },
          {
            text: "2024/phase-3",
            link: "/2024/phase-3",
          },
          {
            text: "2024/phase-2",
            link: "/2024/phase-2",
          },
          {
            text: "2024/phase-1",
            link: "/2024/phase-1",
          },
        ],
      },
      {
        text: "2023 年",
        items: [
          {
            text: "2023/phase-5",
            link: "/2023/phase-5",
          },
          {
            text: "2023/phase-4",
            link: "/2023/phase-4",
          },
          {
            text: "2023/phase-3",
            link: "/2023/phase-3",
          },
          {
            text: "2023/phase-2",
            link: "/2023/phase-2",
          },
          {
            text: "2023/phase-1",
            link: "/2023/phase-1",
          },
        ],
      },
      {
        text: "2022 年",
        items: [
          {
            text: "2022/phase-14",
            link: "/2022/phase-14",
          },
          {
            text: "2022/phase-13",
            link: "/2022/phase-13",
          },
          {
            text: "2022/phase-12",
            link: "/2022/phase-12",
          },
          {
            text: "2022/phase-11",
            link: "/2022/phase-11",
          },
          {
            text: "2022/phase-10",
            link: "/2022/phase-10",
          },
          {
            text: "2022/phase-9",
            link: "/2022/phase-9",
          },
          {
            text: "2022/phase-8",
            link: "/2022/phase-8",
          },
          {
            text: "2022/phase-7",
            link: "/2022/phase-7",
          },
          {
            text: "2022/phase-6",
            link: "/2022/phase-6",
          },
          {
            text: "2022/phase-5",
            link: "/2022/phase-5",
          },
          {
            text: "2022/phase-4",
            link: "/2022/phase-4",
          },
          {
            text: "2022/phase-3",
            link: "/2022/phase-3",
          },
          {
            text: "2022/phase-2",
            link: "/2022/phase-2",
          },
          {
            text: "2022/phase-1",
            link: "/2022/phase-1",
          },
        ],
      },
      {
        text: "2021 年",
        items: [
          {
            text: "2021/phase-15",
            link: "/2021/phase-15",
          },
          {
            text: "2021/phase-14",
            link: "/2021/phase-14",
          },
          {
            text: "2021/phase-13",
            link: "/2021/phase-13",
          },
          {
            text: "2021/phase-12",
            link: "/2021/phase-12",
          },
          {
            text: "2021/phase-11",
            link: "/2021/phase-11",
          },
          {
            text: "2021/phase-10",
            link: "/2021/phase-10",
          },
          {
            text: "2021/phase-9",
            link: "/2021/phase-9",
          },
          {
            text: "2021/phase-8",
            link: "/2021/phase-8",
          },
          {
            text: "2021/phase-7",
            link: "/2021/phase-7",
          },
          {
            text: "2021/phase-6",
            link: "/2021/phase-6",
          },
          {
            text: "2021/phase-5",
            link: "/2021/phase-5",
          },
          {
            text: "2021/phase-4",
            link: "/2021/phase-4",
          },
          {
            text: "2021/phase-3",
            link: "/2021/phase-3",
          },
          {
            text: "2021/phase-2",
            link: "/2021/phase-2",
          },
          {
            text: "2021/phase-1",
            link: "/2021/phase-1",
          },
        ],
      },
      {
        text: "2020 年",
        items: [
          {
            text: "2020/phase-17",
            link: "/2020/phase-17",
          },
          {
            text: "2020/phase-16",
            link: "/2020/phase-16",
          },
          {
            text: "2020/phase-15",
            link: "/2020/phase-15",
          },
          {
            text: "2020/phase-14",
            link: "/2020/phase-14",
          },
          {
            text: "2020/phase-13",
            link: "/2020/phase-13",
          },
          {
            text: "2020/phase-12",
            link: "/2020/phase-12",
          },
          {
            text: "2020/phase-11",
            link: "/2020/phase-11",
          },
          {
            text: "2020/phase-10",
            link: "/2020/phase-10",
          },
          {
            text: "2020/phase-9",
            link: "/2020/phase-9",
          },
          {
            text: "2020/phase-8",
            link: "/2020/phase-8",
          },
          {
            text: "2020/phase-7",
            link: "/2020/phase-7",
          },
          {
            text: "2020/phase-6",
            link: "/2020/phase-6",
          },
          {
            text: "2020/phase-5",
            link: "/2020/phase-5",
          },
          {
            text: "2020/phase-4",
            link: "/2020/phase-4",
          },
          {
            text: "2020/phase-3",
            link: "/2020/phase-3",
          },
          {
            text: "2020/phase-2",
            link: "/2020/phase-2",
          },
          {
            text: "2020/phase-1",
            link: "/2020/phase-1",
          },
        ],
      },
      {
        text: "2019 年",
        items: [
          {
            text: "2019/phase-53",
            link: "/2019/phase-53",
          },
          {
            text: "2019/phase-52",
            link: "/2019/phase-52",
          },
          {
            text: "2019/phase-51",
            link: "/2019/phase-51",
          },
          {
            text: "2019/phase-50",
            link: "/2019/phase-50",
          },
          {
            text: "2019/phase-49",
            link: "/2019/phase-49",
          },
          {
            text: "2019/phase-48",
            link: "/2019/phase-48",
          },
          {
            text: "2019/phase-47",
            link: "/2019/phase-47",
          },
          {
            text: "2019/phase-46",
            link: "/2019/phase-46",
          },
          {
            text: "2019/phase-45",
            link: "/2019/phase-45",
          },
          {
            text: "2019/phase-44",
            link: "/2019/phase-44",
          },
          {
            text: "2019/phase-43",
            link: "/2019/phase-43",
          },
          {
            text: "2019/phase-42",
            link: "/2019/phase-42",
          },
          {
            text: "2019/phase-41",
            link: "/2019/phase-41",
          },
          {
            text: "2019/phase-40",
            link: "/2019/phase-40",
          },
          {
            text: "2019/phase-39",
            link: "/2019/phase-39",
          },
          {
            text: "2019/phase-38",
            link: "/2019/phase-38",
          },
          {
            text: "2019/phase-37",
            link: "/2019/phase-37",
          },
          {
            text: "2019/phase-36",
            link: "/2019/phase-36",
          },
          {
            text: "2019/phase-35",
            link: "/2019/phase-35",
          },
          {
            text: "2019/phase-34",
            link: "/2019/phase-34",
          },
          {
            text: "2019/phase-33",
            link: "/2019/phase-33",
          },
          {
            text: "2019/phase-32",
            link: "/2019/phase-32",
          },
          {
            text: "2019/phase-31",
            link: "/2019/phase-31",
          },
          {
            text: "2019/phase-30",
            link: "/2019/phase-30",
          },
          {
            text: "2019/phase-29",
            link: "/2019/phase-29",
          },
          {
            text: "2019/2019-07-15",
            link: "/2019/2019-07-15",
          },
          {
            text: "2019/2019-07-08",
            link: "/2019/2019-07-08",
          },
          {
            text: "2019/2019-07-01",
            link: "/2019/2019-07-01",
          },
          {
            text: "2019/2019-06-24",
            link: "/2019/2019-06-24",
          },
          {
            text: "2019/2019-06-17",
            link: "/2019/2019-06-17",
          },
          {
            text: "2019/2019-06-10",
            link: "/2019/2019-06-10",
          },
          {
            text: "2019/2019-06-03",
            link: "/2019/2019-06-03",
          },
          {
            text: "2019/2019-05-27",
            link: "/2019/2019-05-27",
          },
          {
            text: "2019/2019-05-20",
            link: "/2019/2019-05-20",
          },
          {
            text: "2019/2019-05-13",
            link: "/2019/2019-05-13",
          },
          {
            text: "2019/2019-05-06",
            link: "/2019/2019-05-06",
          },
          {
            text: "2019/2019-04-29",
            link: "/2019/2019-04-29",
          },
          {
            text: "2019/2019-04-22",
            link: "/2019/2019-04-22",
          },
          {
            text: "2019/2019-04-15",
            link: "/2019/2019-04-15",
          },
          {
            text: "2019/2019-04-08",
            link: "/2019/2019-04-08",
          },
          {
            text: "2019/2019-04-01",
            link: "/2019/2019-04-01",
          },
          {
            text: "2019/2019-03-25",
            link: "/2019/2019-03-25",
          },
          {
            text: "2019/2019-03-18",
            link: "/2019/2019-03-18",
          },
          {
            text: "2019/2019-03-11",
            link: "/2019/2019-03-11",
          },
          {
            text: "2019/2019-03-04",
            link: "/2019/2019-03-04",
          },
          {
            text: "2019/2019-02-25",
            link: "/2019/2019-02-25",
          },
          {
            text: "2019/2019-02-18",
            link: "/2019/2019-02-18",
          },
          {
            text: "2019/2019-02-11",
            link: "/2019/2019-02-11",
          },
          {
            text: "2019/2019-02-04",
            link: "/2019/2019-02-04",
          },
          {
            text: "2019/2019-01-28",
            link: "/2019/2019-01-28",
          },
          {
            text: "2019/2019-01-21",
            link: "/2019/2019-01-21",
          },
          {
            text: "2019/2019-01-14",
            link: "/2019/2019-01-14",
          },
          {
            text: "2019/2019-01-07",
            link: "/2019/2019-01-07",
          },
        ],
      },
      {
        text: "2018 年",
        items: [
          {
            text: "2018/2018-12-31",
            link: "/2018/2018-12-31",
          },
          {
            text: "2018/2018-12-17",
            link: "/2018/2018-12-17",
          },
          {
            text: "2018/2018-12-10",
            link: "/2018/2018-12-10",
          },
          {
            text: "2018/2018-12-03",
            link: "/2018/2018-12-03",
          },
          {
            text: "2018/2018-11-26",
            link: "/2018/2018-11-26",
          },
          {
            text: "2018/2018-11-19",
            link: "/2018/2018-11-19",
          },
          {
            text: "2018/2018-11-12",
            link: "/2018/2018-11-12",
          },
          {
            text: "2018/2018-11-05",
            link: "/2018/2018-11-05",
          },
          {
            text: "2018/2018-10-29",
            link: "/2018/2018-10-29",
          },
          {
            text: "2018/2018-10-22",
            link: "/2018/2018-10-22",
          },
          {
            text: "2018/2018-10-08",
            link: "/2018/2018-10-08",
          },
          {
            text: "2018/2018-09-24",
            link: "/2018/2018-09-24",
          },
          {
            text: "2018/2018-09-17",
            link: "/2018/2018-09-17",
          },
          {
            text: "2018/2018-09-10",
            link: "/2018/2018-09-10",
          },
          {
            text: "2018/2018-09-03",
            link: "/2018/2018-09-03",
          },
          {
            text: "2018/2018-08-27",
            link: "/2018/2018-08-27",
          },
          {
            text: "2018/2018-08-13",
            link: "/2018/2018-08-13",
          },
          {
            text: "2018/2018-08-06",
            link: "/2018/2018-08-06",
          },
          {
            text: "2018/2018-07-30",
            link: "/2018/2018-07-30",
          },
          {
            text: "2018/2018-07-23",
            link: "/2018/2018-07-23",
          },
          {
            text: "2018/2018-07-16",
            link: "/2018/2018-07-16",
          },
          {
            text: "2018/2018-07-02",
            link: "/2018/2018-07-02",
          },
          {
            text: "2018/2018-06-25",
            link: "/2018/2018-06-25",
          },
          {
            text: "2018/2018-06-18",
            link: "/2018/2018-06-18",
          },
          {
            text: "2018/2018-06-11",
            link: "/2018/2018-06-11",
          },
          {
            text: "2018/2018-06-04",
            link: "/2018/2018-06-04",
          },
          {
            text: "2018/2018-05-28",
            link: "/2018/2018-05-28",
          },
          {
            text: "2018/2018-05-14",
            link: "/2018/2018-05-14",
          },
          {
            text: "2018/2018-05-07",
            link: "/2018/2018-05-07",
          },
          {
            text: "2018/2018-04-30",
            link: "/2018/2018-04-30",
          },
          {
            text: "2018/2018-04-23",
            link: "/2018/2018-04-23",
          },
          {
            text: "2018/2018-04-16",
            link: "/2018/2018-04-16",
          },
          {
            text: "2018/2018-04-09",
            link: "/2018/2018-04-09",
          },
          {
            text: "2018/2018-04-02",
            link: "/2018/2018-04-02",
          },
          {
            text: "2018/2018-03-26",
            link: "/2018/2018-03-26",
          },
          {
            text: "2018/2018-03-19",
            link: "/2018/2018-03-19",
          },
          {
            text: "2018/2018-03-12",
            link: "/2018/2018-03-12",
          },
          {
            text: "2018/2018-03-05",
            link: "/2018/2018-03-05",
          },
          {
            text: "2018/2018-02-26",
            link: "/2018/2018-02-26",
          },
        ],
      },
    ],

    outline: { label: "本页目录" },
    sidebarMenuLabel: "目录",
    returnToTopLabel: "回到顶部",
    docFooter: { prev: "较新一期", next: "较早一期" },
    socialLinks: [
      { icon: "github", link: "https://github.com/tower1229/frontend-weekly" },
    ],
    search: {
      provider: "local",
      options: {
        // 站内搜索优先命中原刊，不把全部期次的文章标题再索引到首页。
        async _render(source, env, md) {
          const context = { ...env, indexing: true };
          const html = await md.renderAsync(source, context);
          return context.frontmatter?.search === false ? "" : html;
        },
        translations: {
          // 自动发刊用原有的 Search 无障碍名称定位按钮。
          button: { buttonText: "搜索" },
          modal: {
            noResultsText: "没有找到相关内容",
            resetButtonTitle: "清空搜索",
            backButtonTitle: "关闭搜索",
            displayDetails: "显示详情",
            footer: { selectText: "选择", navigateText: "切换", closeText: "关闭" },
          },
        },
      },
    },
  },
  sitemap: { hostname: siteOrigin },
  head: [
    [
      "script",
      {
        async: "",
        src: "https://hm.baidu.com/hm.js?2de20984d875f33eca1256139bdead79",
      },
    ],
  ],
} satisfies UserConfig<DefaultTheme.Config>;

const { sidebar } = site.themeConfig;
const issues = sidebar.flatMap((group) => group.items);
const years = sidebar.map((group) => ({ year: group.items[0].link.split("/")[1], group }));
const guideDescriptions = new Map([
  ["tools.md", "如何阅读英文技术文档？介绍双语对照、划词翻译和查阅原始资料的工具与使用经验。"],
  ["program.md", "从 GitHub Pages、对象存储和 CDN 到域名、证书与备案，梳理静态网站搭建中的服务选择和实践经验。"],
]);

// VuePress 旧链接。标题空格或层级后来有过调整，旧 ID 和现有 ID 都要能定位。
const legacyAnchors = new Map([
  ["program.md", new Map([
    ["0 元建站方案", "_0元建站方案"],
    ["CDN 加速", "cdn加速"],
    ["免费 SSL 证书", "免费ssl证书"],
  ])],
  ["2020/phase-6.md", new Map([["前端周刊：2020-6 期", "前端周刊-2020-6期"]])],
  ["2024/phase-3.md", new Map([
    ["用正确的方法刻意练习，每个人都能写出一手漂亮的字", "用正确的方法刻意练习-每个人都能写出一手漂亮的字"],
  ])],
]);

// 早期有几期只有短文或栏目标题，没有常规的文章列表。
const notes = new Map([
  ["/2018/2018-03-19", "本周因宝宝出生暂停更新"],
  ["/2019/2019-01-28", "本期仅保留前端开发和行业周边的栏目标题"],
  ["/2019/2019-04-29", "劳动节问候与 996 黑名单"],
]);

function issueTitles(source: string) {
  const body = source.split(/^##[ \t]+(?:加群交流|前端周刊)\s*$/m, 1)[0];
  const titles: string[] = [];
  for (const match of body.matchAll(/^(?:\d+\.|-)[ \t]+\[(.+?)\]\(https?:\/\//gm)) {
    const title = match[1].replace(/\*\*|`|\u200b/g, "").replace(/\\_/g, "_").trim();
    if (!title || /^【(?:腾讯云|阿里云|七牛云)】/.test(title)) continue;
    titles.push(title);
    if (titles.length === 3) break;
  }
  return titles;
}

function issueLabel(link: string) {
  const [, year, name] = link.split("/");
  return name.startsWith("phase-") ? `${year} 年第 ${name.slice(6)} 期` : name;
}

function readIssue(link: string) {
  const source = readFileSync(resolve(root, link.slice(1) + ".md"), "utf8");
  const titles = issueTitles(source);
  const label = issueLabel(link);
  const note = notes.get(link);
  let description = `${siteName} ${label}。${note ?? ""}`;
  for (const [index, title] of titles.entries()) {
    if (index > 0 && description.length + title.length + 2 > 160) break;
    description += `《${title}》`;
  }
  // 早期封面 URL 带有旧图床的缩放参数，分享卡片指向原图。
  const lead = source.split(/^##[ \t]+/m, 1)[0];
  const cover = lead.match(/!\[([^\]\r\n]*)\]\((\/img\/(?:bing|covers)\/[\w.-]+\.(?:jpe?g|png|webp))(?:\?[^)]*)?\)/i);
  return {
    label,
    headline: note ?? titles[0],
    description: description.length > 160 ? Array.from(description).slice(0, 159).join("") + "…" : description,
    cover: cover && { alt: cover[1], url: siteOrigin + cover[2] },
  };
}

const published = new Map(
  issues.map(({ link }, position) => [link, { position, ...readIssue(link) }]),
);

// 从构建输入中排除未登记的期刊，避免 dev 草稿出现在 HTML、站内搜索或 sitemap。
const drafts = readdirSync(root, { withFileTypes: true })
  .filter((dir) => dir.isDirectory() && /^\d{4}$/.test(dir.name))
  .flatMap(({ name }) => readdirSync(resolve(root, name)).map((file) => `${name}/${file}`))
  .filter((path) => path.endsWith(".md") && !published.has("/" + path.slice(0, -3)));

// 现有发布接收器只允许既有的根页面。把归档直接渲染到首页，原生折叠在无 JS 时也可用。
function renderArchive(escapeHtml: (text: string) => string) {
  const groups = years.map(({ year, group }, index) => {
    const rows = group.items.map(({ link }) => {
      const { label, headline } = published.get(link)!;
      const text = headline ? `${label} · ${headline}` : label;
      return `<li><a href="${link}.html">${escapeHtml(text)}</a></li>`;
    });
    return `<details class="custom-block details"${index === 0 && rows.length <= 8 ? " open" : ""} v-pre>
<summary>${group.text}（${rows.length} 期）</summary>
<ul id="archive-${year}">${rows.join("\n")}</ul>
</details>`;
  });
  return archiveHeading + "\n\n" + groups.join("\n\n");
}

function renderHome(source: string, escapeHtml: (text: string) => string) {
  const latest = issues[0].link;
  const reading = `[阅读最新一期 · ${issueLabel(latest)}](${latest}.html)　[历史归档](#archive)`;
  const intro = source.replace(/^## /m, `${reading}\n\n## `);
  const archive = renderArchive(escapeHtml);
  const community = intro.search(/^## 前端社区$/m);
  const at = community === -1 ? intro.length : community;
  const home = intro.slice(0, at) + "\n\n" + archive + "\n\n" + intro.slice(at);
  // 老首页为社群图片写了固定的最大宽度，在手机上会撑开页面。
  return home
    .replace('src="/img/a/refined-x.jpg"', 'src="/img/a/refined-x.jpg" alt="微信交流群二维码" width="258" height="258"')
    .replace('src="/img/a/qq.jpg"', 'src="/img/a/qq.jpg" alt="QQ 群 361917044 二维码" width="480" height="640"')
    .replaceAll('style="max-width: 470px"', 'loading="lazy" style="max-width: min(100%, 470px); height: auto"');
}

const yearlySidebars = Object.fromEntries(
  years.map(({ year, group }) => [`/${year}/`, [group, archiveLink]]),
);

export default defineConfig({
  ...site,
  srcExclude: ["AGENTS.md", "docs/weekly-production.md", ...drafts],
  themeConfig: {
    ...site.themeConfig,
    sidebar: {
      "/": [{ text: "近期周刊", items: issues.slice(0, 6) }, archiveLink],
      ...yearlySidebars,
    },
  },
  markdown: {
    config(md) {
      md.core.ruler.before("block", "weekly-pages", (state) => {
        const path = state.env.relativePath;
        if (path === "index.md") {
          state.src = state.src.replace(
            "本书基于[VuePress](https://vuepress.vuejs.org/zh/)构建",
            "周刊早期使用 [VuePress](https://vuepress.vuejs.org/zh/)，目前使用 [VitePress](https://vitepress.dev/zh/) 构建",
          );
          state.src = state.env.indexing
            ? state.src + "\n\n" + archiveHeading + "\n"
            : renderHome(state.src, md.utils.escapeHtml);
        } else if (guideDescriptions.has(path)) {
          state.src = state.src.replace(/^## /, "# ");
        } else if (path === "2018/2018-03-19.md") {
          state.src = "# 前端周刊：2018-03-19\n\n" + state.src;
        }
      });
      md.core.ruler.push("weekly-legacy-anchors", (state) => {
        const anchors = legacyAnchors.get(state.env.relativePath);
        if (!anchors) return;
        for (const token of state.tokens) {
          if (token.type !== "inline") continue;
          const id = anchors.get(token.content);
          if (!id) continue;
          const marker = new state.Token("html_inline", "", 0);
          marker.content = `<span id="${id}"></span>`;
          token.children?.unshift(marker);
        }
      });
    },
  },
  buildEnd({ outDir }) {
    // VuePress 侧栏曾链接到这六个年份目录。兼容页只跳到对应归档，不加入 sitemap。
    for (const year of [2018, 2019, 2020, 2021, 2023, 2024]) {
      const target = `/#archive-${year}`;
      const redirect = `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta http-equiv="refresh" content="0;url=${target}">
<link rel="canonical" href="${siteOrigin}/">
<title>${year} 年归档 | ${siteName}</title>
</head><body><a href="${target}">${year} 年${siteName}归档</a></body></html>`;
      writeFileSync(resolve(outDir, String(year), "index.html"), redirect, { flag: "wx" });
    }
  },
  transformPageData(pageData) {
    const path = pageData.relativePath;
    const home = path === "index.md";
    const link = "/" + path.slice(0, -3);
    const url = siteOrigin + (home ? "/" : link + ".html");
    const issue = published.get(link);

    if (home) {
      pageData.title = "前端周刊 | 每周 1 小时阅读清单";
      pageData.titleTemplate = false;
    }
    // 仅期刊显示翻页，按完整清单连续跨年。
    pageData.frontmatter.prev ??= issue ? issues[issue.position - 1] ?? false : false;
    pageData.frontmatter.next ??= issue ? issues[issue.position + 1] ?? false : false;
    pageData.description ||= issue?.description ?? guideDescriptions.get(path) ?? siteDescription;

    // 交给 VitePress 管理页面级 head，直接打开和站内切换时保持一致。
    const head: HeadConfig[] = [
      ["link", { rel: "canonical", href: url }],
      ["meta", { property: "og:site_name", content: siteName }],
      ["meta", { property: "og:type", content: home ? "website" : "article" }],
      ["meta", { property: "og:title", content: pageData.title }],
      ["meta", { property: "og:description", content: pageData.description }],
      ["meta", { property: "og:url", content: url }],
      ["meta", { name: "twitter:card", content: issue?.cover ? "summary_large_image" : "summary" }],
    ];
    if (issue?.cover) {
      const { url, alt } = issue.cover;
      head.push(["meta", { property: "og:image", content: url }]);
      head.push(["meta", { name: "twitter:image", content: url }]);
      if (alt) head.push(["meta", { property: "og:image:alt", content: alt }]);
    }
    if (home) {
      head.push(["script", { type: "application/ld+json" }, JSON.stringify({
        "@context": "https://schema.org",
        "@type": "WebSite",
        name: siteName,
        alternateName: "frontend-weekly",
        url,
        inLanguage: "zh-CN",
      })]);
    }
    pageData.frontmatter.head = [...(pageData.frontmatter.head ?? []), ...head];
  },
});
