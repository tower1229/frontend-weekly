# V3.0 首次迁移与恢复记录

> 本页保留旧站迁移的历史步骤。已完成首次切换的站点请使用 [V3.1 发布与切换](weekly-v31.md)，不要再次运行 `--migrate`。

本页面向有发布权限的维护者。首次迁移只更换站点和发布工具，继续展示已上线的最后一期。下一期单独按[周一流程](../.github/weekly-actions.txt)发刊。[本机验证](astro-acceptance.md)和分支构建均不代表已上线。正式切换线上分支、接收器或调度需要另行确认。

## 一、选择可用的版本

1. 记录双域 `weekly-release.json` 原始字节摘要、期号、发布提交、主站包、[上期清单](../content/v2-inventory.json)、Edge 回执与当前 `master`、`dev`。核对[基线](astro-migration-baseline.json)。本次旧站为 `db7f78d9` 的 `2026/phase-6`，受信代码及 Edge 已到 `963855a3`。两者用途不同。任一站点发了新一期，先更新基线和真实旧包、复验，再申请窗口。
2. 在受信 `master` 上整理纯迁移提交 `M`，只带经审阅的实现、测试和必要配置与文档。改版分支继承了未发草稿，**不可整枝并入 master**。用 `git diff --name-status --no-renames "$PREVIOUS" "$M" -- '[0-9][0-9][0-9][0-9]/*.md' public/img` 确认相对上次上线没有稿件和媒体变化。检查公开登记表只含 156 期，源稿与旧图无修改。重新检查受信分支上新增的工具变更。
3. 在干净检出记录 `git rev-parse HEAD` 与 `git rev-parse 'HEAD^{tree}'`。按 [README](../README.md) 复跑锁文件安装、类型检查、离线完整回归和演练。演练脚本固定使用本次迁移基线，禁止拿它替代以后版本的验收。留存可取回的 v2 包、旧分支、旧站点和路由配置、旧接收器校验值和依赖锁文件，验证恢复人员可用。固定当次批准的上一版回执 SHA-256 为 `OLD`，不自动采纳执行途中变化的值。
4. 记录最近 28 天主要落地页、搜索词、收录错误与真实用户体验。在站长数据暂不可取时，明确空缺及补采时间。复核主域、www、镜像、静态域的实际状态码、缓存与规范网址。预先确定切换、观察和恢复的负责人、时限与暂停条件。

## 二、主机与执行权限

