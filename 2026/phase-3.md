# 前端周刊：2026-3 期

[![新疆喀纳斯冬日雪景](/img/bing/20261207.jpg)](https://cn.bing.com/search?q=%E5%96%80%E7%BA%B3%E6%96%AF%E5%86%AC%E6%97%A5%E9%9B%AA%E6%99%AF&form=hpcapt&filters=HpDate%3A%2220261206_1600%22)

摄影：HuanPhoto / Shutterstock。

## 技术实践

- [The Shape of AI：AI 产品的交互设计模式](https://www.shapeof.ai/)

> Emily Campbell 把 AI 产品里常见的交互整理成六类，从帮用户写出第一个提示词，到调整生成结果、核查引用和确认操作。做 Agent 界面时，可以先看「行动计划」：哪些步骤只需告知用户，哪些值得停下来等确认？

- [图解 Agent Harness：从 TinyAgent 到 OpenClaw](https://newsletter.maartengrootendorst.com/p/a-visual-guide-to-agent-harnesses)

> Maarten Grootendorst 从 TinyAgent 的「推理、调用工具、读取结果」循环讲起，再结合固定版本的源码，对比 Pi、OpenCode、Hermes 和 OpenClaw 如何管理会话、压缩上下文和跨会话召回。选 Agent 框架时，可以顺着这些图看清楚：哪些事交给模型，哪些事必须由框架负责？

- [一次 AI 协作压测：先验证到底测到了什么](https://x.com/plantegg/status/2127340358967431628)

> plantegg 复盘了一次数据库 PoC：逐次建连和跨网络开销混进了点查延迟，配置里写了并行，实际排序却在串行跑。用长连接拆开测量口径，再从运行现场核对并行度，比直接相信 AI 写出的压测报告更有用。

- [宝玉：多 Agent 编排器的四层设计（视频）](https://x.com/dotey/status/2127694846206861746/video/1)

> 宝玉借 T3 Code 和 Orca 讲多 Agent 编排：怎么发现队友、怎么传消息、进程崩溃后怎么恢复派单，以及切换模型时怎么补齐上下文。比起只让两个 Agent 并行跑，这四个问题更适合拿来审查一条协作链路是否可靠。

- [团队怎么引入 AI：先试点，再调整协作方式](https://cottageindustry.ai/p/ai-adoption-is-an-org-design-problem)

> Kevin Mannix 借企业上云的经验说明，AI 写代码更快，瓶颈也可能转移到评审。与其按 token 用量考核，他建议先让少数团队试点，保持其他团队依赖的交付不变，观察速度、质量和新瓶颈，再决定要不要推广。

- [Dan Luu 实测：哪些测试方法能帮编码 Agent？](https://danluu.com/astra-testing/)

> Dan Luu 用 GPT-6 Astra 重做测试方法对照。Zstd 已难以拉开差距；换到更难的 Pandoc 后，差分测试让 Agent 更认真地检查边界，部分属性测试也做出了有用的覆盖，而强制 TDD 的那组仍落后于未指定测试方法的基线。每组只有 25 次运行，结果适合拿来选验证思路，不宜当作测试方法排行榜。

- [让 Agent 读 diff，工程师保留评审判断](https://technology.doximity.com/articles/how-i-stopped-dreading-9000-line-prs-and-remain-the-engineer)

> Doximity 工程师 Edward Anderson 用评审 Skill 对照需求、设计和代码，先讲改动怎样影响系统，再把发现按证据和后果交给人判断。他也提醒，改进评审不能只记哪些意见被驳回，还要记人发现了什么、Agent 漏掉了什么。

## 行业周边

- [AT Protocol Spaces 公测：把私有分享带进开放协议](https://atproto.com/blog/the-spaces-public-beta-is-now-live)

> Spaces 让用户用现有 AT Protocol 账号在不同应用里使用私人书签、群聊或相册，数据仍存于个人数据服务器（PDS）。空间划定成员访问与同步的边界；应用还受 [OAuth 授权范围](https://atproto.com/guides/spaces-data#app-permissions)限制，可按记录类型和操作授权，例如只读当前用户自己的记录。设计产品时，先想清楚哪些内容该拆到不同空间，再按应用实际需要授权。

## 加群交流

添加好友，备注“加群”

![refned_x](/img/a/refined-x.jpg)

## 前端周刊

更新内容请访问[《前端周刊》](https://frontend-weekly.com/)
