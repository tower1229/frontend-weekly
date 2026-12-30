# 周刊 V3.1 发布与切换

站点、发刊和域名切换是三件独立的事。上线前经维护者确认，保留当期内容和下一期草稿。域名切换前核对两家服务的同一版，切换后核对两个正式域。恢复周一自动发刊还需单独确认。

## 选定正式站

| `WEEKLY_TARGET` | 上线动作 | 判定依据 |
| --- | --- | --- |
| `edge` | 沿用腾讯云 EdgeOne Pages 的 `master` 构建，不触发阿里云签名或写入 | 双域按 Edge 清单逐文件读回，核对每个首页、当期、共用回执和 Edge 构建回执 |
| `aliyun` | 先确认同一提交的 Edge 构建与新旧媒体，再由阿里云签名接收器投递 ZIP | 双域按阿里云清单逐文件读回，通过后确认回滚副本 |

两个路径共用正式规范域名、历史页面和 RSS。腾讯静态域 `static.frontend-weekly.com` 继续承担媒体。Edge 为主站时，阿里云保留最后已验收版本，可按需追平。这样无需为每期向两台服务都写入。但如果腾讯服务整体不可达，阿里云站内引用的腾讯媒体也会受影响。GitHub Pages 是带 `noindex` 的项目镜像。

