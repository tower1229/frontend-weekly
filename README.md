# 开发者周刊

送给开发者的每周一小时阅读清单。这里保存原「前端周刊」的 Markdown 原稿、网址和封面，也支持带作者评论的推荐、手记、项目和备忘。

[阅读周刊](https://frontend-weekly.com/) · [维护指南](AGENTS.md) · [改版计划](docs/astro-upgrade-plan.md) · [离线验收记录](docs/astro-acceptance.md) · [部署与切换](docs/weekly-v31.md)

欢迎[推荐文章、工具或项目](https://github.com/tower1229/frontend-weekly/issues/new?template=submission.yml)。每次提交一个公开链接，推荐理由选填。投稿会公开出现在 GitHub Issues，编辑选读后决定是否收录。

## 在本机阅读

使用 Node.js 24、Yarn Classic 1.22.22 和 Python 3.11 以上。发布工作流和主分支使用 Node.js 24.22.3，非主分支的镜像构建用 24.18.0 核对 EdgeOne 运行环境。已有依赖时可直接运行开发命令。

```sh
corepack yarn install --frozen-lockfile --non-interactive --ignore-scripts
corepack yarn dev
```

默认只读 [公开登记表](content/editions.json)。预览一份已经存在的下一期草稿可用 `corepack yarn dev --draft 2027/phase-1`。请按实际期号替换，只在本机阅读。预览带 `noindex`，不写登记表。开发服务器没有完整的 Pagefind 索引，最终搜索体验请用 `corepack yarn build` 和 `corepack yarn preview` 查看。

标题和作者评论优先用设备上的宋体。缺字时，浏览器按需读取本站为该页生成的 [Noto Serif SC](https://fontsource.org/fonts/noto-serif-sc/about) 子集。构建从锁定的本地依赖取字，附带 `/noto-serif-sc-license.txt`。预览字库只在开发服务的内存中保存。字体加载失败时仍能阅读全部正文。

## 首页广告位

首页在当期和近期周刊之间预留一条文字广告。编辑 [src/home-sponsor.json](src/home-sponsor.json)，填写标题 `title` 和 HTTPS 链接 `href`，可选填一句说明 `description`。清空 `href` 就会隐藏整条广告，不留空白。变更随站点构建生效，不进入期刊正文、搜索或 RSS。

## 编一期周刊

在已授权的周刊维护入口，直接发「原文链接 加入周刊」即可核读、查重和收稿。也可[查看投稿并按编号选稿](docs/weekly-inbox.md)。回复「收 25、23」批量收稿，或用「25. 我的评论」给选文附上自己的看法。Dots、今日待读、Stella 遇到带评内容时先列候选，确认一次再入稿。

1. 先看 [AGENTS.md](AGENTS.md) 和未发稿。收稿时按内容自动归类，栏名和顺序保存在 Markdown。没有自然分组可以直接列文。构建不会调用模型或替作者改写观点。
2. 新刊必须有当周必应图片、图注、摄影署名和对应来源。正文可附[本期插图](docs/weekly-illustrations.md)。旧刊保留原文与原许可。在标题下写选文，作者评论用普通段落，备用导读用引用块。只写导读也可以。
3. 每个栏目内，有评论的选文按原顺序排在前面。页面、搜索和 RSS 对每篇只取一种公开文字，评论优先。删去评论后原导读自动恢复。
4. 先查稿件再预览。例子用 `node scripts/check-issue.mjs 2027/phase-1 --date 2027-01-04 --json`。从 2027 年第 1 期起，少于 7 篇不同原文的有效推荐或 `hold: true` 均顺延。达标后必须通过当周必应封面核验。登记操作由发刊工具完成。

如需在新刊末尾展示微信加群码，沿用旧稿的三个独立段落 `## 加群交流`、`添加好友，备注“加群”` 和 `![微信加群二维码](/img/a/refined-x.jpg)`，段落间留空行。站点会显示与原码内容相同的新版二维码。新稿的加群区不计入正文、搜索和 RSS。不需要时省略整段。

## 如何验证

| 命令 | 范围 |
| --- | --- |
| `corepack yarn run check` | Astro 和 TypeScript。显式使用 `run`，避免 Yarn 自带的同名命令 |
| `node --test scripts/weekly-inbox.test.mjs scripts/submission-*.test.mjs` | 投稿表单、直接链接、编号选稿、跨入口补评、并发推送与读回，全部离线 |
| `corepack yarn test` | 核稿、工作流、调度、全站构建、旧链接与原文、搜索清单、Edge 读回模拟和阿里云 ZIP |
| `corepack yarn test:browser` | 本机 Chrome、实际 HTTP 路由、模拟双域、Pages 项目子路径、无脚本、断图、断字库、搜索、无障碍、归档选图、多档宽度及截图 |
| `corepack yarn test:release` | 上述检查及 PHP 入口、签名接收与恢复。需要 Chrome、PHP 8.1+ 的 ZipArchive 和 OpenSSL、系统 openssl。用 `PHP_BIN` 选择 PHP，用 `WEEKLY_PREVIOUS_ARCHIVE` 指向真实旧包并用 `WEEKLY_PREVIOUS_INVENTORY` 配对该版清单，否则缺少旧包时只测恢复样本 |
| `corepack yarn legacy:verify` | 从已锁定的 v2 ZIP 和 Git 历史复核首轮迁移基线。设计文件在本机时同时核对指纹 |
| `WEEKLY_EXERCISE_PREVIEW=1 corepack yarn test:rehearsal` | 需干净版本和 v2 旧包。只对临时文件协议远端演练首次迁移和跨年，投递与线上读回用替身 |
| `corepack yarn test:performance` | 用本机 Chrome 和同一 v2 归档对比冷启动。先构建，结果在 `.weekly-review/performance.json` |
| `node scripts/measure-weekly.mjs --current` | 用当前构建离线检查移动端 1/2/3 倍屏和桌面 1/2 倍屏的实际封面、首屏资源与搜索开启，保存到 `.weekly-review/performance-current.json` |

`dist/` 是静态构建输出。`node scripts/check-site.mjs dist --report` 导出逐页对照和纯 HTML 抽取结果。`.weekly-review/` 仅留本机证据。`.weekly-local/` 保存非公开归档。二者、草稿、接收器、测试样例及设计源文件都不进入站点。发布目标可选腾讯云 Edge 或阿里云。切换部署、原期技术更新与常规发刊分开执行，详见[操作说明](docs/weekly-v31.md)。

GitHub Pages 单独使用 `node scripts/pages-mirror.mjs dist pages-dist` 生成的镜像，输出目录必须尚未创建。站内链接和搜索适配 `/frontend-weekly/`，镜像页面带 `noindex`，规范网址、分享信息和订阅内容仍指向主站。正式构建和签发始终读取原始 `dist/`。
