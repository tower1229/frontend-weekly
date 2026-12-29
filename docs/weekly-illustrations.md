# 本期插图

随新一期稿件新增的正文插图放在 `public/img/issues/YYYY/phase-N/`，文件名用英文、数字、短横线或下划线，扩展名用小写 `.jpg`、`.jpeg`、`.png` 或 `.webp`。正文填写对应的站点根路径，例如 `![说明](/img/issues/2027/phase-1/diagram.png)`。同一个文件可以同时作为该图片的链接目标。每个图文件须在渲染后的正文中出现一次。路径包含查询参数、片段、百分号编码、绝对网址或其他期号时无法发刊。

插图目录随期号隔离。正文中的代码示例、页尾、因作者评论而不公开的备用导读，都不产生可发布的插图引用。已发布期刊的图片及原路径由历史清单保护。允许沿用清单内的原始图片地址。新文件的字节不可与同批、封面或往期媒体相同。

## 核稿和构建

- 核稿先生成公开正文，再核对图片标签、当期目录和实际文件。Sharp 检查文件头、扩展名、真实像素、可解码性和 SHA-256。目录中的未引用文件、子目录、符号链接和缺失图片会报错。完整构建只收集已登记期刊的渲染引用。
- 受信 Python 从 `master` 与候选 `dev` 提交的 Git 差异读取新稿和图片。只允许新增普通文件，拒绝历史改动、脚本夹带、跨期文件、别名路径和重复图。签名准备阶段用 Git 对象字节与构建回执重新核对，沿用未签名构建已验证的图片解码结论。
- 两次候选构建都核对静态期刊页、经地址改写的主站 ZIP 正文，以及上期与本期的 Edge 媒体清单。每张新图在 Edge 同时有原路径和带摘要路径。主站包中的正文直接引用带摘要图址。签名准备阶段只需已验证的候选 ZIP、清单和 Git 输入。

## 本地校验

保持已有依赖环境，在仓库目录运行以下检查。第一条按已检出的拟发稿件核稿。后两条只读 Git 和候选制品，参数用实际提交和制品目录。

```sh
node scripts/check-issue.mjs YYYY/phase-N --date YYYY-MM-DD --json
python3 -B scripts/weekly-illustrations.py MASTER_COMMIT DEV_COMMIT
python3 -B scripts/weekly-illustrations.py MASTER_COMMIT DEV_COMMIT --artifact /path/to/weekly-input
```
