# 播客解读部署记录

部署开始：2026-11-18；最终兼容修复及复查：2026-11-19。用户明确要求部署。当前分析功能已在既有腾讯云服务启用，仍由用户从 Web 手动触发，不自动分析已有原稿。

## 当前版本和入口

| 项目 | 实际值 |
| --- | --- |
| Web 入口 | <http://43.156.253.152/> |
| 功能入口 | 原稿阅读页 → 摘要与解读；任务 → 解读任务 |
| 当前运行提交 | `409cb944be8180eb6988756641e5f8208956ae17` |
| 功能提交 | `44543439f911353eaab089445ef8b0bbffa42da5` |
| 当前运行目录 | `/opt/taskbase` → `/opt/taskbase-release-409cb94` |
| 原发布目录 | `/opt/taskbase-release-39078c7`，保留 |
| 中间发布目录 | `/opt/taskbase-release-4454343`，保留 |
| 最终发布包 SHA-256 | `8aa7a7e803b55a1244fec2eac05b33ff3da35699ac53cc8674fd838f4a208d54` |
| 模型 | DeepSeek 官方 `deepseek-flash`，关闭 thinking，JSON 输出 |
| 提示词版本 | `podcast-analysis-2.0.2` |
| Git 状态 | 两个运行代码提交已本地保存于 `feat/podcast-analysis`；本次部署未推送 GitHub |

发布包来自明确提交的 `taskbase/`，排除了密钥、本地配置、音频、试验数据库和产物；未纳入根 README 的预存改动或 `spec/tools/`。服务器依赖锁文件与新包一致，复用现有依赖，未新增 npm 依赖或执行安装脚本。

## 执行与数据保护

1. 预检三个原有服务运行正常，无 queued/running/recovering 任务，转写队列 active=1、paused=0；285 份转写稿（v1=284、v2=1）。生产依赖审计无已知漏洞。
2. 核验上传包 SHA-256；保存在线 SQLite/WAL 和登记产物备份，逐个验证产物摘要；在独立新目录恢复并迁移 `analysis_` 表，原有所有表数据摘要保持一致。
3. 将 DeepSeek Key 通过 SSH 加密标准输入写入 `/etc/taskbase/analysis-worker.env`，权限 600、所有者 dsh。只由分析 Worker 读取；在服务器验证官方模型认证成功。注册新 App `podcast-analysis`，原 App 的 Worker Token 摘要不变。
4. 暂停转写队列、保存最终备份、切换发布符号链接，启用 `taskbase-analysis-worker.service`，启动现有服务，恢复原队列状态。
5. 通过正式 Web 会话执行线上短稿验证。随后发现公网 HTTP 没有 `crypto.randomUUID()`，补充 `getRandomValues()` 请求键兼容实现，测试先失败后通过，提交为 `409cb94`。再次备份后只重启 Web；后端源码未改，保留已生成结果。

密钥不在 Git、发布包、Web 生成配置或导出中；针对部署后 Web/分析 Worker 日志的精确密钥扫描无命中，扫描过程不输出日志正文或密钥。未更改 nginx、防火墙、其他站点或本机 Mac 转写 Worker。

## 线上真实验证

样本沿用用户已授权的 137.731 秒、709 字符 v2 活动预告稿：

| 项目 | 结果 |
| --- | --- |
| 标题 | 这也能赚钱？狭缝里的脑洞与野生新路子｜成都故事开放麦报名 |
| transcript_id | `transcript-ca9e3d29-75e4-4f23-87cb-863c1d3a75f9` |
| analysis_id | `analysis-fd6775b9-53c1-45c2-9981-24ae05458f14` |
| 平台 task_id | `9a2f14c0-15ef-46ee-a77f-071ddf8f97ac` |
| 平台终态 | succeeded |
| 业务终态 | review（待审），error=null |
| 提交至验证完成 | 61.233 秒 |
| 实际请求数 | 11 |
| 提供方报告 token | 输入 23460 / 输出 12728；未知用量请求 0 |
| 参考费用 | US$0.0223116，按此前记录的峰值 cache-miss 单价估算，不是实际账单 |
| 产出 | 3 段综合摘要、3 个主题、关键原文和阅读边界 |
| 引用验证 | 42 个实际引用通过接口逐项与固定快照比对 |
| 下载产物 | Web Markdown 与平台产物 SHA-256 相同：`5ee83aba1978b1c964897becc21a60967c334f7d3f0f4312ff2283d70703b425` |

