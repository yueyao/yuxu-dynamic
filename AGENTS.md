# 项目协作说明

当前有效工程是 `taskbase/`，旧版 `apps/`、`packages/` 已归档到 Git 标签/分支 `archive/pre-taskbase-20261106`。

- Web 文档：`taskbase/docs/web.md`
- CLI 文档：`taskbase/docs/cli.md`
- 架构：`taskbase/docs/architecture.md`
- 迁移审计：`taskbase/docs/legacy-migration-audit.md`

开发时从 `taskbase/` 运行命令；不要在新代码中重新引入旧平台目录。

## 统一项目文档

统一服务的正式文档入口为 [spec/README.md](spec/README.md)、[CAPABILITY-MAP.md](CAPABILITY-MAP.md) 与 [架构决策](spec/architecture-decisions.md)。Q01–Q20 与 F01–F03 均已答复，后续在此仓库维护；不在临时 worktree 另立文档归档。

本 checkout 迁入时仍在 `feat/podcast-analysis`；统一实现源码在 `feat/unified-workbench`（基线 `bd97b8b`）。原“不要重新引入旧平台目录”针对已归档旧平台，不否定统一分支的组合入口。按实际 checkout 选择命令；不要仅因文档出现根 pnpm 或 modules 路径就认为源码已经迁入。

目标边界：单 Node 进程/端口、单 SQLite 文件且业务表与仓储接口独立；raw 主要由本机或未来其他应用生产，以 Git 为入口，本 server 不做知识原文上传；任务/审核状态归数据库。暂停遵循已确认 F03：模型任务收尾、Mac ASR 尽快停并保留已存分段、审核提交完成或回滚。维护模式允许手工任务、禁止新的自动任务。

保留五轴审查原文，后续状态在 `docs/review-traceability.md` 记录；文档迁入不表示发现已修复。Q20 已授权确认范围内修复与测试自主推进；架构、数据边界和上线按具体审阅结果执行。文档变更校验本地链接、代码围栏与 `git diff --check`；不把历史测试数量当本轮执行证据。
