# 播客解读开发计划

规格：../../spec/podcast-analysis-functional-spec.md。用户已要求按该规格开发，并选择 DeepSeek V4.1 Flash。2026-11-17 官方 pricing 文档确认 API 模型名称 `deepseek-flash`，当前版本 DeepSeek-V4.1-Flash-1017；不使用猜测的 v4.1 模型 ID。

## 固定决策

- 使用 DeepSeek 官方 HTTPS Chat Completions、JSON 输出、关闭 thinking，API Key 仅由独立分析 Worker 环境读取。Web 与 Worker 共享配置身份（无密钥）。不自动调用真实付费模型。
- 复用平台 App/任务/租约；分析 Worker 与服务端共享同机 SQLite，读取固定快照并保存暂存结果，Web Runner 在平台成功后校验并发布。CLI 不直接决定入库。
- 模型只输出结构化段落与片段引用；引文由程序取原文、Markdown 由程序生成，浏览器不渲染模型 HTML。
- 独立 analysis_ 领域表，输入快照不可变，调用用量先预留、响应丢失按未知计量保守扣减；预算参数可配置，默认有限。任务状态与保存状态分开。
- 原规格中手动触发、原文内解读、标准篇幅按本次“按照方案开发”视为授权范围。费用限制采用可配置 token/调用/超时上限，货币价格只作有日期的峰值估算，不承诺硬货币上限。
- 开发在 feat/podcast-analysis，保留 README 和既有未提交文件；不自动部署或外发原文。

## Task 1：原稿快照、分块、内容契约与安全导出

文件：src/analysis/contract.ts、markdown.ts、test/analysis-contract.test.ts。
先写失败测试并运行；覆盖 v1/v2 选择后的固定内容、无时间降级、超长段切块全覆盖、非法引用、直接引文程序提取、原文标签不猜身份。

## Task 2：生成记录与调用账本

文件：src/analysis/store.ts、config.ts、test/analysis-store.test.ts。
快照、修订、幂等键、活动去重、按创建顺序选默认、取消/发布竞态、暂存/正式结果分离、步骤指纹、调用预算/未知消耗。SQLite 事务与条件更新；先 RED 后 GREEN。

## Task 3：DeepSeek 客户端与分块生成

文件：src/analysis/deepseek.ts、prompts.ts、engine.ts、test/analysis-engine.test.ts。
验证官方参数、JSON/截断/错误处理；按块抽取、全局提纲、逐主题写作、最后摘要、结构化引用核验；限制重试/总预算，保存可续跑步骤。替身 API 证明正确调用与失败处理，不以此宣称真实文笔验收。

## Task 4：平台 Worker、Web Runner 与安全 API

文件：src/analysis/manifest.ts、worker.ts、runner.ts、web/analysis-api.ts，web/server.ts 最小集成。
任务输入只传 analysis_id/输入身份，Worker 同机读取；平台失联/重启、同键提交、完成后保存补偿、取消迟到响应、CSRF/登录/引用关联检查。新增 npm worker:analysis 与部署模板。以 HTTP 集成测试证明整条链路。

## Task 5：Web 阅读与操作闭环

文件：web/public/analysis.js、analysis.css、app.js，Web 静态映射。
原稿页生成入口、预检、进度、取消/重试/重新生成、历史、主题目录、引用抽屉、复制摘要/全文/下载、解读任务分页筛选；原有阅读不变。独立前端模块使用现有 DOM/API 风格，安全文本渲染。

## Task 6：验证、审查与交付文档

全部 Node 测试、类型检查、前端语法检查、Chrome 冒烟；执行一次全分支独立审查并修复必改项。记录 AC-01～30 的自动/浏览器/真实模型验证边界，更新文档和 ADR。真实调用需要有效 DeepSeek Key 和明确样本后才能验收，不能伪报。

## 验证命令（从 taskbase/）

- `node --test test/analysis-*.test.ts`
- `npm run typecheck`
- `node --test test/*.test.ts`
- `node --check web/public/analysis.js`
- `node --check web/public/app.js`
- `git diff --check`

## Review Focus

关注调用前预留与未知计费；平台成功/取消竞态；旧 Attempt 迟到写；引用字符范围/无时间降级；恢复是否重复计费；默认版本与选择的具体 transcript_id 是否一致；快照/步骤大小和 API 错误泄密；模型语义不能靠引用存在替代人工质量验收。
