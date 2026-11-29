# LabOrbit 研究助手的 GPT-6.2 配置

个人浏览器中保存的 OpenAI 项目密钥用于日常论文阅读和实验讨论。默认模型为 `gpt-6.2-sol`，推理深度为 `medium`。对照多篇论文或推敲复杂实验设计时，可以选择 `gpt-6.2-astra`，初始推理深度为 `high`。两个模型都接收文字和图像。按标准短上下文费率，每百万输入和输出 token 分别为 Sol 的 2 和 10 美元、Astra 的 8 和 40 美元。[Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol) · [Astra](https://developers.openai.com/api/docs/models/gpt-6.2-astra)

## 配置升级

新浏览器从 OpenAI 官方预设开始。原先使用官方接口和内置 4o 或 4o mini 的配置会在读取时升级一次。已有密钥、接口地址、系统提示词及额外的模型条目继续使用。原先选中 4o 的成员需要为 Sol 单击一次「测试连通性」，旧模型的测试结果只证明旧模型的项目权限。自定义接口与其他服务商继续按原配置工作。

## 请求与验证

| 用户操作 | GPT-6.2 请求 | 验证方式 |
| --- | --- | --- |
| 测试连通性 | 低推理深度，最多 256 个完成 token，收到文本后显示成功 | 检查请求体、空回复和浏览器反馈 |
| 普通对话和 arXiv 研读 | 通过原有 Chat Completions 接口流式返回，使用所选模型和推理深度 | 检查流式增量、Sol 和 Astra 切换及刷新 |
| 文献翻译、海报和日程提取 | JSON 模式使用低推理深度，调用方的输出上限传给 `max_completion_tokens` | 检查 JSON 请求、视觉输入和其他服务商的请求格式 |

GPT-6.2 请求省略 `temperature`。界面仅显示模型支持的推理档位。保留已有的 SSE、浏览器会话历史和 JSON 解析就能支持这三条工作流。[OpenAI 部署指南](https://developers.openai.com/api/docs/guides/deployment-checklist)

此次更换模型沿用项目的个人密钥和浏览器直连方式。调用继续使用 API 项目的处理层级和数据策略。应用在浏览器维护对话，平台搜索也在发起模型请求前完成。此次没有新增托管会话、远端工具、WebSocket、压缩历史、显式缓存或额外的数据存储，也没有为 API 项目指定数据驻留区域或零保留策略。

前端测试覆盖旧配置迁移、连通性探测、流式对话和 JSON 请求。Edge 浏览器回归使用隔离的 LabOrbit 成员和模拟的模型响应，费用和个人项目的模型权限由该项目的真实连通性测试确认。

