# 予栩个人数字工作空间

本分支用于评审 v0.2 设计方案。目标是在 Mac 上统一查找和阅读本地资料与知识库，按需摘录和归档，并由用户决定哪些内容进入 Git。

## 目录标准 v1.0

两份目录标准已定稿，可从[本地资料目录标准](spec/workspace/README.md)和[知识存档目录标准](spec/archive/README.md)开始。配套的[AI 提示词与 Codex 技能](spec/archive/PROMPTS.md)以及[离线双标准页面](spec/archive/index.html)可用于试用。文档只提供通用规范与合成示例，不迁移本机资料。

## 阅读与评审

1. 阅读[总体设计](spec/personal-workspace-design.md)，了解五层架构、本地服务与远程 Server 的职责、数据流和恢复策略。
2. 用浏览器打开[离线交互评审版](spec/personal-workspace-design.html)，在第 4 章对照运行场景，在第 12 章填写 S1–S9。关闭页面前导出评审意见。通过 GitHub 访问时请先下载 HTML。
3. 对照[需求与原始答复](spec/personal-workspace.md)、[实施计划](tasks/plan.md)和[验收清单](tasks/todo.md)，核对范围与交付顺序。

工作空间应用仍处于设计阶段。目录标准和配套工具可独立使用。本分支合并到代码分支会同时带入旧文件的删除记录。
