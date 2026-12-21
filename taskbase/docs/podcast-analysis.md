# 播客综合摘要与原文解读

实现依据：[功能规格](../../spec/podcast-analysis-functional-spec.md)。用户在 2026-11-17 批准开发并指定 DeepSeek V4.1 Flash；调用官方模型 ID `deepseek-flash`。官方别名可能更新底层模型版本，记录中保留实际响应模型字段，不承诺别名永久锁定某个模型快照。

## 使用

1. 打开已保存的转写稿，选择要使用的 v1 或 v2，点击“摘要与解读”。没有指定版本的单集入口继续沿用现有 v2 优先规则。
2. 确认原稿版本、DeepSeek 云端处理和本次调用预算，手动生成。转写完成不会自动触发解读。
3. 页面可关闭，稍后从“任务 → 解读任务”找回。正文包含综合摘要、主题解读、可选关键原文和阅读边界。点击“依据”查看生成时的真实原文及相邻段落。
4. 可复制摘要/全文 Markdown、下载当前修订。重新生成、失败/待审重试都创建关联的新修订；旧稿与旧来源保留。普通生成复用同来源同配置的可用稿或活动任务。

每个来源同时最多一个活动任务。取消尽力中止后续操作；已经发出的模型请求仍可能收费。只有平台成功并完成业务保存的稿件进入可用集合。“待审”稿可读但不替换默认可用稿。模型复核和结构/引用检查均不能代替人工核对。

## 运行配置

分析 Worker 必须与 Web 在同一服务器上读取同一个 SQLite 文件；不能用远端空数据库运行。Node >=24，无新增 npm 依赖。

先通过原稿页的“注册解读应用”注册 `podcast-analysis`，保存一次性 Worker Token。也可在应用页管理或轮换。Web 的后台对账沿用 `YUXUN_OWNER_USERNAME` / `YUXUN_OWNER_PASSWORD` 服务凭据；普通会话不需要接触 DeepSeek Key。

Worker 环境至少配置：

```sh
YUXUN_URL=http://127.0.0.1:3333
YUXUN_DATA_DIR=/var/lib/taskbase
YUXUN_ANALYSIS_WORKER_TOKEN=对应应用的WorkerToken
DEEPSEEK_API_KEY=DeepSeekAPIKey
```

从 `taskbase/` 启动 `npm run worker:analysis`。systemd 示例在 [taskbase-analysis-worker.service](../deploy/tencent/taskbase-analysis-worker.service)，环境模板在 [analysis-worker.env.example](../deploy/tencent/analysis-worker.env.example)。实际环境文件应仅服务用户可读；不把密钥写入 Git、浏览器或日志。

本机运行时，`npm run worker:analysis` 自动加载 `taskbase/.env.analysis.local`，可参照 [.env.analysis.example](../.env.analysis.example) 配置。真实文件被 Git 忽略并且不在发布包文件范围内；权限须设为 `600`。仅分析 Worker 的 npm 启动命令加载此文件，Web/CLI 不加载。部署环境中已设置的变量优先于本地文件；systemd 继续使用 `/etc/taskbase/analysis-worker.env`。本地文件不会随 Git 上传到服务器，部署时需单独配置凭据。密钥不能写入普通生成配置、快照或导出；客户端用原生私有字段持有密钥，避免普通 JSON/调试打印暴露。文件权限与忽略规则无法防护已获得当前用户权限的进程，也不能撤回已发到聊天中的密钥；若已分享，应在提供方控制台轮换。

| 配置 | 默认值 | 含义 |
| --- | --- | --- |
| `YUXUN_ANALYSIS_MAX_TOKENS` | 400000 | 单修订已知+预留/未知 token 预算 |
| `YUXUN_ANALYSIS_MAX_CALLS` | 80 | 单修订全部阶段/修订/限流请求上限 |
| `YUXUN_ANALYSIS_OUTPUT_TOKENS` | 8000 | 单次最大输出 token |
| `YUXUN_ANALYSIS_CHUNK_BYTES` | 24000 | 抽取分块字节预算 |
| `YUXUN_ANALYSIS_REQUEST_TIMEOUT_MS` | 180000 | 单次 API 超时 |
| `YUXUN_ANALYSIS_TIMEOUT_MS` | 7200000 | 单执行实例生成超时 |
| `YUXUN_ANALYSIS_REPAIR_ATTEMPTS` | 2 | 单阶段内容修订次数 |

