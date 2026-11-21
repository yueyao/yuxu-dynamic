---
id: review-yuxun-unified-five-axis-2026-11-21-001
created_at: 2026-11-21
updated_at: 2026-11-21
domain: dev
title: "Yuxun 统一服务五轴代码审查"
type: review
status: reviewed
visibility: private
tags: []
agent: "codex"
source_type: agent-generated
---

# Yuxun 统一服务五轴代码审查

## 结论

**Request changes：建议修复后再合并，并在启用全部后台处理、发布 CLI 升级前先解决对应问题。** 本轮没有确认 P0/P1 级别的漏洞或数据损坏，但确认了 10 项 P2 融合/交付问题，以及 1 项应继续处理的既存安全问题。另列性能和维护性建议，不把推测当阻断项。

审查版本为 `feat/unified-workbench` 的 `bd97b8b0fbcb43e6cee0965616996c3997a96b58`，Taskbase 基线 `27bcc0b`，Secondbrain 导入基线 `64b2ca1bcd000f63f794e55172b671750772c8b8`。本机工作树 `/private/tmp/yuxu-unified-20261120` 与上一轮部署的提交相同。本次未访问或修改线上服务、真实模型凭据、全局 CLI 或 launchd，也没有修复业务代码。

方法依据 `code-review-and-quality`：先读测试与调用路径，再按正确性、可读性、架构、安全、性能核查；使用不同模型独立复核宿主、知识模块和 CLI。临时复现均使用合成数据。代码条件变异完成后已逐字节恢复，最终源码 Git 状态干净。

## 五轴判断

| 轴 | 结论 | 主要证据 |
|---|---|---|
| 正确性 | 需要修改 | 异常恢复、租约排空、同步索引、Worker 诊断、安装回滚、后台开关与独立入口存在遗漏 |
| 可读性与简洁性 | 有改进空间 | 新宿主集中多种生命周期，部分关键流程压成单行；有效配置和版本号存在重复来源。建议按职责拆分，不以纯格式改写作为阻断 |
| 架构 | 核心边界成立，运行隔离需要补强 | 业务数据与模型命名空间分开，SQLite 事务及目录独占锁未发现确定回归；将 Worker 收入同进程后缺少原 systemd 的恢复责任，过宽写闸门也阻塞控制命令 |
| 安全 | 认证主路径通过，存在继承问题 | CSRF 条件反转被现有测试捕获；既存 GET 自动驳回会穿过 GET 豁免，测试的用户目录隔离也不完整 |
| 性能 | 存在已量化阻塞，未证明生产超时 | 同步 raw 全量扫描、SQLite 完整性检查占用唯一事件循环；小型合成样本约 68–205ms。不能据此声称线上已经丢租约 |

## 必须修复项（P2 / Required）

### R1：知识 Worker 一次异常后永久退出

位置：`apps/server/src/host.ts:179–181`；`modules/secondbrain/apps/worker/src/main.ts:200`。

`runTick` 的摄取/文件读取异常会拒绝 `brainWorker.done`。宿主只把模块标记为 error，不再启动循环；HTTP 进程仍在，新的 `Restart=on-failure` 不会介入。旧 `secondbrain-worker.service:12` 的 `Restart=always` 会重启独立 Worker。结果是一次临时错误导致之后任务一直不处理，`readyz` 持续 503，需人工重启整个服务。

证据：现有 `apps/server/test/lifecycle.test.ts:96` 模拟 `FsVault.listRaw` 抛错，验证降级后立即停机，没有恢复断言。修复应在同一 runtime 上提供有退避、可取消、单实例的 Worker 恢复逻辑，补“一次故障后恢复且只有一个循环”测试。

### R2：掉线远端 Worker 导致排空必等总超时

位置：`apps/server/src/host.ts:206,212`；`taskbase/src/server.ts:480`。

停机先调用 `platform.stop()`，同时停掉调度和租约回收；随后只根据 task 的 `running` 状态等待。Mac 不再心跳后，过期任务仍保留 running，已经无法通过有效 attempt 完成，又没有 sweep 将状态推进，最终等满默认 300 秒并失败退出。

