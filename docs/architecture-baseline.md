# 当前实现事实与架构对齐基线

日期：2026-11-21；代码：`bd97b8b`；状态：`bd97b8b` 的实现事实。用户已在后续 [答复](../spec/architecture-alignment.md) 确认目标，差异见 [决策记录](../spec/architecture-decisions.md)；本文不随目标改变而把未实现功能写为现状。

## 1. 目标、明确要求与假设

用户明确要求合并第二大脑与 Yuxu 的服务端代码，业务层暂不融合，CLI 同步调整；允许讨论 UI 融合。随后授权实现、远程停机准备与启动供检查。

当前实现选择了单 Owner、单 Node 进程/HTTP listener、双 SQLite、共享登录/导航、知识 SSR 与 Taskbase 原生 JS、远端 Mac ASR。这些是代码事实。后续用户确认单 Owner/单进程，但数据库目标改为同一实例、UI 加强统一、CLI 收窄；其余边界见 D01–D20。尚未改变代码或实际双库布局。

现阶段没有跨域转写自动入库、统一搜索、统一任务/审核状态机或知识 CLI。若用户希望新增，先变更范围与模块契约。

## 2. 技术栈、结构与执行边界

Node 24 LTS、pnpm 10.34.5、TypeScript 5.9.3、tsx；HTTP 为 `node:http`，SQLite 为 `node:sqlite`。依赖精确版本以根锁文件为准。当前运行无需生成应用 dist；类型检查是 noEmit，不等于独立构建/打包验收。

```text
apps/server/src/          配置、组合宿主、生命周期、维护、目录锁
apps/server/test/         宿主与 CLI 集成测试
packages/workbench-ui/    共享展示，不持有两域业务状态
taskbase/src/             身份、任务/租约、播客/转写/分析、CLI 与 Worker
taskbase/web/             原 Web、持久会话、队列/分析 Runner
modules/secondbrain/      domain/contracts/app/adapters 与知识/写作入口
deploy/                   统一部署示例；真实环境配置不进入 Git
spec/                     需求与架构问题；待批准的规格入口
docs/reviews/             固定版本审查快照
```

```mermaid
flowchart LR
    browser[浏览器] --> nginx[nginx 公网入口]
    cli[CLI / Mac Worker] --> nginx
    nginx --> host[统一宿主 HTTP / 身份衔接]
    host --> tasks[Taskbase 任务与播客]
    host --> brain[Secondbrain 知识与写作]
    tasks --> taskdb[(taskbase.sqlite / artifacts)]
    brain --> braindb[(state.db)]
    brain --> files[Git vault / raw 文件]
```

两域没有直接业务导入。组合层拥有启动/停机和共享入口；数据库、队列、审批、模型配置和恢复规则仍分域。图描述当前实现；Q03 已明确要求单 Node 服务进程和单应用监听端口，不能再将常驻多业务进程作为默认方案。

### 数据权威与身份现状

- Taskbase 数据库保存账号、token 哈希、任务/租约/计划、业务记录；产物在文件目录。
- Secondbrain 数据库保存审核、任务、用量与写作版本等状态，vault/raw 保存知识文件与 Git 历史；不能仅凭 Markdown 重建所有运行/审核状态。
- 搜索索引为派生数据；刷新及删除一致性存在审查发现，详见 R3。
- 浏览器使用 Owner 会话，知识挂载接入 CSRF；远端 Worker 用 App 级凭据，不能把 Worker 配对等同 Owner 登录。
- `/v1`、`/api` 保留，知识挂载 `/brain`，健康检查 `/health`、`/readyz`，Owner 状态 `/v1/system/status`。

## 3. 可执行命令

在仓库根目录、Node 24 与 pnpm 已可用的环境执行。安装依赖与浏览器启动需相应环境权限；以下测试不应使用生产目录或真实模型凭据。

```bash
node --version
pnpm --version
pnpm install --frozen-lockfile
pnpm typecheck
pnpm check
pnpm test:integration
pnpm smoke:web
pnpm cli --help
pnpm cli:pack --out .client-build/yuxun-review
pnpm --dir modules/secondbrain docs:check
```

本地演示在全新临时数据中启动：

```bash
YUXUN_DEMO=1 YUXUN_PORT=3333 \
YUXUN_DATA_DIR=/tmp/yuxun-demo/tasks \
SECONDBRAIN_DATA_DIR=/tmp/yuxun-demo/brain \
SECONDBRAIN_VAULT_ROOT=/tmp/yuxun-demo/vault \
YUXUN_RUNNERS_ENABLED=0 YUXUN_PODCAST_WORKER_ENABLED=0 \
YUXUN_ANALYSIS_WORKER_ENABLED=0 SECONDBRAIN_WORKER_ENABLED=0 \
SECONDBRAIN_MAINTENANCE_ENABLED=0 \
YUXUN_OWNER_PASSWORD=local-demo-password pnpm start
```

