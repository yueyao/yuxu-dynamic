# yuxu-dynamic

当前有效工程：[Taskbase / Yuxun CLI](taskbase/README.md)。

## 目录

```text
taskbase/   任务平台、播客应用、Web、CLI、Mac Worker
spec/       需求文档
```

## 文档

- [当前项目规范与验收审查（范围已确认）](spec/taskbase-current-spec.md)
- [Yuxun Web 使用文档](taskbase/docs/web.md)
- [Yuxun CLI 使用文档](taskbase/docs/cli.md)
- [Taskbase 文档导航](taskbase/docs/usage.md)
- [腾讯云部署](taskbase/docs/deploy-tencent.md)

## 统一服务架构与审查文档

统一项目的必要文档已归入本仓库，入口为 [规格与架构决策](spec/README.md)。包括 [能力划分](CAPABILITY-MAP.md)、[用户架构答复](spec/architecture-alignment.md)、[决策记录](spec/architecture-decisions.md)、[实现基线](docs/architecture-baseline.md)、[五轴审查](docs/reviews/review-yuxun-unified-five-axis-2026-11-21-001.md) 与 [审查追踪](docs/review-traceability.md)。

本 checkout 的源码仍属于 Taskbase 分支；上述文档对应统一实现分支 `feat/unified-workbench`（代码基线 `bd97b8b`）。本次只迁入文档，未切换源码；文档中的统一目录和根级命令应在对应代码版本使用。后续文档在本仓库维护，不以临时 worktree 作为归档入口。

## 旧代码

旧版 `apps/`、`packages/`、`deploy/funasr/` 等实现已从当前树移除。

- 历史与归档：`archive/pre-taskbase-20261106` 标签/分支
- 可迁移能力已进入 `taskbase/`：安全下载、Provider、切片检查点、FunASR 部署
- 遗留的时间任务、旧 CLI 发布流程属于废弃能力

这样做是为了让仓库只保留当前可运行的 Taskbase，而不是同时维护两套平台实现。