可登录后打开[这份线上试验稿](http://43.156.253.152/#/analysis?transcript_id=transcript-ca9e3d29-75e4-4f23-87cb-863c1d3a75f9&analysis_id=analysis-fd6775b9-53c1-45c2-9981-24ae05458f14)。本次没有为验证追加重试生成。

待审原因包括摘要日期矛盾表达不够清晰、疑似错字处理不一致，以及逐主题模型核对上下文不足造成的无法核对提示。系统保留草稿与原因，未进入默认可用稿集合。模型检查仍可能误报或漏报，待审/机器结构检查不代表人工内容批准；此前本地质量限制见[真实模型测试](podcast-analysis-live-test-20261118.md)。

## 部署后检查

- API / Web / Podcast Worker / Analysis Worker 均 active/running，ExecMainStatus=0，NRestarts=0；分析服务已设置开机启动。
- 公网 `/api/health` 返回 `{"ok":true}`；登录、分析预检和 Worker 在线通过；原 v1/v2 选择及读取正常。
- 未登录正文/下载返回 401，无关联的引用返回 404。生产配置不向 Web 返回 Key。
- 285 份原稿所有原字段摘要与部署前完全相同；SQLite integrity_check=ok；队列 active=1、paused=0，无遗留活动任务。三个 App 的 Worker 均在线，包括原 Mac 转写 Worker。
- 独立临时 Chrome 通过加密 SSH 隧道验证生产登录、待审状态、完整正文、引用弹窗、390px 无溢出及任务列表，控制台异常为 0；截图存本地被忽略目录。
- 发布前完整测试 116/116、类型/语法/差异检查及本地 Chrome 冒烟通过。生产页面经 SSH 隧道的普通 HTTP 测试域名加载后，实测 `isSecureContext=false`、`crypto.randomUUID` 不存在而请求键仍合法。测试环境直接浏览器访问公网地址返回 `ERR_BLOCKED_BY_CLIENT`，因此没有将它记为直接公网浏览器通过；公网健康接口已独立通过，完整页面及非安全上下文行为通过隧道验证。证据保存在本地 `browser-result.json`。

本次验证了端到端运行和状态保护；未完成多人长访谈、跨块语义完整性与内容质量全量验收，也未验证高并发容量。

## 备份与回滚

服务器记录位于 `/var/backups/taskbase/`：

- `analysis-4454343-preflight/`、`analysis-4454343-rehearsal/`：备份、恢复与迁移演练。
- `analysis-4454343-final/`：第一次切换前的最终数据与产物备份。
- `analysis-4454343-configs/`、`analysis-4454343-activation.json`：原服务配置、数据摘要与队列原状态，权限受保护。
- `analysis-4454343-verification.json`、`analysis-4454343-article.md`、`analysis-4454343-calls.json`：生产试验及用量记录。
- `analysis-409cb94-final/`：含线上待审稿的前端兼容修复前备份。
- `analysis-409cb94-deployed.json`、`analysis-409cb94-final-status.json`：最终版本与服务/数据复查记录。

健康或现有功能异常时先停止分析 Worker，再在无在途任务的情况下短暂停止 Web，将 `/opt/taskbase` 原子切回保留的旧发布目录并启动服务、恢复队列状态。需要完全回退本功能时使用 `/opt/taskbase-release-39078c7`，同时停用分析 Worker；新增 analysis_ 表与产物可保留，旧版不依赖它们。

不要直接恢复旧数据库覆盖上线后新增数据。备份恢复已在新目录演练；若确需数据库回滚，须先处理新增任务/稿件的保留方式。未实际在生产执行数据恢复或回滚。
