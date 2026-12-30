import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { load } from "cheerio";
import { attribution, description, draft, entry, imageDirectory, link, recommendations, releaseDate, submissionFixture, title } from "./issue-fixtures.mjs";

const { root, inspect } = await submissionFixture();

test("命令行以登记与核稿结果为准，独立核对候选构建", async () => {
  const legacyKey = "2026/phase-6";
  const key = "2027/phase-1";
  const href = "/" + key + ".html";
  const url = "https://frontend-weekly.com" + href;
  const manifest = join(root, "content/editions.json");
  const legacy = { key: legacyKey, legacy: true };
  const current = { key, date: releaseDate };
  const script = join(root, "scripts/check-issue.mjs");
  const source = draft("## 一个主题\n\n" + entry("唯一选文", "one", "隐藏导读", "公开短评") + "\n\n" + recommendations(6));
  const dist = join(root, "candidate");
  const originalCover = join(imageDirectory, "20270104.png");

  await Promise.all(["scripts", "2026", "2027", "content", "candidate/2027", "candidate/img/bing", "candidate/pagefind/0123456789abcdef"]
    .map(path => mkdir(join(root, path), { recursive: true })));
  const nodeModules = fileURLToPath(new URL("../node_modules/", import.meta.url));
  await Promise.all([
    symlink(nodeModules, join(root, "node_modules"), "dir"),
    ...["check-issue.mjs", "editions.mjs", "issue-input.mjs", "issue-content.mjs", "weekly-policy.json"]
      .map(name => copyFile(new URL(name, import.meta.url), join(root, "scripts", name))),
    copyFile(new URL("../content/legacy-media.json", import.meta.url), join(root, "content/legacy-media.json")),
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
  assert.equal(run(0, key, "--date", releaseDate).count, 7);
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
  const $rss = load(rss, { xml: true });
  const $rssBody = load($rss('item').children().filter((_, node) => node.name === "content:encoded").text(), null, false);
  assert.equal($rssBody('.entry-comment[role="group"][aria-label="作者评论"]').text().trim(), "公开短评");
  assert.doesNotMatch($rssBody.root().text(), /作者评论|隐藏导读/);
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

test("七篇才核封面，评论、备忘、手记和页尾不改变门槛", async () => {
  for (const count of [0, 1, 6, 7, 8]) {
    const articles = recommendations(count).replace("> ", "作者的长评。".repeat(25) + "\n\n> ");
    const body = ["手记".repeat(60), "> 备忘：复验", articles, "## 加群交流", entry("页尾")].join("\n\n");
    const result = await inspect(draft(body));
    assert.equal(result.count, count);
    assert.equal(result.status, count >= 7 ? "ready" : "deferred");
    const missing = await inspect(draft(body, { cover: "" }));
    assert.equal(missing.status, count >= 7 ? "error" : "deferred");
    const held = await inspect(draft(body, { cover: "", frontmatter: "---\nhold: true\n---" }));
    assert.equal(held.status, "deferred");
    assert.match(held.reason, /hold/);
  }
  const repeated = recommendations(6) + "\n\n" + entry("同一篇", "article-1/?utm_source=x#part");
  assert.equal((await inspect(draft(repeated))).status, "error");
  const preview = await inspect(draft(recommendations(1)), { preview: true });
  assert.equal(preview.status, "deferred");
  assert.equal(preview.cover.credit, attribution);
});
