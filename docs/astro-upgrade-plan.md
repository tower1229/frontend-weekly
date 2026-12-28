# 开发者周刊（frontend-weekly.com）Astro 一次性彻底升级计划

> 本文档为 `frontend-weekly` 升级为「开发者周刊」的完整实施方案与施工基准，覆盖视觉设计、Astro 架构、灵活内容形态、SEO 资产继承、`dots` 投稿与自动发刊流程、构建与阿里云 v3 发布链路及线上切换手册。
> 本文件属于仓库运维/规划文档，**不得**进入 Astro 站点构建产物或线上发布包。

---

## 0. 升级目标与已定约束（Settled Constraints）

1. **域名与备案不变**
   - 保持 `frontend-weekly.com`、`www.frontend-weekly.com`、`static.frontend-weekly.com` 不变，保留 ICP 备案号 `鲁 ICP 备 17013688 号-2`，零备案风险、零域名迁移 SEO 损失。
2. **品牌与内容定位**
   - 从垂直的「前端周刊」升级为面向软硬件与 AI 全栈开发者的**「开发者周刊」**，承载每周阅读清单、个人短篇手记与随手点评。
   - 首页核心 Slogan 锁定为：**`送给开发者的每周一小时阅读清单`**。
   - 不写自我描述型元文案（如“不设固定栏目，不凑固定篇数，自 2018 年演进而来……”）。
3. **一次性彻底重构原则**
   - 彻底移除 VitePress、`.vitepress/`、`docs/.vuepress/`、`scripts/weekly-bundles.mjs`，直接切换至 Astro + Pagefind + 阿里云 v3 接收器，不保留过渡兼容层或历史包袱。
4. **已定稿设计基准（Open Artifacts）**
   - **VI 视觉识别系统**：`C:\Users\shixiong\OpenArtifacts\artifacts\开发者周刊-vi-视觉识别系统`（Artifact ID: `art_0my75p4302366d00bcbddde32`）
     - 方向：Direction A（Precision Instrument · 精密仪器）
     - 标志：Logo B（Focus Reticle · 开放微角对焦框）
     - 排版原则：纯直线 1px 网格切割、零卡片阴影、零嵌套圆角卡片；仅控件柔化 `4px` 圆角（`--radius-keycap`），标签/期号徽章 `3px`（`--radius-chip`）。
   - **5 页定稿网站设计**：`C:\Users\shixiong\OpenArtifacts\artifacts\开发者周刊-astro-改版设计`（Artifact ID: `art_0my730htb53f8e5c34651b1ca`）
     - 包含 `Main.dc.html`、`Issue.dc.html`、`IssueVariants.dc.html`、`Archive.dc.html`、`Mobile.dc.html` 5 张已验收画板。
5. **产品与信息架构硬约束**
   - **5 个一级导航常青位永远可见、永不折叠收起**（均为重要常青入口/广告位）：
     1. `历史归档` → `/archive.html`
     2. `英文文档阅读套装` → `/tools.html`
     3. `0元建站方案` → `/program.html`
     4. `前端博客 ↗` → `https://refined-x.com/`
     5. `在线绘制架构图 ↗` → `https://www.processon.com/i/5a570b3be4b05a8ff2f93201`
     - 导航右侧固定配 `⌘K SEARCH`、`RSS` 与明暗主题切换。
   - **首页结构**：最新一期 Hero + 近期 6 期 3×2 纯直线网格 + 底部归档入口与精简页脚；不设与主导航重复的「个人手记」「常青指南」「历史归档」首页区块。
   - **归档页结构**：`/archive.html` 为纯年份时间线（2018–2027）+ 轻量主题标签过滤；不单设「个人手记」一级导航或独立 Tab。
   - **站内搜索**：居中浮层 `⌘K` Command Palette 模态框（基于 Pagefind），禁止顶栏内联展开搜索条。
6. **统计脚本保留**
   - 在 `BaseLayout.astro` 中保留原百度统计脚本（`https://hm.baidu.com/hm.js?2de20984d875f33eca1256139bdead79`），按原逻辑异步注入。

---

## 1. 视觉规范（VI Token）与 Astro 前端架构

### 1.1 VI Token 规范

- **Light 主题色板**
  - Aluminum Ground（底板）：`#e4e6e9`
  - Bright Plate（主面板）：`#f4f5f6`
  - Recessed Surface（凹槽/代码块）：`#d9dde2`
  - Titanium / Ink（主文字）：`#121417`
  - Signal Orange（主强调/焦标）：`#e03c00`
  - Oscilloscope Teal（次强调/技术标）：`#0b6e6d`
