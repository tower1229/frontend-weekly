import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { load } from "cheerio";
import sharp from "sharp";
import { readSubmission } from "./issue-content.mjs";

const title = "# 开发者周刊：2027-1 期";
const description = "靛蓝海湾和礁石";
const attribution = "摄影：示例摄影师";
const link = "https://www.bing.com/search?q=%E9%9D%9B%E8%93%9D%E6%B5%B7%E6%B9%BE&form=hpcapt";
const releaseDate = "2027-01-04";
const imageDate = "20270104";
const imageDirectory = "public/img/bing";
let root;

function makeCover({ date = imageDate, ext = "png", href = link, alt = description, credit = attribution } = {}) {
  return "[![" + alt + "](/img/bing/" + date + "." + ext + ")](" + href + ")\n\n" + credit;
}

function draft(body = "", { cover = makeCover(), frontmatter = "" } = {}) {
  return [frontmatter, title, cover, body].filter(Boolean).join("\n\n") + "\n";
}

function inspect(source, options = {}) {
  return readSubmission(source, { root, key: "2027/phase-1", date: releaseDate, ...options });
}

function entry(title, path = title, intro = "这是一段公开的客观导读。", comments = "") {
  return ["- [" + title + "](https://example.test/" + path + ")", comments, "> " + intro].filter(Boolean).join("\n\n");
}

function entries(html) {
  const $ = load(html, null, false);
  return $(".edition-entry").toArray().map(node => {
    const el = $(node);
    return {
      id: el.attr("id"),
      title: el.find("h2, h3").text(),
      number: el.find(".entry-number").text(),
      source: el.find(".entry-source").text(),
      comment: el.find(".entry-comment").text().trim(),
      intro: el.find(".entry-intro").text().trim(),
    };
  });
}

before(async () => {
  root = await mkdtemp(join(tmpdir(), "weekly-submission-"));
  const dir = join(root, imageDirectory);
  await mkdir(dir, { recursive: true });
  const pixel = sharp({ create: { width: 20, height: 15, channels: 3, background: "#548773" } });
  const png = await pixel.clone().png().toBuffer();
  const jpeg = await pixel.clone().jpeg().toBuffer();
  await Promise.all([
    ...["20270104", "20261229", "20261228", "20270105"].map(day => writeFile(join(dir, day + ".png"), png)),
    writeFile(join(dir, "20270104.webp"), await pixel.clone().webp().toBuffer()),
    writeFile(join(dir, "20270104.jpg"), png),
    writeFile(join(dir, "20270103.jpeg"), jpeg),
    writeFile(join(dir, "20270103.jpg"), jpeg.subarray(0, -10)),
    writeFile(join(root, "outside.png"), png),
  ]);
  await symlink(join(root, "outside.png"), join(dir, "20270102.png"));
});

