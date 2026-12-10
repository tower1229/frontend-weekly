# 前端周刊：2026-4 期

## 技术实践

- [RFC 6151：MD5 与 HMAC-MD5 的安全边界](https://www.rfc-editor.org/rfc/rfc6151.html)

> 同样出现 MD5，风险取决于它在做什么。RFC 6151 区分了三种用途：数字签名依赖抗碰撞，不能用 MD5；只为发现传输错误的校验不提供安全保证；HMAC-MD5 不能照搬裸 MD5 的碰撞结论，但新协议仍应选 HMAC-SHA256 等替代方案。做安全扫描时，先辨认用途，再判风险。

- [Dijkstra：为什么编号应该从 0 开始？](https://www.cs.utexas.edu/~EWD/transcriptions/EWD08xx/EWD831.html)

> Dijkstra 从半开区间 `[a, b)` 讲起：长度就是 `b - a`，两段相邻时可以共用一个边界。于是，长度为 `N` 的序列用 `[0, N)` 表示，索引恰好等于元素前面已有的元素个数。

- [Reachy Mini 怎样学会在对话中做表情？](https://huggingface.co/blog/andito/reachy-mini-comes-alive-teaching-reachy-empathy)

> 机器人该对一句玩笑做个表情，还是安静听着？团队用两个模型独立标注对话，再把教师模型学到的动作选择蒸馏给一个能在树莓派上运行的小模型。文章公开了训练数据，也比较了换大教师和清理标签各能带来多少提升。

- [Cohere Transcribe 2：本地语音转写也能标到每个词](https://cohere.com/blog/transcribe-2)

> Cohere 开放了 2B 和 450M Nano 两款语音识别模型，支持普通话等 14 种语言、自动识别语种和词级时间戳。对字幕编辑或录音检索来说，逐词标记起止时间意味着可以从转写文本直接定位到原音频；想在本机部署，可以先试体积更小的 Nano。

## 行业周边

- [后量子迁移，为什么不能只照着 NSA 的清单选？](https://soghoian.net/blog/internet-needs-new-locks/)

> Christopher Soghoian 用汽车的碰撞缓冲区比喻加密算法的安全余量：算法替换牵涉标准、协议和基础设施，迁移代价很高，因此选型时不能只比较眼下的性能，也要给未来的密码分析进展留余地。这是一篇选型评论，不是对具体算法已被攻破的验证。

- [Michael Nielsen 为什么下架《神经网络与深度学习》？](https://neuralnetworksanddeeplearning.com/)

> 这不是教材入口，而是作者在 2026 年 11 月留下的下架说明。Nielsen 认为，前沿 AI 加快技术进步的速度，可能超过社会建立防护的速度；即便模型本身听从指令，也不代表它帮助人类开发的新技术就能被安全使用。

- [十年前在 Hacker News 求职求助的人，后来怎样了？](https://news.ycombinator.com/item?id=50805617)

> 投过 250 多份申请的应届生，十年后成了负责招聘和带新人的资深工程师。他发现，AI 能让新人更快做出东西，也能让他们更快走错方向；带教的一项新功课，是帮新人及时发现偏差，又不把本该自己学会的判断交给工具。

- [超市的发明：顾客是怎样开始自己挑货的？](https://www.worksinprogress.news/p/the-invention-of-the-supermarket)

> 1912 年，美国蒙大拿州一家杂货商把柜台店和自选店开在隔壁。看似只是让顾客自己拿货，背后却要改造货架、标价和包装，才能让人独立完成原来由店员代劳的选择。

- [为什么每月 1 欧元的邮箱做出来了，却卖不了？](https://www.jannis.io/why-i-cant-sell-you-a-eur1-email-inbox/)

> 一位欧洲独立开发者已经跑通了开户和邮件收发，直到准备销售，才开始逐国核算登记与持续合规的成本。他的现有客户分布在 25 个欧盟国家，这笔账改变了他对产品可行性的判断。

- [家里的灰尘，藏着多少微塑料？](https://nachrichten.idw-online.de/2026/11/24/microplastics-in-household-dust)

> 研究者在荷兰乌得勒支的 105 户家庭采集灰尘，在 99.5% 的样本中检出了常用于纺织纤维的 PET。他们又把结果与窗帘材质、地毯和居住人数对照，追踪这些颗粒可能来自哪里。

- [美国为什么花了 37 年才销毁库存化学武器？](https://computer.rip/2026-11-22-mass-destruction-of-weapons.html)

> 从国会在 1986 年下令，到最后一批库存在 2023 年销毁，裁军经历了一代人的时间。文章从各地库存写到设施关闭，以及当地社区何时能重新使用这些土地。

## Agent 工程

- [FreeHand：模型越强，Agent 框架就该管得越少吗？](https://microsoft.github.io/FreeHand/)

> 微软研究院等团队把 Agent 框架简化为 Shell、可自行整理的对话历史和资源计量，让模型自己决定工作流。在作者的对照评测里，前沿模型用 FreeHand 表现更好、成本更低；换成较弱的模型，原厂框架反而占优。

- [智能体能查原始日志，还需要提前整理笔记吗？](https://hatchery.build/blog/the-bitter-lesson-for-agent-memory)

> Hatchery 让智能体用 SQL 和全文搜索回查自己的历史记录，再比较任务之间多整理一份笔记能带来多少收益。在这组跨会话数据库任务中，部分较弱模型借助笔记提高了成绩，受测最强的两个模型则直接查日志就取得了相当的成绩。

- [让编码 Agent 多写测试，代码就更可靠吗？](https://danluu.com/agentic-testing/)

> Dan Luu 让 Agent 用 Rust 实现同一个 Zstd 压缩程序，对照了 26 种提示和 4 个测试 Skill。要求使用 TDD 后，Agent 写了约两倍的测试，却仍漏掉关键边界条件。作者翻开失败样例，检查这些测试究竟测到了什么。

- [Copilot Fusion：编码 Agent 什么时候值得换模型？](https://blog.github.com/ai-and-ml/copilot-fusion-1-among-coding-agents-at-one-third-the-cost/)

> Copilot Fusion 每轮选择模型、推理强度和协作方式：多数轮次交给单模型，长而可验证的任务才引入复核或升级。为避免换模型导致长会话重新处理历史，它默认保留主模型，让评审只读并返回反馈。在 12 月 4 日的 Artificial Analysis 榜单快照中，Fusion Max 排名第一，按 API 标价估算的单任务成本约为 Claude Code 搭配 Opus 5.5 Max 的三分之一。

## 模型选用

- [Gemini 4 Neon 在哪些评测上赶上了 Claude？](https://x.com/i/trending/2127137775757750628)

> 这条 11 月底的热点汇总了 Gemini 4 Neon 与 Claude Opus 5.5 的综合能力、编程表现和成本数据。在当时的 Artificial Analysis 智能指数上，两者分别得到 61 分和 59 分。

- [已经有了 Codex 和 Claude Code，为什么还有人留下 OpenClaw？](https://www.reddit.com/r/openclaw/comments/1y65xsh/is_openclaw_still_relevant/)

> 一位用户说，如果模型供应商涨价，他只要给 Agent 换个模型，原有的日常任务就能接着跑。评论区里，这些关于迁移成本的亲身经历，解释了私人 Agent 框架在模型之外提供了什么。

- [Google AI Ultra 接入 OpenClaw 等七款编程助手](https://blog.google/innovation-and-ai/technology/developers-tools/google-ai-ultra-eligible-coding-agents/)

> Google 开放试点，让个人 Ultra 订阅者在 OpenClaw、Pi 等七款工具中调用 Gemini 4。这些工具共用独立的月度额度，授权仅限模型推理，不会授予读取 Gmail 或云盘的权限。

## 本地推理

- [用 Strata 在消费级显卡上运行 Qwen4-35B-A3B](https://linux.do/t/topic/3304850)

> 一张显卡装不下整个模型时，哪些数据值得留在显存里？作者用 Strata 部署量化版 Qwen4，拆开说明预填充和逐词生成的瓶颈，并给出在显存与系统内存之间分配专家权重的配置。文中建议从 32 GB 内存和 8 GB 独立显存起步，统一内存设备另有说明。

- [用 RTX 4060 笔记本上的 Qwen4 写一个赛车游戏](https://linux.do/t/topic/3304211)

> 作者用 Strata 在配有 32 GB 内存的 RTX 4060 笔记本上运行量化版 Qwen4，再用 OpenCode 做出一个 3D 赛车网页游戏。第一版地面闪烁、左右转向颠倒，第二轮按反馈修好，全程约 80 分钟，平均每秒生成 42 个 token。

- [RTX 5070 Ti 配 96 GB 内存，跑 Qwen4 有多快？](https://linux.do/t/topic/3319925)

> 作者用 Basalt 在这台机器上部署 NVFP4 量化版 Qwen4，设置了 512K 上下文，报告平均每秒生成 220 个 token。文中还列出此前使用 Strata 的结果，两次测试同时更换了模型和量化格式，速度差距无法单独归因于推理引擎。

- [本地 Qwen4 能接手多少开发工作？](https://blog.klabbet.com/2026/12/07/local-llm-development-is-here/)

> 作者用本地 Qwen4 和 Copilot 选出的 GPT 做同一个前后端任务。Qwen4 出方案略快，但实现用了 89 分钟、返工 10 次，GPT 则是 58 分钟、返工 4 次。作者把差距归因于需求没说透，建议让强模型先澄清需求并制定方案，再把边界清楚的实现交给本地模型。这套分工是建议，文中没有实测。

## 加群交流

添加好友，备注“加群”

![refned_x](/img/a/refined-x.jpg)

## 前端周刊

更新内容请访问[《前端周刊》](https://frontend-weekly.com/)
