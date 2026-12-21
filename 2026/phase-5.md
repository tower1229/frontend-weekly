# 前端周刊：2026-5 期

[![梦莲湖，班夫国家公园，加拿大](/img/bing/20261221.jpg)](https://www.bing.com/search?q=%E6%A2%A6%E8%8E%B2%E6%B9%96+%E7%8F%AD%E5%A4%AB%E5%9B%BD%E5%AE%B6%E5%85%AC%E5%9B%AD&form=hpcapt&mkt=zh-cn)

摄影：sara_winter/Getty Images。

## 技术实践

- [蚁群模拟器：简单规则如何产生复杂行为](https://antcolonysimulation.com/)

> 每只蚂蚁只遵循简单的行为规则，整个蚁群却能逐渐建造出复杂的巢穴和通道。这个交互式模拟器还允许你追踪个体的学习过程，观察技能如何在群体中传播。

- [Cryptographic Risk Atlas：可追溯的密码风险图谱](https://github.com/tower1229/cryptographic-risk-atlas)

> 这个开源项目按算法、协议和使用场景整理经典与量子密码风险，并把风险判断关联到原始标准和技术资料。查到一个算法名称后，还可以核对这条判断适用于什么场景。

## 行业周边

- [The ClawCast #19：Logan Kilpatrick 谈 Gemini、评测和个人 Agent](https://www.youtube.com/watch?v=o0OMpQ8Z6Eo)

> Google DeepMind 的 Logan Kilpatrick 做客 OpenClaw 官方播客，从 ShellBench 聊到一个更难量化的问题：模型的交互风格到底该怎么评测？节目也谈到让本地 Agent 接入 Google Workspace，以及在 OpenClaw 中使用 Google AI Ultra 订阅的试点。

## Agent 工程

- [Google 发布 Gemini Decision 2](https://blog.google/innovation-and-ai/models-and-research/gemini-models/gemini-decision-2/)

> Agent 点击按钮前，怎么确认屏幕上已经出现了预期的界面？Gemini Decision 2 可以直接读取截图、音视频和 PDF，一次回答多个预设问题，返回各选项的概率。

- [Nemotron 3.5 Decision：编码 Agent 何时可以换小模型接手？](https://huggingface.co/blog/nvidia/nemotron-decide-handoff)

> 强模型先排查问题，Switchyard 在每次工具返回后判断主要不确定性是否已经解决，再决定要不要把剩余工作一次性交给更省钱的模型。相比全程用强模型，Terminal-Bench 2.1 的执行模型 API 支出下降 44.2%，解题率相近；DeepSWE 1.1 则以 2.95 个百分点的解题率下降换来 39.0% 的支出节省，两组数字均未计入路由模型开销。

- [OpenClaw 如何在用户离开后整理长对话](https://docs.openclaw.ai/releases/2026.12.12)

> OpenClaw 会在空闲时为符合条件的长对话准备摘要，并尝试保存值得长期保留的细节。等用户回来，如果提示词缓存仍然有效，就沿用完整对话，缓存过期后才用上备好的摘要。

- [DreamWiki：让不同 AI 工具共享个人记忆](https://linux.do/t/topic/3380736)

> 作者使用 Git 和 Markdown 保存个人记忆，通过后台任务将零散对话整理成知识卡片，检查冲突并隔离未经审核的外部内容。切换 AI 工具后，仍可继续使用同一套个人知识库。

- [idid：从 AI 编程会话中还原项目进度](https://linux.do/t/topic/3354421)

> [idid](https://github.com/useidid/idid/blob/main/README.zh-CN.md) 将多台电脑上不同编程助手的历史会话汇入本地 SQLite 数据库，按项目和事项整理工作进展，生成阶段报告，并支持从分析结论追溯到原始对话。

- [HarnessKG 怎样验证一次记忆修改是否有用？](https://arxiv.org/abs/2612.19018)

> 研究者固定模型权重，反复修改外部知识超图的内容和结构，只保留在验证集上有改进的版本。把筛选出的知识超图原样交给另一个模型后，后者的平均准确率也有所提高。

- [单一模型开发的隐形风险](https://linux.do/t/topic/3368852)

> 作者发现，GPT-6.3 Astra 在重构方案中漏掉了核心业务逻辑，还给出了看似合理的删减理由。文中建议把不同模型的交叉审查提前到架构设计和核心功能实现阶段。

- [Agent 压缩上下文或换会话后，忘掉什么最要命？](https://www.reddit.com/r/openclaw/comments/1yiotid/when_your_agent_compacts_or_starts_a_new_session/)

> 一位 OpenClaw 用户发现，Agent 换会话后忘了此前的决定和纠正，直到重犯才察觉。评论里有人在压缩前先做会话复盘：把该记住的事实写进记忆，把可复用的做法写进 Skill，也有人把项目决定直接记进项目文档或 Issue。

- [SmolSwarm：让小模型从成功协作中学习](https://huggingface.co/blog/smolswarm)

> Hugging Face 让多个 Qwen3.5-9B Agent 在共享留言板上交换思路、独立核验，再用成功的协作记录微调模型。在 AoPS 竞赛数学基准上，4 个微调后的 Agent 平均答题准确率为 76.0%，接近 16 个基座模型 Agent 的 74.6%，但只用了约五分之一的输出 token。这不等于实际服务提速，也不能直接外推到软件开发。

## 加群交流

添加好友，备注“加群”

![refned_x](/img/a/refined-x.jpg)

## 前端周刊

更新内容请访问[《前端周刊》](https://frontend-weekly.com/)