- **Dark 主题色板**
  - Ground：`#101215`
  - Plate：`#171a1f`
  - Elevated / Recessed：`#1f232a` / `#090a0c`
  - Ink：`#f1f3f5`
  - Signal Orange：`#ff5a1f`
  - Oscilloscope Teal：`#2dd4bf`
- **字体与版式**
  - 展示标题：`Space Grotesk`, `Noto Sans SC`, sans-serif
  - 正文阅读：`Inter`, `Noto Sans SC`, sans-serif（正文容器最大宽 `680px`，行高 `1.8`）
  - 等宽数据/代码：`JetBrains Mono`, monospace（期号、日期、域名、代码块、`⌘K` 按键标识）
- **几何与分割**
  - 整体为单张置于 Aluminum Ground 上的 `surface-plate`，顶部 `2px` 强标尺（`rule-strong`），内部全幅 `1px` 直线分割（`rule-subtle`）。
  - **禁止**嵌套浮动卡片、卡片阴影、大圆角（`>= 8px` 或胶囊形 `999px`）。
  - 仅交互控件（按钮、输入框、搜索触发器、`⌘K` 弹窗）使用 `--radius-keycap: 4px` 与柔和边框 `--rule-control`；标签与期号徽章使用 `--radius-chip: 3px`。
- **Logo B（Focus Reticle）与 Favicon**
  - 4 个开放式细直角对焦角框，中心为 `10×10`、`rx=2` 的 Signal Orange 对焦方块；同步导出为 `public/favicon.svg` 及内联 SVG 组件。

### 1.2 Astro 配置与目录结构

- **核心配置（`astro.config.mjs`）**
  - `site: 'https://frontend-weekly.com'`
  - `output: 'static'`
  - `build: { format: 'file' }`
  - `trailingSlash: 'never'`
  - 目标：确保 2018–2027 全部 `/{year}/{slug}.html`、`/tools.html`、`/program.html` 与现网 URL **字节级一致**。
- **规划目录结构**
  ```text
  astro.config.mjs
  public/
    favicon.svg
    img/                    # 保留原有全部历史图片与 bing 封面，不可变保护
  src/
    styles/
      tokens.css            # Light/Dark VI token、字体、圆角与标尺变量
      global.css            # 纯直线网格、排版、6 种内容形态样式、响应式
    layouts/
      BaseLayout.astro      # HTML 骨架、防闪烁主题初始化、SEO/OG/JSON-LD、Header/Footer、⌘K 弹窗
    components/
      Logo.astro            # Logo B Focus Reticle SVG
      Header.astro          # 5 个常青一级导航 + ⌘K + RSS + 主题切换 + 移动端抽屉
      Footer.astro          # 精简页脚 + ICP 备案号
      CommandPalette.astro  # 居中浮层 ⌘K 搜索弹窗（接入 Pagefind）
      IssueCard.astro       # 首页 Hero / 近期网格条目
      IssueToc.astro        # 右侧目录（< 2 个 H2 时自动隐藏）
      ThemeToggle.astro     # 明暗切换与 localStorage 持久化
    lib/
      issues.ts             # 显式扫描年份目录（2018..YYYY），过滤草稿，解析期号/封面/摘要/标签
      markdown.ts           # Markdown 渲染、历史 VuePress 锚点兼容、6 种内容块增强
      seo.ts                # 逐页 title/description/canonical/OG/WebSite & Article JSON-LD
    pages/
      index.astro           # 首页（最新一期 Hero + 近期 6 期 3×2 纯直线网格）
      archive.astro         # /archive.html 纯年份时间线 + 轻量标签过滤
      tools.astro           # /tools.html 英文文档阅读套装
      program.astro         # /program.html 0元建站方案（保留全部历史锚点）
      [year]/
        index.astro         # 历年入口路由兼容（2018–2024 等）
        [slug].astro        # /{year}/{slug}.html 期刊正文页
      rss.xml.ts            # /rss.xml 全站订阅源
      robots.txt.ts         # /robots.txt
      llms.txt.ts           # /llms.txt 面向 AI 检索的周刊索引
  ```
- **严格隔离规则**
  - `src/lib/issues.ts` 仅读取年份目录 `^\d{4}$` 下已发布期（排除 `hold: true` 或空白未发草稿）以及根目录 `tools.md`、`program.md`。
  - `docs/*.md`、`AGENTS.md`、`README.md`、`.local-secrets/`、`.weekly-local/` **绝不**进入 `dist/` 与任何发布归档。