证据：40ms 租约的临时 SQLite fixture，停止回收后等 120ms，running 仍为 1，心跳为 `STALE_ATTEMPT`；显式 sweep 后为 0。应拆开“停止新调度/领任务”和“维持既有租约回收”，或按有效租约判断排空，并补不再心跳的远端 attempt 测试。

### R3：raw 同步失败会留下过期的知识索引

位置：`apps/server/src/maintenance.ts:27–34`。

循环先拉 vault、再拉独立 raw，最后刷新内存索引。vault 已快进而 raw 拉取失败时，异常跳过刷新；磁盘内容已更新，搜索及引用索引仍为旧内容，错误可持续到之后某次刷新。

纯本地 Git 多仓复现输出：

```json
{"case":"partial-sync","headMatches":true,"indexedNames":["Original Fixture"]}
```

应分别处理两个仓库的错误，并保证 vault 有变化后刷新索引。旧 shell 脚本同样会因 raw 失败跳过 push，这不是本轮新发现；本条限定于新引入的进程内索引刷新位置。`MemorySearch.refresh()` 不删除消失节点也是基线已有问题，修同步时应一并覆盖边界。

### R4：暂停命令被长任务挡在写闸门外

位置：`modules/secondbrain/apps/server/src/server.ts:1010–1012,563–565`；`modules/secondbrain/apps/worker/src/main.ts:72–103`。

所有 POST 包括“暂停 Worker”都走全局 `runExclusive`。Worker 正持有闸门执行模型调用、审核批处理或 Git 时，暂停标记无法及时写入。默认单次模型请求 120 秒、一个 profile 可有三次尝试；请求可能超过入口超时，用户也无法及时阻止后续工作。

真实 handler 与受控闸门复现：

```json
{"case":"blocked-pause","pausedBeforeRelease":false,"completedBeforeRelease":false,"pausedAfterRelease":true}
```

将暂停/恢复标记作为独立控制命令，在认证与 CSRF 通过后立即执行；只让确实要序列化的业务写入持闸门。请求体读取也不应占用长时间的业务写锁。

### R5：Worker doctor 误用 Owner 登录地址，且强制 Owner 凭据

位置：`taskbase/scripts/mac-agent.ts:267–273`；`taskbase/src/client/session.ts:56–64`。

已配对 B 的 Worker 若还保存 Owner 地址 A，`resolveServer` 会优先选 A，而实际 Worker 仍连 B。只有 Worker Token、没有 Owner 会话的机器则会向 `/v1/system/status` 发无 Owner 凭据请求并收到 401；原先公开健康探针不会阻断 `worker doctor && worker install`。

Node 24 临时 fixture 分别得到“已配对但未 Owner 登录：401 / exit 1”和“Owner 在另一地址：诊断另一地址并 exit 0”。应让 Worker doctor 默认使用配对配置，把 Worker 连通性与 Owner 系统诊断分开；不要为消除报错而把认证失败直接伪装为健康。

### R6：并发 CLI 升级的回滚会撤销另一次成功安装

位置：`taskbase/scripts/install-global.ts:69–80`。

两次安装都可通过 Worker 检查并交错切换；失败路径中的 `rm(runtime)` 不核验该目录是否仍属于本次安装。真实临时文件系统复现：A 暂停在 launcher 切换，B 完整激活 0.7.0，A 随后失败，将 B 的 runtime 删除并恢复旧 runtime，却留下 B 的 launcher。

应对规范化的 runtime 和 launcher 目标加跨进程排他锁，覆盖检查、激活及回滚；回滚需验证路径归属。现有单安装器注入错误用例不能捕获此情形。

### R7：首次启动的后台关闭方案没有关闭计划任务扫描器

位置：`apps/server/src/host.ts:163–165`；`taskbase/src/server.ts:474–477`；`deploy/server.env.example:12–16`。

五个后台开关为 0 时，`platform.start()` 仍无条件运行 `schedulerTick`。`runners=disabled` 只描述 Web Runner，无法保证维护窗口不生成任务；远端 Worker 仍可领取由计划产生的任务。

实际统一宿主、临时数据库、到期计划的复现结果：

```json
{"disabledRunners":{"id":"runners","status":"disabled"},"scheduledTasks":{"count":1}}
```

