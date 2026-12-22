# 规格与架构决策入口

当前阶段：**20 项方向及 F01–F03 均已确认，进入模块规格细化**。已确定单 SQLite、Git 原文入口与分域暂停；本次遵循 `spec-driven-development`，沿用本仓库现有 `spec/`，不另建平行规格系统。

2026-11-28，统一服务已升级至 `d26aa0c` 并切换为单 SQLite。日常操作见 [统一服务使用指南](../docs/usage.md)，部署、验收和剩余事项见 [实施进展](../docs/implementation-progress.md#2026-11-28-生产迁移与上线)。

## 正式存放位置与代码版本

本组必要文档正式保存在 `/Users/dynamic/Documents/GitHub/yuxu-dynamic`，后续从这里维护和查阅；临时 worktree 不作为文档归档入口。2026-11-21 从 `feat/unified-workbench` 的 `87de5eb` 文档状态迁入，包含全部 Q01–Q20 与 F01–F03 答复。

迁入时本 checkout 的源码仍在 `feat/podcast-analysis`（`27bcc0b`）；统一实现和已审查代码为同一 Git 仓库内的 `feat/unified-workbench` / `bd97b8b`。本次只迁文档，没有切换分支或迁入源码。文档中的 `apps/server/`、`modules/secondbrain/`、`packages/workbench-ui/` 及根 pnpm 命令描述统一实现版本，不能据此在旧源码 checkout 运行。

未出现在当前 checkout 的源码/模块文档以 `bd97b8b:<仓库相对路径>` 标注，可直接从本仓库查看：

```bash
git show bd97b8b:modules/secondbrain/docs/DOMAIN.md
git show bd97b8b:modules/secondbrain/docs/SYNC.md
git show bd97b8b:apps/server/src/config.ts
```

审查快照原样保留，其中的临时路径是历史证据；当前需求以本目录的答复与决策记录为准。

## 当前文档分工

| 文档 | 状态与用途 |
|---|---|
| [能力划分](../CAPABILITY-MAP.md) | 按用户方向更新；稳定模块 ID、职责和依赖的技术解释 |
| [20 项用户答复](architecture-alignment.md) | Q01–Q20 全部记录，保留 Q18/Q19 改写原文与 F01–F03 |
| [架构决定与实现差距](architecture-decisions.md) | D01–D20 已确认方向及解释；明确单实例数据库、CLI 收窄和维护语义 |
| [实现事实与验证基线](../docs/architecture-baseline.md) | 描述 `bd97b8b` 实际情况，不自动等同目标架构 |
| [五轴审查快照](../docs/reviews/review-yuxun-unified-five-axis-2026-11-21-001.md) | 原报告逐字节保留；R1–R10 / S1 是发现，不是已修复或批准的技术方案 |
| [审查到验收条件的映射](../docs/review-traceability.md) | 将问题映射到已选方向，具体行为边界/参数仍待规格审阅 |
| [原融合实施范围](../docs/unified-workbench-plan.md) | 首轮实现的历史计划；不作为下一阶段批准依据 |
| [实现与部署进展](../docs/implementation-progress.md) | 追加记录，区分“测试通过”“已部署供检查”“用户验收” |
| [UI 路由与交互](../docs/ui-route-map.md) | 首轮实现的路由、共享展示和行为契约 |
| [迁移与回滚](../docs/unified-deployment.md) | 操作参考及已知限制，不自动授权部署或后台开启 |

## 待评审的下一阶段提案

[个人数字工作空间 · 总体设计 v0.2](personal-workspace-design.md) 整合五层架构、本地与远程 Server、数据契约和恢复方案。[离线交互评审版](personal-workspace-design.html) 可在浏览器中切换运行场景，填写 S1–S9 并导出评审意见。两份文件对应同一版设计。

[个人数字工作空间 · 完整规划与评审](personal-workspace-plan.md) 根据 [PW01–PW18 逐题答复](personal-workspace.md) 提出 Mac 端资料检索、人工归档和工具集成方案。首版范围与数据权限待评审，现有工作台及架构决定保持不变。

[Mac 菜单栏客户端与小互订阅开发方案](mac-menubar-development-plan.md) 包含 [Electron 与 Tauri 2 + Rust 评估](mac-menubar-development-plan.md#框架评估)、M0–M7 任务、数据契约、验收和回滚计划。独立开发工作区已有 Electron 0.1.0 本机试用版，原方案保留撰写时的状态。

[Yuxun 个人信息中心开发方案](continuous-research-plan.md) 分三个版本交付持续更新、每日简报和专题复用。T1–T4 已有独立开发版，真实来源、生产推送与上线仍待确认。

## 原业务规格保留

- [Taskbase 已确认业务范围](taskbase-current-spec.md)：保留其日期、需求 ID 和维护者决定；其中旧多进程拓扑、工作目录与版本是历史事实。
- [转写 v2](transcription-v2.md) / [开发方案](transcription-v2-development-plan.md)：业务质量与兼容约束继续追溯。
- [播客解读规格](podcast-analysis-functional-spec.md)：原稿、引用、质量及成本约束。
- 知识模块领域文档（`bd97b8b:modules/secondbrain/docs/DOMAIN.md`） / ADR 0012（`bd97b8b:modules/secondbrain/docs/adr/0012-unified-host.md`）：导入模块的原边界和当时组合决定。

旧文档中“不恢复归档 apps/packages”指历史废弃平台；不禁止本轮已实现的 `apps/server/` 组合层与 `packages/workbench-ui/`。发现冲突时标明日期和适用范围，不覆盖旧业务批准记录。

## 下一次规格如何产生

1. 已收到并记录 Q01–Q20 与 F01–F03；保留原答复及日期，无需重复选择。技术规格继续明确接口、存储资源注入和事务边界，未定参数不能当成用户已选值。
2. 根据确认的模块边界，在本目录分别编写 `SPEC-<module-id>.md`，包含目标、命令、结构、风格示例、测试、Always/Ask First/Never、可验证成功条件和未决问题。
3. 模块规格由用户审阅后再进入 Plan → Tasks → Implement；现有实现不免除新架构变更的确认。

20 项回答不是代码变更或生产迁移；本轮尚未生成完整模块 SPEC 或下一阶段修复任务。用户 Q20 已授权在确认范围内自动修复/测试，不逐项重新请求许可；改变架构、数据边界和上线仍给出具体方案确认。用户此前对实现、停机、启动的授权仍对其原范围有效；本次问题不追溯撤销这些授权，也不扩展它们。