---

## 2. 灵活内容结构（6 种原生 Markdown 渲染形态）

彻底取消固定「技术实践 / 行业周边」栏目限制与不专业口语化标题，不引入任何自定义 MDX/Vue 组件语法，完全基于原生 Markdown 渲染以下 6 种结构（可在同一期内任意组合）：

| 形态 | Markdown 写法约定 | 渲染设计 |
| :--- | :--- | :--- |
| 1. 个人短篇手记 | `## 标题` + 连续散文段落 | 标准 680px 精致阅读排版，首段间距清晰，支持插图与引用 |
| 2. 带个人点评的推荐阅读 | `- [标题](url)` + `> 客观导读` + 普通段落（作者点评） | 条目区隔清晰：`>` 呈现客观提炼，下方正文段落以清晰视觉层次呈现作者个人观点 |
| 3. 纯粹阅读清单 | `- [标题](url)` + `> 客观导读` | 紧凑高信息密度列表，附外链域名等宽标签 |
| 4. 项目 / 硬件信息条 | `> 项目：[名称](url) — 一句话说明` | 自动识别为精密仪器风格信息条（单行/双行直线边框 + Teal 标识） |
| 5. 代码片段与随手备忘 | 三反引号代码块；`> 备忘：...` | 代码块带顶部语言栏 + `4px` Copy 按钮；备忘块带等宽前缀标尺 |
| 6. 极简一期 | 全文 `< 2` 个二级标题（`##`） | 自动隐藏右侧 TOC，正文以 680px 单栏居中呈现，不留空白右栏 |

- **历史期兼容**：2018–2026 共 180+ 历史期 Markdown 文件保持原文零改动，经扫码确认不含 VuePress/VitePress 专有语法，全部无损渲染。

---

## 3. SEO 继承与历史锚点保护

1. **全量历史 URL 100% 零丢失**
   - 切换前导出当前 VitePress 产物全量 `.html` URL 清单；Astro 构建完成后做全量集合 diff，确保每一个现网 URL 均有精确对应的 `.html` 输出。
2. **历史 VuePress 锚点保活**
   - 显式保留并测试历史高权重锚点：`program.md`、`2020/phase-6.md`、`2024/phase-3.md` 中的自定义/旧版 slug 锚点，以及历年入口路由（`2018`–`2024`）。
3. **结构化数据与机器可读端点**
   - 逐页输出 `title`、`description`、`canonical`、OpenGraph meta。
   - `WebSite` JSON-LD 显式保留 `alternateName: ["前端周刊", "frontend-weekly"]`，平滑承接原品牌词搜索流量。
   - 期刊正文页输出 `Article` JSON-LD（含标题、发布日期、封面图、作者与 canonical URL）。
   - 新增 `/rss.xml`、`/robots.txt`、`/llms.txt`、全量 `sitemap.xml`（排除 `docs/` 与未发布草稿）。
4. **站内搜索（Pagefind + ⌘K）**
   - 构建阶段由 `pagefind --site dist` 生成静态分片索引 `/pagefind/*`。
   - 前端提供居中浮层 `⌘K` Command Palette，支持快捷键 `⌘K` / `Ctrl+K` 唤起、`Esc` 关闭、上下方向键与回车跳转，原生支持中文分词检索。

---

## 4. `dots` 投稿流程与自动发刊规则升级

### 4.1 自动发刊核心规则：**「只要不喊停就自动发」**

- 北京时间每周一由定时任务触发检查当前最新未发布草稿：
  - **放行条件**：草稿包含实质内容（非空白骨架，即满足至少 1 条带导读的阅读链接 **或** 至少 60 个非空白字符的短篇正文），**且** Frontmatter 未设置 `hold: true`。
  - **拦截条件**：草稿仍为空白骨架，或 Frontmatter 显式包含 `hold: true`（喊停）。
  - 彻底取消「凑满 7 篇才发」与「必须包含技术实践/行业周边两默认栏目」的旧限制。
  - 若需暂缓发刊，只需在当期 Frontmatter 写入 `hold: true`；准备好后移除该字段或设为 `false` 即可在下一个周一（或手动触发）发出。

### 4.2 `AGENTS.md`（`dots` 收稿规范）升级要点