增加显式 scheduler 开关并显示其状态；首启配置将其关闭。保留必要的 lease 回收，不用一个总开关同时停掉回收。此前“后台调度全部关闭”的交付说明过宽：上一轮部署准备时 enabled schedules 为 0，因此当时没有到期计划，但配置本身并未禁用扫描器。

### R8：根 CI 没有覆盖统一工作区

位置：`.github/workflows/taskbase.yml:3–7,17–30`。

触发路径和命令仍仅限 Taskbase，宿主、共享 UI、知识模块、部署文件及根锁文件的变更可绕过统一检查。`modules/secondbrain/.github/workflows/ci.yml` 是嵌套文件，GitHub Actions 不把它当根工作流运行。

应在根 workflow 使用 Node 24 和锁定 pnpm，扩大工作区触发路径，执行根 `pnpm check` 及适用的 UI smoke。保留必要的独立客户端 artifact 验证。该发现不涉及本轮直接修改 CI。

### R9：集成测试的诊断子进程没有隔离实际用户目录

位置：`apps/server/test/client-status.test.ts:24–27`；`taskbase/scripts/mac-agent.ts:43–45,85–88,224–225`。

子进程白名单 env 没有 `HOME` 或 `YUXUN_DATA_DIR`，`os.homedir()` 会回退到系统账户的真实 home。`doctor` 先调用迁移逻辑并无条件创建默认数据目录，在干净 Mac 上会创建真实 `~/Library/Application Support/Yuxun`，在限制写权限的环境也可能失败。外层设置临时 HOME 无效，因为 spawn 丢弃了它。

把两项变量直接写入子进程 env，均指向 fixture 目录；补“禁止写 fixture 外路径”检查。本轮全量检查虽通过，仍不能宣称这个用例完全不触及真实 home；本轮没有为验证它删除或改动已有用户目录。

### R10：文档仍支持的 Secondbrain 独立入口丢失样式与导航脚本

位置：`modules/secondbrain/apps/server/src/views.ts:55,62`；`modules/secondbrain/apps/server/src/server.ts:1022–1024`。

所有页面改为引用 `/workbench/` 资源，但这些路由只在统一宿主注册。模块 README 仍提供 `pnpm demo`，独立 wrapper 标称兼容，却没有资源处理器。fixture 首页 200，声明的两份 CSS 与 shell JS 均 404，移动导航也失效。

```json
{"case":"standalone-assets","home":200,"declaresAsset":true,"assets":[404,404,404]}
```

由统一及独立入口复用资源 handler，并让独立 shell 仅显示可用模块；或明确取消独立支持并同步入口与文档，不保留名义兼容。

## 既存安全问题（P2 / Required）

### S1：GET 审核页会自动写入驳回结果

位置：`modules/secondbrain/apps/server/src/server.ts:746–753`；`packages/app/src/duplicates.ts:274–282,296–304`（均相对知识模块）；宿主 `apps/server/src/host.ts:96`、Cookie `taskbase/web/server.ts:435–437`。

GET `/brain/audit` 自动驳回两类草稿：来源已入库的重复草稿，以及保存有来源缺失阻断项的草稿，并追加审核记录。共享 Cookie 为 SameSite=Lax，跨站顶层 GET 导航可以携带登录会话；宿主对 GET 不检查 CSRF。因此外部跳转可以触发这些状态变更。影响仅限自动判定规则命中的草稿，不能据此声称任意内容可被删除或批准。

旧快照 `64b2ca1` 已有 GET 写入，旧 Basic Auth 也不能天然消除 GET CSRF；这是继承问题，不计为全新漏洞。本轮通过调用路径核查，未执行针对真实用户的攻击。将写入迁入受控后台流程或带 CSRF 的 POST，GET 保持只读。

## 性能与维护性建议（Optional）