这不是完全只读模式：平台 scheduler/sweep 仍启动（R7），人工操作仍可能写数据。演示目录必须与生产隔离。`pnpm cli:install` 是实际安装命令，不属于文档或常规测试检查。

## 4. 代码风格与契约表达

TypeScript strict、显式输入/输出类型、组合根负责配置读取。禁止为修复运行问题直接互相导入两个业务域。知识模块继续遵守自身 domain 无 I/O、app 仅依赖 domain/contracts 的规则。

下面是当前 配置实现（`bd97b8b:apps/server/src/config.ts`） 中的真实风格示例：命名表达行为，对非法值显式失败。

```typescript
function flag(env: NodeJS.ProcessEnv, name: string, fallback: boolean): boolean {
  const value = env[name];
  if (value === undefined) return fallback;
  if (value === '1') return true;
  if (value === '0') return false;
  throw new Error(`${name} must be 0 or 1`);
}
```

风格要求服务于可验证契约：有效配置应只有一个来源，复杂生命周期不要压成不可检查的单行，不把错误静默转成成功。审查中的结构建议尚未落实，也不要求为统一格式重写存量业务。

## 5. 测试策略与证据边界

| 层次 | 现有入口 | 应验证的行为 |
|---|---|---|
| Taskbase 单元/接口 | `taskbase/test/`，node:test | 身份、租约、队列、播客、CLI 与安装行为 |
| 知识模块 | 模块 `packages/*/test/`、`apps/*/test/`，Vitest | 领域规则、事务、Git、审批、模型替身与 HTTP |
| 组合集成 | `apps/server/test/`，node:test + tsx | 单宿主、认证、状态、锁、停止和独立客户端 |
| 浏览器 | `pnpm smoke:web` | 390/1024/1440，登录、导航、SSR 表单、CSRF/CSP、键盘和溢出 |
| 交付/运维 | 隔离副本和明确授权的操作记录 | 独立 artifact、升级回滚、备份恢复、旧接口兼容 |

最近审查执行：565 项自动测试通过，浏览器冒烟通过；临时反转 CSRF 条件被测试捕获，源码恢复后通过。仍有 R1–R10 / S1：测试目录隔离不完整、根 CI 未覆盖全工作区；因此不能把“全绿”写成“已满足全部需求”。没有规定或测得全库覆盖率百分比，也没有完整线上容量/恢复 SLA 验收。

本次文档更新不重跑应用测试；验证链接、命令与目录、问题编号、审查快照一致性及工作区规范即可。后续任何实现变更按受影响行为补回归并执行项目检查。

## 6. 工作边界

这些边界沿用仓库现行约定和用户已有授权；Q20 已确认范围内修复/测试可自主推进，架构、数据边界与上线由用户确认；不追溯撤销此前已授权操作。

- **Always**：区分事实/假设/提案/批准/已验证；保留审查证据；规格映射验收；测试隔离数据与凭据；保留用户修改；按独立仓库维护版本。
- **Ask First**：尚未授权的业务边界、数据库权威/迁移、身份权限、CI/关键部署策略、对外发布、真实付费模型调用和数据删除；先提供具体方案，已有授权覆盖的动作不重复询问。
- **Never**：把未回答问题当批准；提交密钥、真实数据或模型缓存；用生产数据测试；为通过检查删除失败用例；新旧写者同时写同一数据；把备份、部署或测试通过等同人工验收。

## 7. 部署与验收状态（历史证据）

按 2026-11-21 操作记录，统一版本已启动供用户检查，原 nginx 入口已切换，Owner 凭据沿用；五个后台组件保持关闭，新 unit 未启用开机自启。旧应用/timer 停止，Mac CLI/launchd 未升级。HTTP 主入口公网验证 200；原 3410 本机正常但公网 empty reply，原因未判定。该记录不是本次重新探测的实时状态。

此前“后台调度全部关闭”须更正为“五个组件关闭，平台 scheduler/sweep 仍运行”；停机准备时没有启用的 schedule。后续 Q17 选择“允许手工、关闭自动”，并非只读；Q16 选择有限自动重试，Q12 选择统一 HTTPS。当前开关尚不能完整实现这些目标。

本次五轴审查为 Request changes。需要分别完成：能力图确认、模块规格确认、回归问题闭环、用户流程检查和部署验收；不能把其中任一项代替其他项。