- 获准窗口内先记录原值，再设 `WEEKLY_PUBLISH_ENABLED=false`，等所有在途任务结束，排除本地和 GitHub 重复调度。保留之前的开关和环境保护。确认 `weekly-production` 只授予受信的 `master`，密钥仅供签名步骤。未经授权，不更改保护、签名材料或定时任务。
- 确认主域和 www 共用 HTTPS 站点 `htdocs/public`，PHP 有 OpenSSL、ZipArchive、私有同盘目录 `htdocs/.weekly-direct` 的读写权和互斥锁。私有目录只允许所属用户访问。实测单个 1 MiB 请求、请求超时、签名时钟、文件数与响应头。该[云虚拟主机不提供 SSH](https://help.aliyun.com/zh/cloud-web-hosting/product-overview/use-restrictions)。按下文核对目录副本和控制台恢复权限。只有上传权限或缺少可读备份时，停在切换前。
- 授权人员在可信目录用 `python3 -B deploy/aliyun/direct.py render "$NEW_DIR"` 生成新入口。输出目录事先不存在。核对摘要后分开安装 `/weekly-release-intake-v3.php`，接收器、密钥和主机配置都不入静态包。`python3 -B deploy/aliyun/direct.py inspect` 分别检查两域，验证协议、ZIP、当前回执和写入就绪状态。共存时 v3 拒写。正式转换必须先隔离 v2 入口，确认没有 `v3-pending`，再复核两域 `ready=true`。
- 阿里云接收器在预检和投递时重新读取实际用量，核对私有备份、暂存和其他目录。按[备份与容量预检](aliyun-backup.md)保留回滚余量，同时核实面板计费口径。v3 新包限制为压缩 16 MiB、展开 32 MiB、1,500 个文件、单件 8 MiB、路径 240 字节。上期清单请求限 1 MiB。超过任一上限应停发并重新评估。
- 保存 EdgeOne 原分支、运行时、构建命令、输出目录与缓存策略。按[平台支持的运行时](https://pages.edgeone.ai/document/build-guide)选择 Node 24.18.0、锁定依赖的 `corepack yarn install --frozen-lockfile --non-interactive --ignore-scripts`、`corepack yarn build` 和 `dist`。平台实际检出提交必须可验证。比对两个环境的图像编码、Pagefind 分片和完整构建摘要。GitHub 发布环境用 Node 24.22.3。非主分支手动运行 [deploy.yml](../.github/workflows/deploy.yml) 时用 24.18.0，保留原始 `dist` 用于同提交逐文件比对，跳过部署。两个环境都检查 `pages-dist` 的项目子路径，只有主分支将该副本交给 Pages。正式分支推进可能先更新镜像，不能据此判定阿里云已切换。
- 预验 `.html`、`/YYYY/`、`/YYYY/index.html`、中文 PDF、带参数图片、真实 404、CSS、JS、WebP、JSON、RSS、SVG、WASM 和 Pagefind 二进制分片的状态、类型与缓存。Pagefind 的 `*.pagefind`、`*.pf_index`、`*.pf_meta` 和 `*.pf_fragment` 是加载器解析的数据，按原字节提供，避免错误添加 HTTP 压缩标记。HTML、回执和订阅需能及时重新验证，带摘要的资源才长期缓存。确认原 `/img/` 映射可用。运行 `node scripts/legacy-media-rules.mjs --assets-htaccess` 生成仅适用于 `public/assets/.htaccess` 的 72 条精确规则。先检查原配置和所有目标摘要，在获准窗口合并规则，保留 `public/img/.htaccess`。需使用服务器级配置时另选 `--apache`，不要叠加。**签发前**在两域复测旧别名、带参数请求和相邻文件，正式验收会对旧图逐项读回。主站 ZIP 不修改主机路由。

- 核实 v3 接收器由当前代码生成。逐页检查内联样式引用的 `/_astro/serif.<摘要>.woff2` 在主站包内，双域返回 `font/woff2`，文件内容与清单相符，许可证 `/noto-serif-sc-license.txt` 返回 `text/plain`。有本地宋体时可不请求字库。用缺少该字体的设备抽查标题和评论，另测阻断字体后全文仍可读。
- 归档为同一封面提供 320px 和 640px 两个 WebP 版本。核对 `src`、`srcset` 都指向正确的 Edge 媒体。分别抽查普通和高像素密度屏幕，滚动验证懒加载。兼容旧路径的原图、分享图和订阅图片保留原始字节。

### 主机备份

签名只读预检要求 `uploadActive=false` 且 `stagingClean=true`。未完成的上传在 900 秒内占用窗口。若发现遗留暂存文件或状态异常，保留现场核对投递记录，不要删锁或手工清空状态。

当前共享主机禁用 PHP 的 `disk_free_space`、`chmod` 和 `chown`，保留这些限制。签名检查必须显示可识别的 `storage` 及 `ready=true`。有系统磁盘查询能力时使用 `filesystem`，本机型使用 `host-quota`。后者只读取主机目录元数据，计入非公开备份、暂存、目录和文件开销，按 200 MB、91,200 项保守检查。遇到符号链接、无法读取的项或容量不足时停止。主机面板实测用量与发布端的双向峰值检查仍须单独核对。静态文件在私有目录中独占创建，写入时设定创建掩码，替换前核验 0644 和文件摘要。备份、发布状态与锁保持私有。

当前套餐的数据库备份不能恢复网站文件。先核对所有绑定域和网站根目录，确认公开范围仅为 `htdocs/public`。在[文件管理器](https://help.aliyun.com/zh/cloud-web-hosting/user-guide/using-file-manager)中于 `htdocs` 下新建独立空目录，命名带日期和旧版标识。只选 `public`，在同一列表依次点「复制」「粘贴」，在弹窗内浏览并选择该空目录。提交前核对目标在 `public` 之外，不选剪切。不要把网站根目录切到 `htdocs`，也不要在公开目录存入压缩包。

保留源目录，检查副本各层的路径、数量、大小、隐藏规则、旧入口和回执。另用真实发布包逐文件复核两域。控制台的显示大小无法证明文件摘要。私有状态、数据库、域名、证书和其他面板配置不在副本内，分别记录。若源站有新写入则重新核验并另做备份。复核最新用量，包括在紧急恢复时另存故障现场的空间。

## 三、只换站点

首次迁移准备可先于上线。`M` 是审核过的完整提交号，`A`、`B` 为两个尚不存在的私有工作目录，第一份命令输出的候选摘要记为 `PROOF`。两次构建须分别从相同提交和锁文件出发，尽量覆盖真实运行器。命令从仓库根目录执行。

```sh
python3 -B scripts/weekly-actions.py prepare-migration --dir "$A" --commit "$M" --previous-marker "$OLD"
EXPECTED_PROOF="$PROOF" python3 -B scripts/weekly-actions.py prepare-migration --dir "$B" --commit "$M" --previous-marker "$OLD"
```

对照两份清单、构建 ID、ZIP 和摘要。获准窗口内，先以正常受保护流程将受信 `master` 更新到 `M`，确认 Edge 回执同提交，等待静态域全部旧图与新增媒体就绪。以下预检会读取真实双域和接收器，需要上述授权。检出必须干净且 `HEAD` 与远端 `master` 均为 `M`。预检不推送、不上传，不可视为已经通过完整的 Edge 与发布后检查。

```sh
python3 -B scripts/weekly-publish.py --actions-dir "$A" --proof "$PROOF" --migrate "$M" --previous-marker "$OLD" --preflight
```

核对 `preflight_ok` 及主机实测余量。确认域名、分支、源稿与上一版回执未变。**仅在正式签发已获批准且无在途投递时**，使用上述完全相同的参数去掉 `--preflight` 执行一次。工具复核 Edge 及新旧媒体、写入本机投递意图、签发并逐域读回。PHP 完成全包校验和备份才替换文件，回执最后落盘。逐文件替换期间可能短时混用两个版本，保留旧资源。

按 `.weekly-local/<M>/` 的 `sending.json`、`receipt.json` 和 `report.json` 关联归档。逐域核对候选全部文件、原图与别名、年份入口、缺页和浏览器结果。独立抽查首页、归档、历史片段、当期大图、评论、搜索、RSS、地图、统计以及主机头部。记录备份标识和耗时。首切不推进 `dev`，不改期号。

双域通过后，按原分支规则把 `M` 合回当时的 `dev`。本次演练唯一冲突是已淘汰的 `.vitepress/config.mts`，确认它只有旧侧栏变动再保留删除。合并前后比对草稿和媒体的 Git 对象，核对 `M..dev` 只多允许的下一期稿件与对应封面。出现额外差异、并发供稿或新期号时先复查，不能用演练结果覆盖新稿。预检周一流程通过后再单独授权启用调度。

同步[私聊选稿流程](weekly-inbox.md)时，先确认默认分支包含 [GitHub 投稿表单](../.github/ISSUE_TEMPLATE/submission.yml)。从首页和期刊页打开「投稿」，核对只有原文链接必填，验证时不提交公开 Issue。再用已同步的 `dev` 只读列稿，核对真实 Issue 号、原文和当期。各私聊入口分别验证授权与清单定位后接入。回退到旧版时同步暂停新版入稿，保留待办和在编稿。

## 四、常规发刊和故障处置

[周一工作流](../.github/workflows/weekly-publish.yml) 按当前稿件提交 `H` 生成只追加一条登记的 `C`，无签名准备和独立重建通过才交给签发作业。先留存 `weekly-input` 与 `weekly-intent`，再尝试原子快进、Edge 校验、单次签发、两域读回。只在两域通过后向 `dev` 放入下一期空稿。`weekly-progress` 留最近阶段，可能因运行器停止而缺失。三种制品配置保留 35 天，实际保留期需在仓库核实，有保留需要时提前转存至既有受控归档。镜像通过[复用工作流](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows)显式调用，避免依赖令牌推送产生的[后续触发](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow)。

| 观察到的状态 | 安全处置 |
| --- | --- |
| 推送前失败或未达刊发条件 | 核对分支未动。保留原稿、期号和错误原因，修复后按正常窗口处理 |
| 分支已推进，Edge 超时或资源不符 | 停止签发，锁定同一次运行的证据。分别记录分支、镜像、Edge 和双域版本。核实未发生投递后另行决定继续或恢复 |
| 已记录投递意图、网络中断或响应丢失 | 停止所有写入。比对双域回执、全部文件、接收器状态、备份与运行记录。不能仅凭旧回执、缺少报告或任务失败推断未写入。禁止重跑发包 |
| 首块被明确拒绝，尚未发出 publish 请求 | 保留原投递记录与锁。核实私有分片长度、无待恢复标记、备份和双域新旧文件的完整差集。确认从未替换后再修复根因并重新验收独立版本。不同包需等上次 900 秒上传窗口失效，禁止移除状态文件、复用旧意图或重发原包 |
| 双域不一致、主机部分替换或 `v3-pending` 存在 | 保全备份、私有日志和现场，排除缓存误差。明确目标版本并经授权恢复，不手工删除待恢复标记 |
| 两域已通过，后续建稿或 Pages 失败 | 核对已有稿件和分支，仅补缺失空稿或同提交镜像。不得再次签发 |

本机迁移留有同一份 `sending.json` 时用 `python3 -B scripts/weekly-publish.py --verify "$M"`。定时运行需先取同一笔 `weekly-input`，按原目录结构和 `weekly-intent` 的独立摘要运行 `python3 -B scripts/weekly-publish.py --verify "$C" --actions-dir "$INPUT" --proof "$PROOF"`。两者只读核验线上版本并写本地证据。

## 五、恢复与跟踪

1. 保持停发，确认独占维护窗口、目标备份标识、上版真实 ZIP、回执、权限和容量。当前主机使用下述控制台流程。仅对有本地文件系统权限的隔离演练环境，由获准人员运行 `python3 -B deploy/aliyun/direct.py restore-local "$BACKUP"`，其中 `BACKUP` 为绝对路径 `…/htdocs/.weekly-direct/backup-<64 位标识>`。工具持同一把锁，核实备份和当前字节，恢复历史版本并把本次独有的受管文件移入隔离目录，最后还原回执。发现未知变化立即停止。无网络恢复入口。
2. 控制台恢复另行授权。停写并核实所有入口处于隔离状态，先保存故障现场和私有状态。在非公开目录内核对副本、回执与本次新增路径。按备份恢复原资源、页面、配置和入口，最后核对首页与回执。仅复制覆盖会留下新版本独有的文件，须按清单隔离这些路径，保留未知文件。若需要整体替换目录，须先确认该主机支持对应操作、影响范围及停机窗口。不能保护现场、识别新增项或排除并发时停止，交由主机支持处理。不要自行清空站点或移除发布锁。
3. 恢复上一版 Edge 构建和原路由、镜像设置。若退回 v2，恢复原 VitePress 提交、依赖、原输出目录（通常为 `.vitepress/dist`，以保存值为准），隔离 v3 后方可恢复旧接收器。用保存的旧版验证工具及旧包逐域核验，复查两个分支与线上版本、在途稿件和调度状态，禁止强推。故障后必须重新验证下一次执行可用。
4. 当日、次日、第 7 天和第 28 天留存双域状态、日志、站长数据与流量差异。单列首次周一执行和首次成功发刊。恢复窗口结束、无旧页面引用、确认归属与摘要且另获清理授权后，才能清理冗余旧静态资源、旧入口和过期备份。