1. **减少共享事件循环的长同步操作。** `apps/server/src/maintenance.ts:45` 的全库 integrity_check、`modules/secondbrain/packages/adapters-vault/src/vault.ts:211` 的全 raw 读取/哈希仍同步。独立合成测量：92.35 MiB / 10 万行校验约 67ms，0ms timer 延后 68ms；68 MiB / 100 万索引行约 205ms；2048 个共 64 MiB Markdown 扫描约 75ms。样本与机器不同，不作横向吞吐比较。将完整性校验移到有界线程或子进程，扫描改为有界异步，并用健康/心跳延迟测试约束；尚无线上负载或租约损失证据。
2. **对子进程输出只做一次完整 UTF-8 解码。** `modules/secondbrain/apps/server/src/subprocess.ts:17–23` 逐 Buffer chunk 转字符串；分块输出“知识库”的 fixture 得到 `���识库`，旧 execFile 解码正常。使用 StringDecoder 或收集 Buffer 后解码；Git/journal 的中文诊断文本也应保真。
3. **统一有效配置的读取位置。** `server.ts:712–718` 运维页仍读旧 `WORKER_MAX_PENDING_DRAFTS`；宿主 Worker 用 `SECONDBRAIN_WORKER_MAX_PENDING_DRAFTS`。临时配置为 2 时表单却显示 300，保存可能产生错误持久覆盖。将持久 override 与显式默认的解析复用给 UI/Worker；`config.ts:59–66` 的 mock 分支也应保留已校验的 offPeak override。当前部署待审上限恰为 300，并非已确认线上值错误。
4. **让服务版本只有一个权威来源。** `host.ts:62` 和 `main.ts:10` 硬编码 0.7.0，根 package.json 另有版本。以根包版本注入协议与日志，CLI 继续用独立 manifest。
5. **按生命周期责任拆分宿主。** 将 route/auth、组件监督和 drain 分为明确接口，避免把循环失败恢复、定时器控制和 HTTP 分派都堆入闭包；暂停控制独立于业务写闸门。无需为了“更短”包装大量透传层，优先减少隐含状态与重复配置。

## 验证结果与范围限制

- Node **24.19.0**，根 `pnpm check` 本轮退出 **0**：Taskbase **136/136**，Secondbrain **418/418**（46 文件），宿主集成 **11/11**，合计 **565**。类型、领域边界、文档与 dependency-cruiser 检查通过。
- 最初在受限沙箱执行，本地 HTTP 相关测试发生 Node native assertion，未把该次结果判为业务缺陷；随后在沙箱外运行隔离 fixture 得到上述通过结果。
- `pnpm smoke:web` 本轮退出 **0**：隔离 Chrome，390 / 1024 / 1440，报告和 16 张截图位于实现工作树 `.test-output/unified-ui/`。本次没有重新使用真实生产账号浏览页面。
- 按技能进行一次条件变异：把宿主 CSRF 的 `!==` 临时改为 `===`；宿主三项测试中两项失败。原文件由 finally 恢复且哈希一致，恢复后同组 **3/3** 通过，`git diff --check` 与 `git status --short` 干净。此实验只证明现有 CSRF 条件受测试覆盖，不代表 GET 副作用或所有认证分支已覆盖。
- 独立 CLI artifact 移出源码目录后，25 个 manifest 文件哈希、CLI version、Mac 管理入口与 Worker 导入检查通过。doctor 和并发升级 fixture 仅用临时目录。
- 暂停、同步、独立资源、后台调度的复现输出已保留在本报告；临时脚本在 `/private/tmp/yuxun-brain-review.8qLEmlz7/`、`/private/tmp/yuxun-review-cli-fixtures.mjs`、`/private/tmp/yuxu-review-20261121/`。这些缓存目录可消失，长期结论以本报告和固定提交的代码位置为准。
- 本轮未运行网络依赖漏洞数据库审计、真实模型推理、真实 Mac ASR、新版 CLI 全局安装或线上压测；安全与性能结论不能延伸为这些事项已通过。多模型独立复核不是全库形式证明。

## 建议修复次序

先修 R1–R4、R7，使后台启用、暂停与停机行为可预测；CLI 发布前修 R5–R6；将 R8–R9 作为后续改动的验证门禁；恢复 R10 的明确兼容承诺，处理 S1 的 GET 写入。保留现有业务数据与审核判定，不扩展成业务融合。

本次仅审查与记录。评分 **A / 78**（长期价值 25、活跃度 15、完整性 16、唯一性 17、迁移成本 5），保留报告，不将依赖、模型缓存、测试数据库或秘密材料入库。
