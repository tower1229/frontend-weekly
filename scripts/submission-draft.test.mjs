import assert from "node:assert/strict";
import { test } from "node:test";
import { load } from "cheerio";
import { issueEditLayout, readSubmission } from "./issue-content.mjs";
import { articleIdentity } from "./issue-input.mjs";
import { editDraft, mergeSelections } from "./submission-draft.mjs";

const heading = "# 开发者周刊：2027-1 期";
const entry = (title, url, intro) => "- [" + title + "](" + url + ")\n\n> " + intro + "\n";
const pick = (number, url, fields = {}) => ({
  number, url, title: "可复验的技术原文", intro: "客观说明原文的方法和示例。", topic: "开发工具", ...fields,
});
const check = source => readSubmission(source, { key: "2027/phase-1", date: "2027-01-04", root: process.cwd() });
const change = (number, action) => ({ number, action });

test("原文身份忽略跟踪参数、片段和尾斜杠，保留有效参数及协议", () => {
  assert.equal(articleIdentity("https://EXAMPLE.test:443/a/?z=9&utm_source=foo&a=1&UTM_term=bar#章节"),
    "https://example.test/a?a=1&z=9");
  assert.equal(articleIdentity("https://example.test/a[b]?p=%E7%A4%BA%E4%BE%8B"),
    articleIdentity("https://example.test/a%5Bb%5D?p=示例#部分"));
  assert.equal(articleIdentity("https://example.test/x?k=1&k=2&z="), "https://example.test/x?k=1&k=2&z=");
  assert.notEqual(articleIdentity("https://example.test/x?k=1"), articleIdentity("https://example.test/x?k=2"));
  assert.notEqual(articleIdentity("https://example.test/x"), articleIdentity("http://example.test/x"));
  assert.notEqual(articleIdentity("https://www.example.test/x"), articleIdentity("https://example.test/x"));
  for (const href of [null, "/path", "javascript:bad", "https://author@host.test/x"]) {
    assert.throws(() => articleIdentity(href), /HTTP\(S\)/);
  }
});

test("跨栏批量落稿保留前置元数据、封面、未命名正文和旧页尾，并可重试", async () => {
  const front = "\uFEFF---\nhold: false\nheadline: 原稿选题\n---\n\n" + heading + "\n\n";
  const cover = "[![海面](/img/bing/20270104.png)](https://www.bing.com/search?q=海面)\n\n摄影：原署名。\n\n";
  const notes = "手记原段落。\n\n" + entry("未分组选文", "https://example.test/unnamed", "保留导读") + "\n";
  const first = "## 开发工具\n\n" + entry("原条目", "https://example.test/original", "原样导读。") + "\n";
  const empty = "## 工程方法\n\n";
  const footer = "## 加群交流\n\n" + entry("页尾同址", "https://example.test/new", "保持页尾") +
    "\n## 前端周刊\n\n原页尾内容";
  const source = front + cover + notes + first + empty + footer;
  const picks = [
    pick(25, "https://example.test/new", { topic: "全新主题", title: "新主题推荐" }),
    pick(26, "https://example.test/more", { title: "已有栏目补充" }),
    pick(27, "https://example.test/tools", { topic: "工程方法", title: "空栏目补充" }),
    pick(28, "https://example.test/another", { topic: "全新主题", title: "同栏第二条" }),
  ];
  const result = mergeSelections(source, picks);
  assert.deepEqual(result.changes, picks.map(({ number }) => change(number, "added")));
  assert.ok(result.source.startsWith(front + cover + notes + first));
  assert.ok(result.source.endsWith(footer));
  const out = await check(result.source);
  assert.equal(out.count, 6);
  assert.deepEqual(out.topics, ["开发工具", "工程方法", "全新主题"]);
  assert.deepEqual(out.headlines, ["未分组选文", "原条目", "已有栏目补充", "空栏目补充", "新主题推荐", "同栏第二条"]);
  assert.doesNotMatch(out.html, /页尾同址|原页尾内容/);
  assert.match(out.html, /手记原段落/);
  assert.equal(out.headline, "原稿选题");
  assert.deepEqual(mergeSelections(result.source, picks), {
    source: result.source, changes: picks.map(({ number }) => change(number, "unchanged")),
  });
});

