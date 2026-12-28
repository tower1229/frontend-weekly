# 开发者周刊（Astro 升级版）全链路验收清单

> 对应升级计划：[astro-upgrade-plan.md](file:///c:/Workspace/tower1229/frontend-weekly/docs/astro-upgrade-plan.md)
> 原则：**缺证据不得勾选**。合并前须完成 A–H 全部项目；正式上线时完成 I 项双域切换验收。

---

## A. 品牌 VI 与视觉设计保真度

- [ ] **Light / Dark 双主题色板精确还原**：核对 `src/styles/tokens.css` 颜色值与定稿 VI（Light `#e4e6e9`/`#f4f5f6`/`#d9dde2`/`#121417`/`#e03c00`/`#0b6e6d`；Dark `#101215`/`#171a1f`/`#1f232a`/`#090a0c`/`#f1f3f5`/`#ff5a1f`/`#2dd4bf`）一致。
  - 核查方式：检查 `tokens.css` + 浏览器实测明暗双主题截图对比定稿画板。
- [ ] **Logo B（Focus Reticle）与 Favicon**：顶栏 Logo 与 `public/favicon.svg` 均为 4 开放细直角对焦框 + 居中 `10×10 rx=2` 信号橙方块，明暗主题均清晰可辨。
  - 核查方式：浏览器检查顶栏 SVG 与标签页图标。
- [ ] **纯直线 1px 网格与零冗余装饰**：主容器为单张 `surface-plate` 置于 `surface-aluminum` 之上，顶部 `2px` 主标尺 + 全幅 `1px` 直线切割；**零**嵌套浮动卡片、**零**卡片阴影、**零**大圆角（`>= 8px` / 胶囊形）。
  - 核查方式：全页 CSS 审查 + 桌面/移动浏览器目视检查。
- [ ] **控件柔化圆角规范**：仅按钮、输入框、搜索触发器、`⌘K` 弹窗使用 `4px`（`--radius-keycap`）与柔和边框；标签/期号徽章使用 `3px`（`--radius-chip`）。
  - 核查方式：DevTools 计算样式抽检按钮、输入框、标签与弹窗。
- [ ] **字体栈与正文可读性**：展示标题 `Space Grotesk` + `Noto Sans SC`、正文 `Inter` + `Noto Sans SC`（正文宽 `680px`、行高 `1.8`）、数据/代码 `JetBrains Mono`。
  - 核查方式：DevTools Computed Styles 抽检标题、正文、期号与代码块。
- [ ] **响应式与 375px 移动端零溢出**：在桌面（1440px）、平板（768px）、手机（375px）视口下无横向滚动条、无文字截断或元素重叠。
  - 核查方式：浏览器三视口逐页验收（首页、期刊页、归档页、常青页），对照 `Mobile.dc.html`。
- [ ] **5 张定稿设计稿逐页对照**：首页、期刊页、期刊多形态页、归档页、移动端与 Open Artifacts 定稿画板（`art_0my730htb53f8e5c34651b1ca`）整体视觉气质与布局一致。
  - 核查方式：本地预览 `yarn dev` / `dist/` 逐页并排核对。

---

## B. 导航、首页与核心交互

- [ ] **5 个一级常青导航永远可见且永不折叠**（桌面端全部位于一级顶栏）：
  1. `历史归档` → `/archive.html`
  2. `英文文档阅读套装` → `/tools.html`
  3. `0元建站方案` → `/program.html`
  4. `前端博客 ↗` → `https://refined-x.com/`（外链 `target="_blank" rel="noopener noreferrer"`）
  5. `在线绘制架构图 ↗` → `https://www.processon.com/i/5a570b3be4b05a8ff2f93201`（外链属性同上）
  - 核查方式：浏览器检查顶栏 DOM、链接地址与点击跳转行为。
- [ ] **首页精准文案与零冗余模块**：
  - 核心 Slogan 严格为 **`送给开发者的每周一小时阅读清单`**；
  - 无自我描述型元文案；
  - 无与主导航重复的「个人手记 / 常青指南 / 历史归档」独立板块。
  - 核查方式：审查 `index.astro` 渲染结果。
- [ ] **首页版面充实**：最新一期 Hero + 近期 6 期 3×2 纯直线网格 + 底部归档入口与精简页脚（含备案号 `鲁 ICP 备 17013688 号-2`）。
  - 核查方式：浏览器 1440px 视口检视首屏与整页结构。
- [ ] **⌘K Command Palette 居中搜索弹窗（Pagefind）**：
  - 点击 `⌘K SEARCH` 或按 `⌘K` / `Ctrl+K` 弹出居中浮层（禁止顶栏内联展开搜索条）；
  - 支持 `Esc` 关闭、点击遮罩关闭、上下键切换结果、回车跳转；
  - 中文关键词与英文技术词均可检索命中历史期与新期。
  - 核查方式：在构建后预览站点实测快捷键、鼠标交互及中英文搜索用例。
- [ ] **明暗主题切换无闪烁（No FOUC）**：切换后持久化到 `localStorage`，刷新页面不出现白屏闪黑或黑屏闪白，且尊重系统 `prefers-color-scheme` 初始值。
  - 核查方式：Light/Dark 切换并硬刷新多次观察。
- [ ] **顶栏 RSS 入口有效**：点击直接指向 `/rss.xml` 且返回合法 XML。
  - 核查方式：浏览器点击校验。

---

## C. 期刊页 6 种灵活内容形态与历史兼容

- [ ] **形态 1 — 个人短篇手记**：`## 标题` + 散文段落排版舒展、段落节奏清晰。
- [ ] **形态 2 — 带个人点评的推荐阅读**：`- [标题](url)` + `> 客观导读` + 普通段落个人点评，客观导读与个人观点视觉层次分明，无“这周读完想聊两句的文章”等口语化标题。
- [ ] **形态 3 — 纯粹阅读清单**：`- [标题](url)` + `> 客观导读` 紧凑排列，外链可点击且附域名信息。
- [ ] **形态 4 — 项目 / 硬件信息条**：`> 项目：[名称](url) — 说明` 正确渲染为精密仪器风信息条。
- [ ] **形态 5 — 代码片段与随手备忘**：代码块带顶部语言栏与 `4px` 一键 Copy 按钮（点击有已复制反馈）；`> 备忘：...` 正确呈现为备忘条。
- [ ] **形态 6 — 极简一期自适应**：全文 `< 2` 个二级标题时自动隐藏右侧 TOC，正文 680px 单栏居中；`>= 2` 个二级标题时正常显示右侧目录与高亮联动。
- [ ] **示范期验证（`2027/phase-1.md`）**：包含多形态组合且渲染符合设计预期。
- [ ] **180+ 历史期无损兼容（2018–2026）**：全量历史期零报错构建，抽检早期（2018/2020）、中期（2022/2024）与近期（2026）期刊，正文、外链、必应封面头图与必应来源链接均正常。
  - 核查方式：`yarn build` + 浏览器抽检各形态样例与 5–10 篇跨年份历史期。

---

## D. 归档页与常青专题页

- [ ] **归档页 `/archive.html`**：纯年份时间线（2018–2027 倒序）+ 轻量主题标签过滤功能正常，无独立「个人手记」一级导航或独立 Tab。
  - 核查方式：浏览器打开 `/archive.html`，测试年份定位、标签筛选与重置。
- [ ] **常青页 `/tools.html` 与 `/program.html`**：正文内容完整无缺失、代码与链接正常，复用同一套 VI 排版与顶底栏。
  - 核查方式：浏览器逐页检查渲染效果与外链。

---

## E. SEO 资产继承与机器可读输出

- [ ] **100% 历史 URL 零丢失校验**：对比升级前 VitePress 产物全量 `.html` 清单与升级后 Astro `dist/` 清单，历史 URL 缺失数为 `0`（无意外目录化 `/index.html` 偏移）。
  - 核查方式：运行脚本比对构建前基线清单与 `dist/` 全量路径集合。
- [ ] **历史 VuePress 锚点保活**：`program.html`、`2020/phase-6.html`、`2024/phase-3.html` 的历史锚点 ID 全部存在且可定位跳转。
  - 核查方式：`scripts/weekly-smoke.mjs` 断言 + 浏览器带 `#hash` 访问核验。
- [ ] **历年入口路由兼容**：`2018`–`2024` 等历史年份入口路由均可正常访问（无 404）。
  - 核查方式：检查 `dist/` 对应年份入口文件并访问验证。
- [ ] **逐页 Meta / Canonical / OpenGraph**：首页、期刊页、归档页、常青页均有准确且不重复的 `<title>`、`<meta name="description">`、`<link rel="canonical">` 与 OG 标签（含封面图）。
  - 核查方式：检查构建后 HTML 源码与 `scripts/weekly-smoke.mjs`。
- [ ] **结构化数据（JSON-LD）**：
  - `WebSite` JSON-LD 显式包含 `alternateName: ["前端周刊", "frontend-weekly"]`；
  - 期刊页包含合法 `Article` JSON-LD。
  - 核查方式：解析构建后 HTML 中的 `application/ld+json` 脚本块。
- [ ] **机器可读端点齐全有效**：
  - `/rss.xml`（合法 RSS 2.0 XML，包含近期条目与正确链接）
  - `/sitemap.xml`（全量已发布页面，不含 `docs/` 与草稿）
  - `/robots.txt`（声明 Sitemap，允许正常抓取）
  - `/llms.txt`（清晰列出站点简介、常青页与近期周刊索引）
  - 核查方式：检查 `dist/` 输出文件并由 `weekly-smoke.mjs` 自动校验。
- [ ] **百度统计脚本已保留**：`BaseLayout.astro` 正确异步注入 `https://hm.baidu.com/hm.js?2de20984d875f33eca1256139bdead79`，构建后页面源码可见且控制台无报错。
  - 核查方式：检查 `BaseLayout.astro` 与构建后 HTML 源码，浏览器确认无控制台报错。

---

## F. `dots` 投稿流程与自动发刊规则

- [ ] **`AGENTS.md` 新规已完整落盘**：
  - 明确 3 种自然投稿输入（仅链接 / 链接+想法 / 手记素材）与追评追加规则；
  - 明确硬红线（严禁编造作者观点、严禁 AI 腔改写作者原话、严禁强行凑固定栏目）；
  - 明确「只要不喊停就自动发」与 `hold: true` 喊停/解除机制；
  - 明确删除「满 7 篇才发」和「两默认栏目」旧约束。
  - 核查方式：通读更新后的 `AGENTS.md`。
- [ ] **`hold: true` 喊停机制有效**：当期草稿含 `hold: true` 时，`check-issue.mjs` 与 `weekly-monday.py` 正确阻止发刊且给出明确原因。
  - 核查方式：单元测试用例 + 本地 `check-issue.mjs` 实测。
- [ ] **无 7 篇门槛且拦截空白骨架**：
  - 仅 1 条带导读链接或 1 段 ≥ 60 非空白字符短篇正文（无 `hold: true`）即可通过发布检查；
  - 空白骨架草稿（仅标题/封面/页尾）被正确拦截。
  - 核查方式：`scripts/test-weekly-monday.py` 与 `scripts/check-issue.mjs` 实测。

---

## G. 构建产物、安全隔离与代码质量

- [ ] **旧技术栈彻底清除**：`package.json` 无 `vitepress` 依赖；`.vitepress/`、`docs/.vuepress/`、`scripts/weekly-bundles.mjs` 已完全删除。
  - 核查方式：`git status` + 目录检查 + 搜索仓库无残留 VitePress 引用。
- [ ] **运维文档与私有目录绝对隔离**：`docs/astro-upgrade-plan.md`、`docs/acceptance-checklist.md`、`docs/weekly-production.md`、`AGENTS.md`、`README.md`、`.local-secrets/`、`.weekly-local/` **均不出现**在 `dist/` 与发布压缩包中。
  - 核查方式：全量扫描 `dist/` 与测试生成的发布 zip。
- [ ] **构建与类型检查零报错**：`yarn build`（含 Pagefind 索引）、Astro/TypeScript 类型检查（`astro check` / `tsc --noEmit`）全部 0 错通过，无 `enum`、无未说明的 `any`。
  - 核查方式：运行命令并核对退出码为 `0`。
- [ ] **`$oss-release-review` 质量门禁通过**：提交前按 `gate-and-fix` 完成代码质量、边界与安全核验，清理本次任务独占的临时文件（`$task-disk`）。
  - 核查方式：完成评审记录且无未解决阻塞项。

---

## H. 发布脚本、阿里云 v3 与 8 套自动化测试

- [ ] **构建与检查脚本全部升级**：`build-weekly.mjs`、`check-issue.mjs`、`weekly-edge.mjs`、`weekly-edge-candidate.mjs`、`weekly-smoke.mjs`、`weekly-monday.py`、`weekly-actions.py`、`weekly-publish.py` 全部适配 Astro 与 v3 协议。
- [ ] **阿里云接收器升级至 v3**：`deploy/aliyun/direct.php.in`、`deploy/aliyun/direct.py` 切换至 `/weekly-release-intake-v3.php`（`weekly-direct-v3`），放行 Astro/Pagefind/RSS/llms.txt/robots.txt，单包上限 ~2500，保留同密钥 RSA 验签与 SHA-256 清单核验。
- [ ] **不可变保护验证通过**：历史已发布 `.html` 不可变拦截、`deploy/aliyun/legacy-phase4-baseline.json` 历史 `img/` 保护、以及 v2→v3 清理旧 `assets/*` 与 `hashmap.json` 逻辑均有自动化测试覆盖。
- [ ] **GitHub Workflows 升级完成**：`.github/workflows/deploy.yml` 与 `.github/workflows/weekly-publish.yml` 切换为 Astro 构建、测试与发布流程，无遗留 VitePress 命令。
- [ ] **8 套自动化测试全部通过**：
  - [ ] `scripts/test-weekly-edge.mjs`
  - [ ] `scripts/test-weekly-parallel.mjs`
  - [ ] `scripts/test-weekly-pipeline.mjs`
  - [ ] `scripts/test-weekly-monday.py`
  - [ ] `scripts/test-weekly-publish.py`
  - [ ] `scripts/test-weekly-actions.py`
  - [ ] `deploy/aliyun/test-direct.py`
  - [ ] `deploy/aliyun/test-aliyun-ingress.php`

---

## I. 线上 v2 → v3 切换与双域最终验收（Cutover）

- [ ] **阿里云已部署 `weekly-release-intake-v3.php`**：远端探活与验签就绪。
- [ ] **合入 `dev` 后 CI 与 EdgeOne 同提交核验通过**：EdgeOne 构建提交哈希与待发提交一致，新旧静态媒体资源可正常访问。
- [ ] **执行 `python3 -B scripts/weekly-publish.py` 正式推送成功**：RSA 签名覆盖上传成功，旧 VitePress `assets/*` 与 `hashmap.json` 已从线上清理。
- [ ] **双域读回全部通过**：
  - `https://frontend-weekly.com` 首页、当期、归档页、常青页、历史期抽检、`⌘K` 搜索、`/rss.xml`、`/robots.txt`、`/llms.txt` 全部正常；
  - `https://www.frontend-weekly.com` 同步读回一致。
- [ ] **下线旧 `weekly-release-intake-v2.php`**：双域稳定后移除旧接收器，避免遗留旧攻击面。
- [ ] **下期草稿与定时任务核验**：确认发布脚本仅向 `origin/dev` 推送了下一期简洁空白草稿，且周一自动发布流程无重复发包或异常报错。