以上生成配置由 Web 冻结到记录，Worker 按该记录执行；改变预算应修改 Web 环境并重启 Web，再创建新修订。Worker 侧同名配置不覆盖既有记录。平台排队上限 1 小时，任务执行上限 6 小时，租约恢复最多 2 个 Attempt。限流最多退避重试两次（1s、2s），持续限流停止；响应丢失/服务端错误用量未知时不会自动重新请求。认证失败不重试。

## 数据与生成契约

`analysis_snapshots` 固定原稿正文、版本、标题、节目和来源段落；`analysis_records` 保存修订、配置、状态、草稿、正文；`analysis_steps` 保存可恢复步骤；`analysis_calls` 保存调用预留、返回模型、响应与用量；`analysis_requests` 保存意图幂等映射。备份时与其他 SQLite 数据一起保存，首版不自动清理历史。

流程：完整原稿分块抽取 → 必要时多层合并提纲 → 逐主题写作 → 综合摘要 → 对照引用原段复核 → 暂存 → 平台 Markdown 产物/完成 → Web 对账入库。每块先检查覆盖范围，未通过不会跳过继续发布。引文由代码提取原段；模型只返回来源 ID。普通段落明确区分原文转述与 AI 推论。

全文与结构化片段不一致时保全完整正文，降级为无时间段落；不猜测说话者。超过 2000 个 Unicode 字符的原段连续拆分，不推算拆分后时间。原文最多 2 MB、128 块；单次请求最多 240 KB。多层合并/预算仍可能拒绝极长或异常密集内容，并返回明确原因。

每次请求前使用输入 UTF-8 字节数加最大输出 token 保守预留，收到可靠 usage 后使用已知值。服务商未报告用量或响应丢失时保留预留并标为未知；取消后迟到响应仍可记录已发生用量，但不能发布正文。不同 Attempt 的草稿和检查点写入有状态校验。确认 429/401 拒绝的请求记为 0 个已报告生成 token，其请求次数仍入预算；服务商账单始终为最终依据。

此预算是调用前的本地约束，并非服务商货币硬上限。2026-11-17 官方峰值输入未命中缓存 US$0.30/百万 token，输出 US$1.20/百万 token；页面按最高单价展示保守参考。价格与底层别名可能变化，启用前核对官方文档。原文发送至 DeepSeek 云端，服务商留存条款需按实际账号约定确认。

## Web API

所有接口沿用登录会话；非 GET 操作必须提供 CSRF Token。

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/api/analysis/preflight?transcript_id=...&parent_id=...` | 当前原稿或前序快照预检，配置指纹、在线状态、预算及历史 |
| POST | `/api/analysis/register` | 注册独立平台 App，首次返回 Worker Token |
| GET/POST | `/api/analysis/records` | 分页筛选/幂等创建；创建包含 transcript_id、request_key、preflight_hash，选填 force/parent_id |
| GET | `/api/analysis/records/:id` | 精确修订、固定快照、正文/草稿和用量 |
| POST | `/api/analysis/records/:id/cancel` | 关闭平台任务并对账；终态完成先发生则保留完成 |
| GET | `/api/analysis/records/:id/references/:segment` | 验证该稿实际引用，再返回快照片段及邻段 |
| GET | `/api/analysis/records/:id/markdown?summary=1` | 下载精确修订；可仅导出摘要 |

重试原失败记录时传 parent_id 与 force=true，预检也使用同一 parent_id；原稿后来变化不会改变重试快照。仅复用原文/配置一致且已确认的抽取/提纲步骤；正文与复核重新执行，旧用量不清零。来源、配置或幂等意图改变返回冲突。

## 验证范围

自动测试使用可控 DeepSeek 替身和真实 SQLite/平台租约，不向外发送原文；验证流程、预算、引用、取消/恢复和安全接口。浏览器冒烟使用独立临时 Chrome、临时数据库和替身模型。运行 `npm test`、`npm run typecheck`、`npm run smoke:web`。

2026-11-18 已按用户授权执行一次真实短稿测试及修复后复测，详见 [真实模型测试记录](podcast-analysis-live-test-20261118.md)。138 秒活动预告的本地复测流程成功，48.056 秒，实际报告输入 25543 / 输出 9571 token；人工内容检查仍需修改，不能视为可发布质量。多人分歧、跨块长稿、叙事与错字/无时间样本仍需分别验收；不能以替身测试或这一篇短稿代替。功能随后按用户要求部署，当前运行版本与线上验证见[部署记录](podcast-analysis-deployment-20261118.md)；线上样本因内容疑点保存为待审。

官方参考：[模型与价格](https://api-docs.deepseek.com/quick_start/pricing)、[Chat Completions](https://api-docs.deepseek.com/api/create-chat-completion)、[JSON 输出](https://api-docs.deepseek.com/guides/json_mode)。