1. **3 种自然投稿输入模式**
   - **仅发链接**：`dots` 阅读原文后，仅提炼客观中文导读（`>` 引用块），不强加个人观点。
   - **链接 + 个人想法**：拆分为 `>` 客观导读 + 下方普通段落作者点评；作者点评保持原汁原味，仅做轻量错别字/标点顺滑。
   - **手记 / 项目素材**：按第一人称短篇手记（`## 标题` + 散文）整理，项目链接使用 `> 项目：[名称](url) — 说明` 信息条。
2. **追评追加机制**
   - 支持对当期已入稿的任意条目追加个人点评，直接附在该条目 `>` 导读下方，不重复新建条目。
3. **创作硬红线**
   - 严禁编造作者未表达的观点或经历。
   - 严禁把作者口语/真实点评改写成空洞的 AI 腔。
   - 严禁为了凑数或归类强行塞入「技术实践 / 行业周边」等僵化栏目。
4. **提交规范保持不变**
   - 仍在 `dev` 分支入稿并普通推送 `origin/dev`，核对远端正文后再报同步完成；禁止强推与越权合并 `master`。

---

## 5. 构建、EdgeOne 与阿里云 v3 发布链路一次性升级

### 5.1 依赖与旧资产清理

- **移除**：`vitepress` 及其关联插件、`.vitepress/`、`docs/.vuepress/`、`scripts/weekly-bundles.mjs`。
- **新增**：`astro`、`@astrojs/rss`、`@astrojs/sitemap`、`pagefind`（及必要的 remark/rehype 插件与 TypeScript 严格校验）。
- **脚本入口统一**：保留 `yarn dev`、`yarn build`、`yarn test` 等统一命令，锁文件保持一致。

### 5.2 构建与发布脚本全量升级

| 文件 | 升级要点 |
| :--- | :--- |
| `scripts/build-weekly.mjs` | 执行 Astro 静态构建 + `pagefind --site dist` + 生成 `weekly-edge-manifest.json`；硬断言排除 `docs/`、`AGENTS.md` 与私有目录 |
| `scripts/check-issue.mjs` | 改为校验「非空白实质内容 + 未设 `hold: true`」；`--built` 模式核验 Astro 产物（封面、SEO meta、JSON-LD、Pagefind 索引、归档与 RSS） |
| `scripts/weekly-edge.mjs` | 适配 `dist/` 结构与 `/_astro/*`、`/pagefind/*`；保留 `img/` 媒体不可变保护与 `docs/*.html` 禁出校验 |
| `scripts/weekly-edge-candidate.mjs` | 适配 Astro 构建产物与新 manifest 字段 |
| `scripts/weekly-smoke.mjs` | 校验首页、当期、归档页、常青页、历史锚点、RSS、robots.txt、llms.txt、Pagefind 索引与 JSON-LD |
| `scripts/weekly-monday.py` | 适配「非空白 + 非 `hold: true`」自动发刊判定；排除 `docs/*.md` 干扰工作区洁净检查 |
| `scripts/weekly-actions.py` | 更新输入与产物校验，支持 Astro 路径与 `docs/` 排除 |
| `scripts/weekly-publish.py` | 对接阿里云 v3 接收器（`/weekly-release-intake-v3.php`），保留 EdgeOne 同提交前置核验与双域读回验证；成功后向 `dev` 推送下期简洁空白草稿 |

### 5.3 阿里云接收器 v2 → v3 一次性升级

- 涉及文件：`deploy/aliyun/direct.php.in`、`deploy/aliyun/direct.py`、`deploy/aliyun/aliyun-ingress.php`。
- 协议版本升级为 **`weekly-direct-v3`**，入口路径为 **`/weekly-release-intake-v3.php`**。
- **移除 VitePress 特征强校验**：不再要求 `hashmap.json`、`assets/app.*`、`@localSearchIndexroot`、`.lean.js`。
- **新增 Astro 白名单放行**：允许 `/archive.html`、`/rss.xml`、`/robots.txt`、`/llms.txt`、`/sitemap*.xml`、`/favicon.svg`、`/pagefind/*`、`/_astro/*`、`/img/covers/*`。
- **单包文件上限提升**：由原上限提升至 `~2500` 文件，容纳全量历史页 + Pagefind 分片。
- **安全与不可变保护全量保留**：
  - 沿用现有 RSA 公私钥验签机制；
  - 保留全量文件 SHA-256 清单核验；
  - 保留**历史已发布 `.html` 不可变保护**与 `deploy/aliyun/legacy-phase4-baseline.json` 历史 `img/` 保护；
  - v2 → v3 首次切换时自动清理线上旧 VitePress 残留的 `assets/*` 与 `hashmap.json`。