after(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

test("按一条导读或 60 个可见非空白字符核稿", async () => {
  const short = await inspect(draft("逗".repeat(59)));
  assert.equal(short.status, "deferred");
  assert.equal(short.count, 0);
  assert.equal(short.characters, 59);

  const long = await inspect(draft("逗".repeat(59) + "　🐋"));
  assert.equal(long.status, "ready");
  assert.equal(long.count, 0);
  assert.equal(long.characters, 60);
  assert.match(long.html, /edition-note/);
  assert.equal(long.cover.credit, attribution);

  const minimal = await inspect(draft(entry("选文", "one", "简")));
  assert.equal(minimal.status, "ready");
  assert.equal(minimal.count, 1);
  assert.equal(minimal.characters, 1);
  assert.deepEqual(minimal.topics, []);
  assert.equal(entries(minimal.html)[0].number, "");
  assert.equal(entries(minimal.html)[0].source, "example.test");
  assert.doesNotMatch(minimal.html, /section-heading|section-count|<h1/);
});

test("空稿、封面、元数据、标题、链接地址、图片说明和通用页尾不计正文", async () => {
  const titleOnly = await inspect(draft("", { cover: "" }));
  assert.equal(titleOnly.status, "deferred");
  assert.equal(titleOnly.characters, 0);
  assert.equal(titleOnly.html, "");

  const footer = "## 加群交流\n\n" + "测试 ".repeat(80) + "\n\n" + entry("页尾不收录", "footer");
  const body = [
    "## 栏名",
    "### " + "长标题".repeat(50),
    "https://example.test/this-link-destination-does-not-count-at-all",
    "[https://example.test/nor-this-one](https://example.test/destination)",
    "![插图说明" + "插图".repeat(80) + "](/img/article.png)",
    footer,
  ].join("\n\n");
  const result = await inspect(draft(body, {
    frontmatter: "---\nsummary: " + "供首页展示的摘要".repeat(40) + "\n---",
    cover: makeCover({ credit: "图注：" + "参考".repeat(40) + "\n\n" + attribution }),
  }));
  assert.equal(result.status, "deferred");
  assert.equal(result.count, 0);
  assert.equal(result.characters, 0);
  assert.doesNotMatch(result.html, /页尾不收录|摄影师|图注|靛蓝海湾/);
});

test("有效 hold 先暂缓，元数据类型不符和解析错误需修稿", async () => {
  for (const body of ["", "字".repeat(100), entry("选文", "one")]) {
    const held = await inspect(draft(body, { frontmatter: "---\nhold: true\n---", cover: "" }));
    assert.equal(held.status, "deferred");
    assert.match(held.reason, /hold: true/);
  }

  const active = await inspect(draft(entry("选文", "one"), {
    frontmatter: "---\nhold: false\nheadline: 本期选题\nsummary: 已确认的摘要\n" +
      "tags: [平台工具, 经验复盘, 平台工具]\n---",
  }));
  assert.equal(active.status, "ready");
  assert.equal(active.headline, "本期选题");
  assert.equal(active.summary, "已确认的摘要");
  assert.deepEqual(active.topics, ["平台工具", "经验复盘"]);

  const invalid = [
    ["hold: 'true'", /布尔/],
    ["hold: 0", /布尔/],
    ["hold: null", /布尔/],
    ["hold: true\nhold: false", /格式错误/],
    ["hold: !something true", /格式错误/],
    ["tags: [平台工具, null]", /tags/],
    ["headline: 2027", /headline/],
    ["summary: ''", /summary/],
    ["h0ld: true", /未识别/],
    ["- one", /键值映射/],
    ["hold: &bool true\ntags: [*bool]", /alias/i],
  ];
  for (const [fields, reason] of invalid) {
    const rejected = await inspect(draft("", { frontmatter: "---\n" + fields + "\n---" }));
    assert.equal(rejected.status, "error", fields);
    assert.match(rejected.reason, reason, fields);
  }

  const unterminated = await inspect("---\nhold: true\n" + title);
  assert.equal(unterminated.status, "error");
  assert.match(unterminated.reason, /缺少结束/);
  const bom = await inspect("\uFEFF" + draft(entry("选文", "one"), { frontmatter: "---\n# 空元数据\n---" }).replaceAll("\n", "\r\n"));
  assert.equal(bom.status, "ready");
});

test("跨年周内壁纸、摄影署名、实际格式与可解码性", async () => {
  const content = entry("选文", "one");
  const previousTuesday = makeCover({
    date: "20261229",
    href: "https://cn.bing.com/search?q=礁石&filters=HpDate%3A%2220261228_1600%22",
  });
  for (const cover of [previousTuesday, makeCover({ ext: "webp" }), makeCover({ date: "20270103", ext: "jpeg" })]) {
    const result = await inspect(draft(content, { cover }));
    assert.equal(result.status, "ready", result.reason);
    assert.ok(result.cover.href.startsWith("https://"));
  }

  const failures = [
    ["", /缺少当周必应封面/],
    [makeCover({ date: "20261228" }), /往前 6 天/],
    [makeCover({ date: "20270105" }), /往前 6 天/],
    [makeCover({ date: "20261304" }), /壁纸日期无效/],
    [makeCover({ date: "20270101" }), /文件缺失/],
    [makeCover({ date: "20270102" }), /普通文件/],
    [makeCover({ ext: "jpg" }), /扩展名与实际图片格式/],
    [makeCover({ ext: "jpg", date: "20270103" }), /无法解码/],
    [makeCover({ href: "https://www.bing.com.advertising.test/search?q=示例" }), /HTTPS 必应/],
    [makeCover({ href: "http://cn.bing.com/search?q=示例" }), /HTTPS 必应/],
    [makeCover({ href: "https://www.bing.com:8080/search?q=示例" }), /HTTPS 必应/],
    [makeCover({ href: "https://www.bing.com/" }), /壁纸详情或搜索页/],
    [makeCover({ href: link + "&filters=HpDate%3A%2220270101_1600%22" }), /HpDate 与壁纸文件名/],
    [makeCover({ href: link + "&date=2027-01-03" }), /来源日期与壁纸文件名/],
    [makeCover({ alt: "" }), /图片说明/],
    [makeCover({ credit: "图注：海边" }), /摄影署名/],
    [makeCover().replace("/img/bing/", "/img/covers/"), /本地.*bing/],
    [makeCover().replace(link, "https://example.test/gallery"), /HTTPS 必应/],
  ];
  for (const [cover, reason] of failures) {
    const result = await inspect(draft(content, { cover }));
    assert.equal(result.status, "error", cover);
    assert.match(result.reason, reason, cover);
    assert.equal(result.count, 1);
    assert.match(result.html, /edition-entry/);
    assert.equal(result.cover, undefined);
  }

  assert.match((await inspect(draft(content), { date: "2027-02-29" })).reason, /拟发刊日无效/);
  for (const body of ["记".repeat(60), entry("选文", "one")]) {
    assert.match((await inspect(draft(body, { cover: "" }))).reason, /缺少当周必应封面/);
  }
});

test("短评与长评按栏稳定前置，四个形态只写一份公开正文", async () => {
  const first = entry("甲", "a", "公开的甲导读");
  const second = entry("乙", "b", "只在编辑稿的乙导读__SECRET_1__", "乙的一句短评。");
  const third = entry("丙", "c", "公开的丙导读");
  const fourth = entry("丁", "d", "只在编辑稿的丁导读__SECRET_2__",
    "丁的第一段。[行内链接](https://example.test/read-the-docs)。\n\n丁的第二段带**强调**。");
  const emptyTheme = "## 空主题";
  const text = [
    "## 第一个主题",
    first,
    second,
    "## 第二个主题",
    third,
    fourth,
    emptyTheme,
  ].join("\n\n");

  const result = await inspect(draft(text));
  assert.equal(result.status, "ready", result.reason);
  assert.equal(result.count, 4);
  assert.deepEqual(result.topics, ["第一个主题", "第二个主题"]);
  assert.deepEqual(result.headlines, ["乙", "甲", "丁", "丙"]);
  assert.doesNotMatch(JSON.stringify(result), /__SECRET/);

  const $ = load(result.html, null, false);
  const read = entries(result.html);
  assert.deepEqual(read.map(row => row.number), ["01", "02", "03", "04"]);
  assert.equal(new Set(read.map(row => row.id)).size, 4);
  assert.equal($(".entry-intro").length, 2);
  assert.equal($(".entry-comment").length, 2);
  assert.equal($(".entry-comment p").length, 3);
  assert.equal($(".entry-comment a").attr("href"), "https://example.test/read-the-docs");
  assert.equal($(".entry-comment strong").text(), "强调");
  assert.deepEqual($(".section-count").toArray().map(node => $(node).text()), ["2 篇", "2 篇"]);
  assert.doesNotMatch(result.html, /空主题|AI 简介/);

  const bothCommented = await inspect(draft(text.replace(third, entry("丙", "c", "丙的备用导读", "丙的新增评论"))));
  assert.deepEqual(bothCommented.headlines, ["乙", "甲", "丙", "丁"]);
  const deletedComment = await inspect(draft(text.replace("乙的一句短评。", "\u200B")));
  assert.deepEqual(deletedComment.headlines, ["甲", "乙", "丁", "丙"]);
  assert.match(deletedComment.html, /__SECRET_1__/);
  assert.doesNotMatch(deletedComment.html, /__SECRET_2__/);

  const movedAndEdited = await inspect(draft("## 调整后主题\n\n" + fourth + "\n\n" + first
    + "\n\n## 另外一个主题\n\n" + second + "\n\n" + third));
  const anchors = rows => Object.fromEntries(rows.map(({ title, id }) => [title, id]));
  assert.deepEqual(anchors(entries(movedAndEdited.html)), anchors(read));
  assert.deepEqual(await inspect(draft(text)), result);
});

test("手记、项目、备忘、引用、代码和普通列表可与推荐混排", async () => {
  const block = ["~~~js", "const html = '<script>unsafe()</script>';", "~~~"].join("\n");
  const source = draft([
    "## 手记",
    "起笔之后是独立手记，它可以有多个段落。",
    "第二段和第一段属于同一篇手记。",
    "> 这是一句独立的普通引用。",
    "![手记插图](/img/notes.png)",
    block,
    "## 混排",
    entry("无评论", "a"),
    "> 项目：[硬件示例](https://example.test/hardware) — 集中记录测试观察",
    "> 备忘：回来检查这行。",
    entry("带评论", "b", "隐藏备用导读", "短评。"),
    "尚有一段和选文无关的普通段落。",
    "- 一项普通清单\n- 第二项内含[链接](/archive.html)",
    "> 另一个独立引用。",
    "## 通用栏目",
    "本栏只有一段心得。",
  ].join("\n\n"));

  const result = await inspect(source);
  assert.equal(result.status, "ready", result.reason);
  assert.equal(result.count, 2);
  assert.deepEqual(result.headlines, ["带评论", "无评论"]);
  assert.doesNotMatch(result.html, /隐藏备用导读|<script>/);
  const $ = load(result.html, null, false);
  assert.equal($(".edition-note").first().children("p").length, 3);
  assert.equal($(".edition-note img").attr("src"), "/img/notes.png");
  assert.equal($(".edition-note code.language-js").text(), "const html = '<script>unsafe()</script>';\n");
  assert.equal($(".edition-project a").attr("href"), "https://example.test/hardware");
  assert.equal($(".edition-memo strong").text(), "备忘：");
  assert.match($(".edition-memo").text(), /回来检查/);
  assert.equal($(".edition-section").eq(1).find("ul li").length, 2);
  assert.match($(".edition-section").eq(1).find("blockquote").text(), /另一个独立引用/);
  assert.match($(".edition-section").eq(1).text(), /带评论[\s\S]*硬件示例[\s\S]*备忘[\s\S]*无评论/);
});

test("推荐分界错误指向原文标题，Markdown 多行导读与紧凑列表合法", async () => {
  for (const boundary of [
    "## 下一主题",
    "## 开发者周刊",
    "> 项目：[硬件](https://example.test/hardware) — 信息",
    "> 备忘：下周补完",
    "~~~js\nconst x = 1;\n~~~",
    "- [下一篇](https://example.test/next)",
    "- 这是独立的普通列表",
  ]) {
    const source = draft("- [没有导读](https://example.test/missing)\n\n评论不算导读。\n\n" + boundary);
    const result = await inspect(source);
    assert.equal(result.status, "error", boundary);
    assert.match(result.reason, /第 \d+ 行「没有导读」缺少/, boundary);
    assert.equal(result.html, "");
  }
  for (const summary of ["", "　", "https://example.test/naked-url"]) {
    const result = await inspect(draft(entry("空导读", "one", summary)));
    assert.equal(result.status, "error");
    assert.match(result.reason, /空导读.*导读没有可读文字/);
  }
  for (const malformed of [
    "- [断掉的链接](https://example.test/unclosed",
    "- [链接需要独立标题](https://example.test/with-text) 尾部文字",
    "- [不可用](javascript:alert%281%29)",
    "- [相对链接](/内部)",
    "- [](https://example.test/title-not-provided)",
  ]) {
    const result = await inspect(draft(malformed));
    assert.equal(result.status, "error");
    assert.match(result.reason, /推荐/);
  }

  const indented = await inspect(draft([
    "- [紧凑选文](https://example.test/compact)",
    "  > 第一句导读，",
    "  > 有一条新行。",
    "  >",
    "  > 另一个段落。",
    "- [下一篇](https://example.test/next)",
    "  > 一个清晰的导读。",
  ].join("\n")));
  assert.equal(indented.status, "ready", indented.reason);
  assert.equal(indented.count, 2);
  const $ = load(indented.html, null, false);
  assert.equal($(".edition-entry").first().find(".entry-intro p").length, 2);
});

test("纯手记、单条、全评和仅导读都强制要求当周封面", async () => {
  const one = entry("甲", "a", "原导读", "短评");
  const two = entry("乙", "b", "另一个导读", "第一段。\n\n第二段。");
  const both = one + "\n\n" + two;
  for (const body of ["读".repeat(60), entry("甲", "a"), one, both]) {
    const good = await inspect(draft(body));
    assert.equal(good.status, "ready");
    const blocked = await inspect(draft(body, { cover: "" }));
    assert.equal(blocked.status, "error");
    assert.match(blocked.reason, /缺少当周必应封面/);
  }
  const all = await inspect(draft(both));
  assert.deepEqual(all.headlines, ["甲", "乙"]);
  assert.doesNotMatch(all.html, /entry-intro|导读|section-heading/);
  const longer = await inspect(draft(both.replace("短评", "短评\n\n补充的第二段。")));
  assert.deepEqual(longer.headlines, all.headlines);
  assert.deepEqual(entries(longer.html).map(e => e.id), entries(all.html).map(e => e.id));
  assert.equal(load(longer.html)(".entry-comment p").length, 4);
});

test("去重按原文键，标题、栏目、评论编辑不改变推荐锚点", async () => {
  const tracked = "- [原标题](https://www.example.test/article/?utm_source=first&b=2&a=1#part)\n\n> 客观导读。";
  const duplicate = "- [不同标题](https://www.example.test/article?a=1&b=2&UTM_MEDIUM=email#other)\n\n> 独立撰写的另一段导读。";
  const only = await inspect(draft("## 原栏目\n\n" + tracked));
  const edited = await inspect(draft("## 新栏目\n\n" + duplicate));
  assert.equal(entries(only.html)[0].id, entries(edited.html)[0].id);
  const both = await inspect(draft(tracked + "\n\n## 新栏目\n\n" + duplicate));
  assert.equal(both.status, "error");
  assert.match(both.reason, /只能收录一次/);

  const sameTitle = await inspect(draft(entry("同名", "a") + "\n\n" + entry("同名", "b")));
  assert.equal(sameTitle.status, "ready");
  const [first, second] = entries(sameTitle.html);
  assert.notEqual(first.id, second.id);
  const differentIssue = await inspect(draft(entry("同名", "a")), { key: "2027/phase-2" });
  assert.notEqual(first.id, entries(differentIssue.html)[0].id);
});

test("静态 HTML 不执行稿件 HTML 和危险链接", async () => {
  const raw = "<script>alert(1)</script>\n\n" +
    "普通段落中的 [危险链接](javascript:alert%281%29)，也有 [正常链接](https://example.test/safe)。";
  const result = await inspect(draft(raw + "\n\n" + entry("选文", "one", "导读", "公开的 <b>作者原话</b>。")));
  assert.equal(result.status, "ready");
  const $ = load(result.html, null, false);
  assert.equal($("script, b").length, 0);
  assert.equal($('a[href^="javascript:"]').length, 0);
  assert.equal($('a[href="https://example.test/safe"]').length, 1);
  assert.match($(".entry-comment").text(), /公开的 <b>作者原话<\/b>/);

  for (const source of [
    draft("# 额外一级标题\n\n正文"),
    draft("> # 埋在引用里的一级标题"),
    "上一段先于一级标题\n\n" + draft(""),
  ]) {
    assert.match((await inspect(source)).reason, /一级标题/);
  }
});

test("实际 Bing 封面沿用旧源格式，无需请求网络", async () => {
  const repo = new URL("../", import.meta.url);
  const source = await readFile(new URL("2026/phase-6.md", repo), "utf8");
  const result = await inspect(source, { root: fileURLToPath(repo), key: "2026/phase-6", date: "2026-12-28" });
  assert.equal(result.status, "ready", result.reason);
  assert.equal(result.cover.src, "/img/bing/20261228.jpg");
  assert.ok(result.cover.credit.startsWith("摄影："));
});

test("命令行以登记与核稿结果为准，独立核对候选构建", async () => {
  const legacyKey = "2026/phase-6";
  const key = "2027/phase-1";
  const href = "/" + key + ".html";
  const url = "https://frontend-weekly.com" + href;
  const manifest = join(root, "content/editions.json");
  const legacy = { key: legacyKey, legacy: true };
  const current = { key, date: releaseDate };
  const script = join(root, "scripts/check-issue.mjs");
  const source = draft("## 一个主题\n\n" + entry("唯一选文", "one", "隐藏导读", "公开短评"));
  const dist = join(root, "candidate");
  const originalCover = join(imageDirectory, "20270104.png");

  await Promise.all(["scripts", "2026", "2027", "content", "candidate/2027", "candidate/img/bing", "candidate/pagefind/0123456789abcdef"]
    .map(path => mkdir(join(root, path), { recursive: true })));
  const nodeModules = fileURLToPath(new URL("../node_modules/", import.meta.url));
  await Promise.all([
    symlink(nodeModules, join(root, "node_modules"), "dir"),
    ...["check-issue.mjs", "editions.mjs", "issue-input.mjs", "issue-content.mjs"]
      .map(name => copyFile(new URL(name, import.meta.url), join(root, "scripts", name))),
    writeFile(manifest, JSON.stringify([legacy])),
    writeFile(join(root, legacyKey + ".md"), "# 历史版原稿\n\n古早正文。"),
    writeFile(join(root, "2026/phase-7.md"), title + "\n"),
    writeFile(join(root, key + ".md"), source),
  ]);

  function run(expectedExit, ...args) {
    const executed = spawnSync(process.execPath, [script, ...args, "--json"], { encoding: "utf8" });
    assert.equal(executed.status, expectedExit, executed.stderr || executed.stdout);
    assert.equal(executed.stderr, "");
    const json = JSON.parse(executed.stdout);
    assert.deepEqual(Object.keys(json), ["status", "reason", "count", "characters"]);
    return json;
  }

  assert.equal(run(0, legacyKey).status, "ready");
  assert.equal(run(0, "2026/phase-7").status, "deferred");
  assert.match(run(1, "2026/phase-8").reason, /未接续/);
  assert.match(run(1, "2028/phase-1").reason, /未接续/);
  assert.match(run(1, "2027/phase-0").reason, /用法/);
  assert.equal(run(0, key, "--date", releaseDate).status, "ready");
  assert.equal(run(0, key, "--date", releaseDate).count, 1);
  assert.match(run(1, key, "--built", dist).reason, /只能用于已登记/);
  await writeFile(manifest, JSON.stringify([legacy, current, current]));
  assert.match(run(1, key).reason, /重复期号/);
  await writeFile(manifest, JSON.stringify([legacy, current]));
  assert.match(run(1, key, "--date", "2027-01-11").reason, /指定日期与登记/);

  const draftResult = await inspect(source);
  assert.equal(draftResult.status, "ready");
  const coverHtml = '<figure><a href="' + link.replaceAll("&", "&amp;") +
    '"><img src="' + draftResult.cover.src + '" alt="' + description + '"></a><figcaption>' +
    '<span class="cover-credit">' + attribution + '</span></figcaption></figure>';
  const headHtml = '<head><link rel="canonical" href="' + url + '">' +
    '<meta property="og:image" content="https://frontend-weekly.com' + draftResult.cover.src + '"></head>';
  const issueHtml = headHtml + '<main data-pagefind-src="/pagefind/0123456789abcdef/pagefind.js"><h1>' + draftResult.title + "</h1>" + coverHtml + draftResult.html + "</main>";
  const encodedBody = draftResult.html.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const rss = '<rss><channel><item><link>' + url + '</link><guid>' + url + '</guid>' +
    '<content:encoded>' + encodedBody + '</content:encoded></item></channel></rss>';
  await Promise.all([
    writeFile(join(dist, key + ".html"), issueHtml),
    writeFile(join(dist, "index.html"), '<main>' + coverHtml + '<a href="' + href + '">本期</a></main>'),
    writeFile(join(dist, "archive.html"), '<main><a href="' + href + '">归档本期</a></main>'),
    writeFile(join(dist, "sitemap.xml"), '<urlset><url><loc>' + url + '</loc></url></urlset>'),
    writeFile(join(dist, "rss.xml"), rss),
    writeFile(join(dist, "pagefind/0123456789abcdef/pagefind.js"), "export {};"),
    copyFile(join(root, originalCover), join(dist, draftResult.cover.src)),
  ]);
  assert.equal(run(0, key, "--built", dist).status, "ready");
  await writeFile(join(dist, key + ".html"), issueHtml.replace("0123456789abcdef/", ""));
  assert.match(run(1, key, "--built", dist).reason, /Pagefind/);
  await writeFile(join(dist, key + ".html"), issueHtml.replace("公开短评", "隐藏导读"));
  assert.match(run(1, key, "--built", dist).reason, /正文.*不一致/);
  await writeFile(join(dist, key + ".html"), issueHtml);
  await writeFile(join(dist, "rss.xml"), rss.replace("公开短评", "隐藏导读"));
  assert.match(run(1, key, "--built", dist).reason, /订阅源正文.*不一致/);
  await writeFile(join(dist, "rss.xml"), rss);
  await writeFile(join(dist, draftResult.cover.src), "changed bytes");
  assert.match(run(1, key, "--built", dist).reason, /原图字节不一致/);
  await copyFile(join(root, originalCover), join(dist, draftResult.cover.src));
  await writeFile(join(dist, "archive.html"), "<main></main>");
  assert.match(run(1, key, "--built", dist).reason, /归档缺少/);
});
