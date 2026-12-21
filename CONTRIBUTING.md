# Repository Guidelines

本指南适用于当前分支的 [Taskbase](taskbase/README.md)。统一服务的目录和根级命令见[架构文档](spec/README.md)，使用前请核对所在分支。

## 代码与资源

从仓库根目录执行 `cd taskbase`。下文的命令和代码路径均以此目录为准。

- `src/main.ts` 启动平台 API，`src/cli.ts` 提供命令行入口。任务存储和调度逻辑分别见 `src/store.ts` 和 `src/cron.ts`。
- `src/podcast/`、`src/transcription/` 和 `src/analysis/` 分别处理采集、转写和解读。
- `web/` 包含 Web 服务，页面、样式和浏览器脚本放在 `web/public/`。
- `test/` 存放测试，复用的样例数据放在 `test/fixtures/`。

## 本地启动

使用 Node.js 24 或更高版本。Node 直接运行 TypeScript，无需构建。

1. 运行 `npm ci`，按锁文件安装依赖。
2. 在本地环境设置 `TASKBASE_OWNER_PASSWORD`。首次启动时运行 `npm run bootstrap` 初始化所有者。
3. 在两个终端中设置相同的密码，分别运行 `npm run server` 和 `npm run web`。API 默认监听 3333 端口。打开 [本地 Web](http://127.0.0.1:3334/)，使用 `owner` 登录。

请勿提交密码、Worker Token 或本地数据库。

## 编码约定

使用两空格缩进、单引号和分号。函数和变量用 camelCase，类和类型用 PascalCase，多词文件名用短横线连接，如 `worker-sdk.ts`。相对导入保留 `.ts` 后缀，纯类型使用 `import type`。项目未配置统一格式化工具，请沿用相邻代码的排版。

## 测试与验证

使用 `node:test`，文件名遵循 `test/*.test.ts`。例如，修改调度规则后可先运行 `node --test test/cron.test.ts`。修复缺陷时加入能复现原问题的回归测试。

按 [CI 工作流](.github/workflows/taskbase.yml) 准备 FFmpeg 和 Chrome。当前 CI 未设置覆盖率百分比门槛。

| 命令 | 用途 |
| --- | --- |
| `npm run typecheck` | 检查 TypeScript 类型，不生成文件 |
| `node --check web/public/app.js && node --check web/public/pagination.js` | 检查浏览器脚本语法 |
| `npm test` | 运行 TypeScript 测试套件 |
| `npm run smoke:web` | 使用本机 Chrome 和临时数据库验证页面操作 |

## 提交与拉取请求

提交信息沿用 `类型(范围): 摘要`，例如 `fix(web): 修复转写队列刷新`。跨模块文档更新可省略范围，使用 `docs: 更新贡献指南`。

拉取请求中说明行为变化和本次实际执行的检查，关联相关议题。界面变更建议附截图。修改文档时检查本地链接、代码围栏并运行 `git diff --check`，暂存后用 `git diff --cached --check` 复查。