1. 查看两域原始 `weekly-release.json`、`origin/master` 和 `origin/dev`。保存各自当前生效版本的 `inventory.json`、`weekly-release.json`、`weekly-edge.json`、`release.zip`、签发回执及备份 ID。两端落后期数可能不同，分别保管。长期保留最近两端的验收依据，不能只依赖工作流制品的保留期。
2. 在批准的维护窗口保持仓库变量 `WEEKLY_PUBLISH_ENABLED=false`、本机周一任务暂停。确认没有在途任务、未决投递或并发改动。手动发布检查 GitHub CLI 所见的仓库变量及运行状态。仓库变量与本机 `WEEKLY_TARGET` 显式设置为当前正式站。旧配置缺省按阿里云处理，技术发布前须补齐显式值。
3. 核对 Edge 项目仍从受信 `master` 和锁文件构建到 `dist/`，保留原网址和 `.html`，在项目中核验 [EdgeOne 配置](https://pages.edgeone.ai/zh/document/edgeone-json) 已生效。检查回执、HTML、订阅重新验证，带版本的 `/_astro/`、`/pagefind/`、`/media/` 可长期缓存。启用 CDN 改写、注入或压缩转换前须保证解码后字节与清单一致。保留默认 HTTP 404。
4. 走阿里云路径前按[接收器说明](aliyun-backup.md)生成并单独安装审核过的接收器，核对 PHP 环境、配额根目录、签名公钥、私有目录和恢复权限。签名私钥不进入仓库、候选或日志。控制台不支持 SSH 时先确认有可执行的恢复手段，`restore-local` 不能在远端主机上凭空运行。保留控制台文件管理器私有备份作为首次切换保障，待新受管备份可用后再核实人工副本归属。
5. 保留原有 `public/assets/.htaccess` 的 72 条别名和 `public/img/.htaccess` 精确规则。经批准在图片目录的旧规则**之后**合入[跨期图片回退](../deploy/aliyun/img-fallback.htaccess)。本地文件优先，缺失的合规封面、预览及正文插图才转向固定的腾讯域名。可在 `public/_astro/.htaccess` 合入[缓存规则](../deploy/aliyun/astro-cache.htaccess)。先保存原配置，逐项确认模块、作用域和回读结果，不覆盖主机其他配置。这些片段与接收器均不由 ZIP 安装。

## 同一期技术升级

从已上线的 `master` 建立技术分支并审核完整提交范围。技术分支的历史和最终差异都不得包含期刊原文、公开登记、原图、常青页或迁移基线的改动。准备程序从 Git 对象构建，计算保留在编稿的确定性合并结果，验证与原稿逐对象相同。工作区需干净。版本升级时用已验收的旧清单，避免用新依赖重建旧版本。

以下变量中，`BASE` 是上次正式站归档目录，`M` 是审核提交，`A`、`B` 是尚不存在的私有目录。旧回执摘要须按原字节计算，包含文件末尾换行。候选准备只读生产站，不投递。

```sh
export WEEKLY_TARGET=aliyun
M=$(git rev-parse HEAD)
OLD=$(shasum -a 256 "$BASE/weekly-release.json" | cut -d ' ' -f 1)
python3 -B scripts/weekly-actions.py prepare-update --dir "$A" --commit "$M" --previous-marker "$OLD" --inventory "$BASE/inventory.json"
```

将首轮 `public candidate` 最后一列作为 `PROOF`，用相同受信提交、独立输出目录和锁定环境重建。正式站已经是腾讯时，以上目标相应改为 `edge`。

```sh
EXPECTED_PROOF="$PROOF" python3 -B scripts/weekly-actions.py prepare-update --dir "$B" --commit "$M" --previous-marker "$OLD" --inventory "$BASE/inventory.json"
python3 -B scripts/weekly-publish.py --update "$M" --actions-dir "$A" --proof "$PROOF" --previous-marker "$OLD" --preflight
```

预检会核对正式分支、停发状态及当前实际路由。阿里云还需已审核接收器和受保护的签名环境。首次接管旧备份时，凭上次成功回执和真实目录核实唯一 ID，经批准后在预检与正式投递中都附加同一 `--previous-backup "$ID"`。后续按私有记录轮换。容量预检按新旧备份短暂共存计算，不能预先删除唯一回滚点。

**执行分界**　取得正式上线确认、预检通过且版本均未漂移后才可将同一命令去掉 `--preflight` 执行一次。技术更新以普通原子快进推进两个分支，`master` 仅站点更新，`dev` 合入实现并保留原稿。腾讯正式站的可见发布从推送开始。成功后核对公开内容、本机归档、双域浏览器及远端草稿对象。不建下一期、不恢复自动发刊。

## 在两家服务间切换

**当前阿里云，目标腾讯云。** 第一次应先在当前路径完成上述同一期技术升级，让两个服务有同一回执及旧图别名。按[自定义域名文档](https://pages.edgeone.ai/zh/document/custom-domain)逐一确认主域和 www 的项目绑定、证书与 DNS 目标，记录原解析值和 TTL。只读检查会核对两个当前公开域和腾讯静态域。静态域检查无法单独证明两个新绑定的证书有效，需在控制台核验并在切流后实测。

```sh
ARCHIVE=".weekly-local/$M"
WEEKLY_TARGET=aliyun python3 -B scripts/weekly-switch.py before --to edge --commit "$M" --archive "$ARCHIVE"
```

**当前腾讯云，目标阿里云。** 先用阿里云固定地址读其上次成功回执，若已经同版本，直接检查。若落后，`BASE` 和 `OLD` 要使用阿里云的私有归档与旧回执摘要，`M` 必须为已验收的当前 Edge 正式提交。将两次准备命令中的 `prepare-update` 改成 `prepare-standby`，本机与仓库目标都保持 `edge`。两次重建一致后执行待机预检。

```sh
export WEEKLY_TARGET=edge
python3 -B scripts/weekly-publish.py --sync-aliyun "$M" --actions-dir "$A" --proof "$PROOF" --previous-marker "$OLD" --preflight
```

获准同步后才可去掉预检参数执行一次。仅写固定阿里云源站，不改 Git 分支、当前正式站、DNS 或草稿。提交内的连续发刊序列允许一次追平多期。检查所有正式主机名在阿里云固定 IP 上的 TLS 和内容。如另有维护域，额外核对该域。

```sh
WEEKLY_TARGET=edge python3 -B scripts/weekly-switch.py before --to aliyun --commit "$M" --archive "$ARCHIVE"
```

**切流与复核。** `weekly-switch.py` 始终只读。获准后另行按控制台给出的实际目标更改两个域名。等待两域都能返回预期内容，运行下列对应目标的命令，核验首页、当期、旧图、真实 404 和两套清单。脚本会用 Chrome 验证导航、正文数量、封面、分享图和搜索。另抽查旧锚点、RSS 和站点地图。双域一致后再将仓库变量设为新目标。继续保持停发，人工触发[只读预检](../.github/weekly-actions.txt)。预检不能代替恢复发刊授权。

```sh
WEEKLY_TARGET="$DEST" python3 -B scripts/weekly-switch.py after --to "$DEST" --commit "$M" --archive "$ARCHIVE"
```

## 中断与恢复

- 分支推进后构建失败、DNS 混用、回执不符、来源异常或上传中断，一律停在当前阶段。先查 `.weekly-local/<提交>/` 内的意图、回执与报告。保留失败现场，禁止直接重发、重跑旧任务或强推。
- 在原部署目标上，`python3 -B scripts/weekly-publish.py --verify "$M"` 只读复核归档。待机同步中断时优先按待机意图核对阿里云和 Edge。只有来自 Actions 的公开制品时，可补 `--actions-dir "$A" --proof "$PROOF"`。只读复核不会清理备份或恢复调度。
- 新目标异常时，先核对原服务的实际版本和完整性。仍然同版本且获得回切授权时，可恢复之前的 DNS 并重新验两域。已发布新期时先追平，避免旧内容覆盖新刊。分支发生变化时，改用经审核的前向修复提交。
- 阿里云投递后先验收，再按[备份说明](aliyun-backup.md)确认轮换。正常完成后保留最近一份受管备份。人工目录、来源不明的备份和失败现场不自动删。待机追平或仅技术更新都不创建空稿。

## 2026 年 12 月站点改动的单次衔接

日常编辑前更新远端引用，运行 `python3 -B scripts/weekly-illustrations.py $(git rev-parse origin/master origin/dev)`。命令只读取对象。站点文件混入时阻断发刊，报告违规路径。正常技术更新始终要求干净的稿件范围。

本次只涉及正式版 `e517b342` 和已经进入 dev 的站点提交 `8b347127`。技术分支从正式版建立，保留站点实现，将两张社群二维码原字节移入 `src/assets/img/a/`，仍按原 URL 输出。不要把 dev 历史带入 master。

获维护窗口授权并暂停自动发刊、排除在途运行后，在上述两次 prepare-update、预检、批准后的同版技术更新中，仅对这些命令设置 `WEEKLY_SITE_IMPORT=8b347127f1c930160afdef7e20d681ae2e5bd12d`。两次候选及执行时都绑定同一个 dev 版本。工具核对该提交前的稿件、全部站点路径和二维码字节，仅在本地 Git 对象中分离该次改动，再用常规稿件检查与合并前后原始差异比对。正式投递前比对前后两份 Edge 清单，仅在这次同版迁移中要求额外包含上述两张社群图片。按站点提交中的原路径逐一核对长度和 SHA-256，缺少、重复、内容变化、其他新增或既有原图变更都要停止。常规技术更新仍要求原图清单完全一致。最终原子快进，dev 的第一父提交仍为原 dev，第二父提交是技术版本。无需先改写 dev 或暂时撤下站点文件。

发现站点路径又有变化时停止，逐项核对。仅新增稿件时从最新 dev 重建两份候选并重新预检。两域、远端稿件与新规则均核实后才可单独申请恢复发刊。完成本次衔接后停止设置该变量，后续维护可移除一次性逻辑。该变量不能改变常规发刊限制。