### 5.4 GitHub Workflows 与 8 套自动化测试全量升级

- **Workflows**：更新 `.github/workflows/deploy.yml` 与 `.github/workflows/weekly-publish.yml`，切换为 Astro + Pagefind 构建与新测试/发布命令。
- **8 套测试全部同步重写并跑绿**：
  1. `scripts/test-weekly-edge.mjs`
  2. `scripts/test-weekly-parallel.mjs`
  3. `scripts/test-weekly-pipeline.mjs`
  4. `scripts/test-weekly-monday.py`
  5. `scripts/test-weekly-publish.py`
  6. `scripts/test-weekly-actions.py`
  7. `deploy/aliyun/test-direct.py`
  8. `deploy/aliyun/test-aliyun-ingress.php`

---

## 6. 分阶段实施顺序（Phase 1–6）与线上切换 Runbook

### Phase 1：Astro 脚手架、依赖切换与内容基建
- 导出当前 VitePress 现网 URL 清单基线（用于后续全量 diff）。
- 切换 `package.json` 依赖，彻底删除 VitePress、`.vitepress/`、`docs/.vuepress/`、`scripts/weekly-bundles.mjs`。
- 搭建 `astro.config.mjs`、`src/lib/issues.ts`、`src/lib/markdown.ts` 与基础路由，确保 180+ 历史期与常青页可成功构建。

### Phase 2：VI 视觉系统与全页面实现
- 从已定稿 Open Artifacts 提取并落盘 `tokens.css`、Logo B SVG、`public/favicon.svg`。
- 完整实现 `BaseLayout`、`Header`（5 常青位）、`Footer`、`CommandPalette`（Pagefind ⌘K）、首页、期刊页（6 种内容形态 + 动态 TOC）、`/archive.html`、`/tools.html`、`/program.html` 及移动端 375px 适配与明暗双主题。

### Phase 3：SEO 继承、机器可读端点与示范期验证
- 补齐 `seo.ts`（`WebSite` 含 `alternateName` + `Article` JSON-LD、canonical、OG）、历史 VuePress 锚点保活、历年入口路由、`/rss.xml`、`/robots.txt`、`/llms.txt`、`sitemap.xml`。
- 用 `2027/phase-1.md` 验证多形态组合渲染效果，并与 Phase 1 导出的 URL 基线执行零缺失 diff。

### Phase 4：`AGENTS.md`、发布脚本、阿里云 v3 与 Workflows 升级
- 重写 `AGENTS.md`（`dots` 新规 + `hold: true` 规则）。
- 一次性升级 `scripts/*.mjs`、`scripts/*.py`、`deploy/aliyun/direct.php.in`、`deploy/aliyun/direct.py` 及 `.github/workflows/*.yml`。

### Phase 5：全套测试、全站构建验收与质量门禁
- 更新并跑通全部 8 套自动化测试。
- 执行完整 `yarn build`、`node scripts/check-issue.mjs --built`、`node scripts/weekly-smoke.mjs`、TypeScript 类型检查，以及 `$oss-release-review` `gate-and-fix` 门禁。
- 逐项核销 [docs/acceptance-checklist.md](file:///c:/Workspace/tower1229/frontend-weekly/docs/acceptance-checklist.md) 中的 A–H 项。

### Phase 6：线上 v2 → v3 切换手册（Cutover Runbook）
1. **预部署 v3 接收器**：在阿里云源站部署新生成的 `weekly-release-intake-v3.php`（暂保留 v2 以便回滚窗口）。
2. **合入 `dev` 并核验 EdgeOne**：将验收通过的 `feat/astro-developer-weekly` 合入 `dev`，确认 CI 与 EdgeOne 同提交构建产物及新旧媒体完整无误。
3. **执行 v3 正式发布**：运行 `python3 -B scripts/weekly-publish.py`，通过 RSA 签名直传阿里云 v3 接收器，覆盖站点文件并自动清理旧 VitePress `assets/*` 与 `hashmap.json`。
4. **双域读回验收**：对 `https://frontend-weekly.com` 与 `https://www.frontend-weekly.com` 执行双域读回与页面/搜索/RSS/历史链接抽检（不得仅凭 GitHub Pages 或 EdgeOne 成功宣称上线）。
5. **收尾清理**：双域确认稳定后，下线阿里云旧 `weekly-release-intake-v2.php`；核对下期空白草稿已按新规则正常推送至 `origin/dev`。