test("无自然分组的选文可留在正文，不插入空栏目", async () => {
  const pickOne = pick(7, "https://example.test/ungrouped", { topic: "" });
  const result = mergeSelections(heading, [pickOne]);
  assert.doesNotMatch(result.source, /^##/m);
  assert.deepEqual((await check(result.source)).topics, []);
  assert.deepEqual(mergeSelections(result.source, [pickOne]).changes, [change(7, "unchanged")]);
  assert.throws(() => mergeSelections(heading, [{ ...pickOne, topic: undefined }]), /主题/);
});

test("最后既有栏目与新栏目复用插入点时各自归属正确", () => {
  const source = heading + "\n\n## 最后已有栏\n\n" +
    entry("既有", "https://example.test/last", "既有导读。") + "\n## 开发者周刊\n\n原尾部";
  const picks = [
    pick(31, "https://example.test/new-first", { topic: "新栏目", title: "新的" }),
    pick(32, "https://example.test/previous", { topic: "最后已有栏", title: "旧栏追加" }),
  ];
  const result = mergeSelections(source, picks);
  assert.deepEqual(issueEditLayout(result.source).sections.map(section => [section.name, section.entries.map(item => item.title)]), [
    ["", []], ["最后已有栏", ["既有", "旧栏追加"]], ["新栏目", ["新的"]],
  ]);
  assert.ok(result.source.endsWith("## 开发者周刊\n\n原尾部"));
});

test("新增条目同时保存作者原话和备用导读，公开页只展示原话", async () => {
  const selection = pick(25, "https://example.test/first", {
    title: "一篇选文", intro: "单独保存的客观导读。", comment: "作者原话。\n\n[参考](https://example.test/ref)",
  });
  const result = mergeSelections(heading, [selection]);
  assert.deepEqual(result.changes, [change(25, "added")]);
  assert.match(result.source, /作者原话。[\s\S]*> 单独保存的客观导读。/);
  const $ = load((await check(result.source)).html);
  assert.equal($(".entry-comment p").length, 2);
  assert.equal($(".entry-comment a").attr("href"), "https://example.test/ref");
  assert.doesNotMatch($.root().text(), /单独保存的客观导读/);
  assert.deepEqual(mergeSelections(result.source, [selection]).changes, [change(25, "unchanged")]);
});

test("同原文只补评，保留原题、导读、主题、锚点和长评原话", async () => {
  const original = entry("原题", "https://example.test/article/?x=1&utm_medium=feed#top", "原导读不可替换。");
  const source = heading + "\n\n## 原栏\n\n" + original +
    "\n> 项目：[测试链接](https://example.test/project) — 保留它\n\n" +
    "> 备忘：有同行备忘\n\n## 其他内容\n\n后面另有手记。";
  const lastParagraph = "最后一段字很多。".repeat(180);
  const comment = [
    "我的第一段。[原始笔记](https://example.test/detail?z=2)值得一看。",
    "我的第二段保留**强调**和段落。",
    lastParagraph,
  ].join("\n\n");
  const selection = pick(25, "https://example.test/article?x=1#new", {
    title: "不可替换的输入新题", intro: "不可替换的输入新导读", topic: "不可移动的输入新栏", comment,
  });
  const before = await check(source);
  const updated = mergeSelections(source, [selection]);
  assert.deepEqual(updated.changes, [change(25, "commented")]);
  assert.equal(updated.source, source.replace("> 原导读不可替换。", comment + "\n\n> 原导读不可替换。"));
  const published = await check(updated.source);
  const $ = load(published.html);
  assert.equal($(".entry-comment > p").length, 3);
  assert.equal($(".entry-comment a").attr("href"), "https://example.test/detail?z=2");
  assert.equal($(".entry-comment > p").last().text(), lastParagraph);
  assert.equal($(".edition-entry").attr("id"), load(before.html)(".edition-entry").attr("id"));
  assert.match($(".edition-project").text(), /保留它/);
  assert.match($(".edition-memo").text(), /同行备忘/);
  assert.doesNotMatch(published.html, /原导读不可替换|输入新栏|输入新导读/);
  for (const candidate of [selection, { ...selection, comment: undefined }]) {
    assert.deepEqual(mergeSelections(updated.source, [candidate]), {
      source: updated.source, changes: [change(25, "unchanged")],
    });
  }
  const different = { ...selection, comment: "另一条评语" };
  assert.throws(() => mergeSelections(updated.source, [pick(30, "https://example.test/extra"), different]),
    /选文 25.*已有不同作者评论.*明确补改/);
  assert.doesNotMatch(updated.source, /example\.test\/extra/);
});

test("紧凑列表保持缩进、CRLF 和 Markdown 引用定义", async () => {
  const source = [
    heading, "", "## 缩进栏目", "",
    "- [甲][first]", "  > 甲原导读",
    "- [乙](https://example.test/second)", "  > 乙原导读", "",
    "[first]: https://example.test/first",
  ].join("\r\n");
  const selection = pick(25, "https://example.test/first", {
    comment: "仍是我的话。[链接](https://example.test/doc)\r\n\r\n下一段。",
  });
  const merged = mergeSelections(source, [selection]);
  assert.equal(merged.source, source.replace("  > 甲原导读",
    "\r\n  仍是我的话。[链接](https://example.test/doc)\r\n\r\n  下一段。\r\n\r\n  > 甲原导读"));
  assert.doesNotMatch(merged.source, /(?<!\r)\n/);
  assert.deepEqual((await check(merged.source)).headlines, ["甲", "乙"]);
  assert.deepEqual(mergeSelections(merged.source, [selection]).changes, [change(25, "unchanged")]);
});

test("纯文本中的冒号、反引号等按字面保存，带括号和实体串的 URL 不改目标", async () => {
  const selection = pick(25, "https://example.test/a[1](demo)?value=&quot;&ref=2#x", {
    title: "调试 \x60C++\x60？版本 [v2]：A & B",
    intro: "1. 用 \x60fetch\x60 和 [数组] 对照原文，保留 &amp; 字面量。",
    topic: "工具 # 复盘",
  });
  const merged = mergeSelections(heading, [selection]);
  const $ = load((await check(merged.source)).html);
  assert.equal($(".edition-entry h3 a").text(), selection.title);
  assert.equal($(".edition-section h2").text(), selection.topic);
  assert.equal($(".entry-intro").text().trim(), selection.intro);
  assert.equal($(".edition-entry h3 a").attr("href"), "https://example.test/a%5B1%5D(demo)?value=&quot;&ref=2#x");
  assert.equal($(".entry-intro code, .edition-entry h3 code").length, 0);
  assert.deepEqual(mergeSelections(merged.source, [selection]).changes, [change(25, "unchanged")]);
});

test("拒绝重复选择和可改变稿件结构的输入、图片、无效链接及控制字符", () => {
  const source = heading + "\n";
  const valid = pick(25, "https://example.test/a");
  assert.throws(() => mergeSelections(source, [valid, pick(26, "https://example.test/a/?UTM_x=1#ref")]), /原文链接重复/);
  assert.throws(() => mergeSelections(source, [valid, pick(25, "https://example.test/second")]), /序号重复/);
  assert.throws(() => mergeSelections(source, [pick(0, "https://example.test/a")]), /正整数/);
  assert.throws(() => mergeSelections(source, [valid, null]), /正整数/);
  const failures = [
    [{ title: "标准标题\n\n## 藏进去" }, /标题.*单行/],
    [{ title: "控\u200b制" }, /标题.*控制/],
    [{ title: "无效单独代理字符\ud800" }, /标题.*控制/],
    [{ topic: "加群交流" }, /页尾/],
    [{ topic: "[新增题](https://example.test/x)" }, /主题.*Markdown/],
    [{ title: "<a href='https://example.test/x'>示例</a>" }, /标题.*HTML/],
    [{ intro: "![外图](https://example.test/image.png)" }, /导读.*图片/],
    [{ intro: "项目：规避导读检查" }, /项目或备忘/],
    [{ url: "https://editor@example.test/" }, /原文.*HTTP/],
    [{ url: "https://example.test/a\tb" }, /原文.*HTTP/],
    [{ comment: "原话\u001b[38m" }, /评论.*控制/],
    [{ comment: "原话\u2028篡入新段" }, /评论.*控制/],
    [{ comment: "前段\n\n## 另建主题" }, /普通段落/],
    [{ comment: "前段\n\n- [另加一篇](https://example.test/new)" }, /普通段落/],
    [{ comment: "> 藏起来的备用导读" }, /普通段落/],
    [{ comment: "前段\n\n~~~js\n内容\n~~~" }, /普通段落/],
    [{ comment: "前段 ![远程图](https://example.test/x.png)" }, /图片或 HTML/],
    [{ comment: "前段 <img src='https://example.test/x.png'>" }, /图片或 HTML/],
    [{ comment: "参见 [不安全](javascript:alert%281%29)" }, /行内链接/],
    [{ comment: "参见 [本机](file:///tmp/sample)" }, /行内链接/],
    [{ comment: "参见 [相对链接](/archives)" }, /行内链接/],
    [{ comment: "参见 [格式错误](<http://>)" }, /行内链接/],
    [{ comment: "参见 [定义][note]\n\n[note]: https://example.test/ref" }, /链接定义/],
  ];
  for (const [fields, reason] of failures) {
    assert.throws(() => mergeSelections(source, [{ ...valid, ...fields }]), reason);
  }
});

test("源码边界歧义停止，围栏中的假标题不干扰正常落稿", async () => {
  const valid = pick(25, "https://example.test/article");
  const prefix = heading + "\n\n手记继续。\n\n~~~text\n## 开发工具\n- [代码内链接](https://example.test/article)\n";
  assert.throws(() => mergeSelections(prefix, [valid]), /推荐总数|Markdown 边界/);
  const source = prefix + "~~~\n\n> 非栏目引句。\n";
  const merged = mergeSelections(source, [valid]);
  assert.ok(merged.source.startsWith(source));
  assert.equal((await check(merged.source)).count, 1);

  const refs = heading + "\n\n关于旧内容。[报告]\n\n[报告]: https://example.test/old";
  assert.throws(() => mergeSelections(refs, [{ ...valid, comment: "使用隐式引用 [报告]。" }]),
    /评论结构或行内链接发生变化/);
  assert.throws(() => mergeSelections(refs, [{ ...valid, comment: "嵌入间接图片 ![报告]。" }]),
    /评论结构或行内链接发生变化/);
  assert.deepEqual(mergeSelections(source, []), { source, changes: [] });
});

test("首次补评、去重追加、明确替换和清空都保留原题、原导读与链接", async () => {
  const url = "https://example.test/journal";
  const source = [
    heading, "", "## 讨论", "", "- [要保留的标题](" + url + ")", "  > 原始备用导读。", "",
    "## 前端周刊", "", "保留旧页尾。", "",
  ].join("\r\n");
  const apply = (body, action, comment) => editDraft(body, {
    comments: [{ url: url + "?utm_campaign=f#test", action, comment }],
  });
  const first = apply(source, "append", "原话第一段。\n\n原话第二段。[材料](https://example.test/read)");
  assert.equal(first.comments[0].action, "commented");
  assert.match(first.source, /  原话第一段。\r\n\r\n  原话第二段/);
  const extra = "原话第一段。\n\n新第三段。\n\n新第三段。\n\n我保留  **强调**。";
  const appended = apply(first.source, "append", extra);
  assert.equal(appended.comments[0].action, "appended");
  assert.equal(appended.source.match(/原话第一段。/g).length, 1);
  assert.equal(appended.source.match(/新第三段。/g).length, 1);
  assert.match(appended.source, /我保留  \*\*强调\*\*。/);
  assert.equal(apply(appended.source, "append", extra).source, appended.source);
  assert.equal((await check(appended.source)).count, 1);

  const replacement = apply(appended.source, "replace", "由本人明确改写的评论。");
  assert.equal(replacement.comments[0].action, "replaced");
  assert.doesNotMatch(replacement.source, /原话第一段|新第三段|强调/);
  assert.match(replacement.source, /原始备用导读|保留旧页尾/);
  const publicReplacement = load((await check(replacement.source)).html);
  assert.equal(publicReplacement(".entry-comment").text().trim(), "由本人明确改写的评论。");
  assert.equal(publicReplacement(".entry-intro").length, 0);
  const cleared = apply(replacement.source, "clear");
  assert.equal(cleared.comments[0].action, "cleared");
  assert.match(cleared.source, /要保留的标题|保留旧页尾/);
  const publicRestored = load((await check(cleared.source)).html);
  assert.equal(publicRestored(".entry-comment").length, 0);
  assert.equal(publicRestored(".entry-intro").text().trim(), "原始备用导读。");
  assert.deepEqual(apply(cleared.source, "clear").comments, [{ url, action: "unchanged" }]);
  assert.throws(() => apply(first.source, "replace", ""), /作者原话/);
  assert.throws(() => apply(first.source, "clear", "误删后补入"), /清空不得携带/);
  assert.throws(() => apply(first.source, undefined, "未经明确操作"), /须明确/);
});

test("整期归类保留手记、封面、尾部，并迁移选文的原始 Markdown 区块", async () => {
  const intro = "[![合成封面](/img/bing/20270104.png)](https://www.bing.com/search?q=x)\n\n摄影：合成来源\n\n";
  const lead = "未分组的夜间手记。\n\n> 独立引用。\n\n";
  const a = "- [第一项](https://example.test/a)\n\n保留段一。\n\n保留段二。\n\n> 第一项的客观导读。\n";
  const b = "- [第二项][b-ref]\n  > 第二项的客观导读。\n";
  const c = "- [第三项](https://example.test/c)\n\n> 第三项的客观导读。\n";
  const refs = "[b-ref]: https://example.test/b\n\n";
  const footer = "## 加群交流\n\n页尾不能变。\n";
  const source = heading + "\n\n" + intro + lead + "## 工具实践\n\n" + a +
    "\n## 工具方法\n\n" + b + "\n## 独立手记\n\n~~~~txt\n这里是手记，不归类。\n~~~~\n\n" +
    c + "\n" + refs + footer;
  const grouping = [
    { url: "https://example.test/a", topic: "合并工具" },
    { url: "https://example.test/b?utm_source=new", topic: "合并工具" },
    { url: "https://example.test/c", topic: "" },
  ];
  const result = editDraft(source, { grouping });
  assert.equal(result.moved, 3);
  assert.deepEqual(result.removedTopics, ["工具实践", "工具方法"]);
  assert.ok(result.source.startsWith(heading + "\n\n" + intro + lead));
  assert.ok(result.source.endsWith(footer));
  for (const raw of [a, b, c, refs]) assert(result.source.includes(raw));
  assert.match(result.source, /## 独立手记\n\n~~~~txt\n这里是手记，不归类。\n~~~~/);
  const rendered = await check(result.source);
  assert.deepEqual(rendered.headlines, ["第三项", "第一项", "第二项"]);
  assert.deepEqual(rendered.topics, ["独立手记", "合并工具"]);
  assert.equal(editDraft(result.source, { grouping }).source, result.source);
  assert.throws(() => editDraft(source, { grouping: grouping.slice(1) }), /涵盖当期/);
  assert.throws(() => editDraft(source, { grouping: [grouping[0], grouping[0], ...grouping.slice(2)] }), /未知或重复/);

  const pure = heading + "\n\n## 手记\n\n这是一篇独立手记。\n";
  assert.equal(editDraft(pure, { grouping: [] }).source, pure);
});
