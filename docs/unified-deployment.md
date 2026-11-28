# 统一服务迁移与回滚

本文件为部署步骤与限制，不是实时状态。首轮实现后，用户另外授权远程停机和启动供检查；已执行结果见 [进展](implementation-progress.md) 与 [架构事实](architecture-baseline.md)。Mac launchd 和实际全局 CLI 尚未升级。要求 Node 24、pnpm 10.34.5、Git；运维页手动备份仍需要 sqlite3。保留现有公网域名/TLS 与 `/v1`、`/api`，新增 `/brain`、`/readyz` 和 Owner 认证的 `/v1/system/status`。

## 2026-11-28 生产切换记录

- `/opt/yuxun/current` 指向 `/opt/yuxun/releases/d26aa0c`，`yuxun-server.service` 使用 `/etc/yuxun/server.env`，其中 `YUXUN_DATABASE_FILE=/var/lib/taskbase/unified/yuxun.sqlite`。服务运行正常，原开机自启及自动后台开关保留。
- 停写快照、产物、vault/raw 与运维文件归档、原配置，以及迁移报告保存在 `/var/lib/yuxun-cutover.L5zFmd`。旧数据库路径 `/var/lib/taskbase/taskbase.sqlite` 和 `/srv/secondbrain/state/state.db` 保留为切换前数据来源。
- 先用生产快照演练，再临时停止公网请求，排空实例后做最终备份并迁移。回切代理前验证了启动、Owner 登录和受保护页面。公网检查通过。现有 nginx 配置与原配置逐文件一致。可信 HTTPS 尚待切换，当前 443 继续使用原自签证书。[实施进展](implementation-progress.md#2026-11-28-生产迁移与上线)

## 当前审查限制

[五轴审查](reviews/review-yuxun-unified-five-axis-2026-11-21-001.md) 记录基线发现，本地修复状态见[审查追踪](review-traceability.md)。Q15–Q17/F03 已确定分域暂停、有限自动重试和维护模式。全局维护模式是启动配置。知识暂停在知识运维页控制，入库中的 Git 提交先收尾，批量审核剩余草稿留待重试。新版 Worker 诊断需要配套服务端 API。Mac ASR 的远程即时暂停与断点验收仍属于 F03 的单独工作。

当前操作记录只证明同机完整备份与启动检查；Q19 明确不考虑复杂灾备，因此保留简单备份/迁移回滚，不追加异机复制或 RPO/RTO 承诺；Q12 已选择统一 HTTPS，切换细则尚未落实。单例锁和数据库备份不能代替应用故障恢复与文件/数据库一致恢复演练。

## 配置与数据

Q05/F01 使用一个 SQLite 文件，Taskbase 与 Secondbrain 各自管理业务表和仓储。迁移工具位于统一实现分支的 `apps/server/scripts/migrate-databases.ts`。目标文件必须是新路径。用停写后生成的两个 SQLite 一致性快照作为输入。迁移验证表列、行数、外键和完整性，宿主启动时验证格式标记。

```sh
pnpm db:migrate:unified --taskbase /backup/taskbase.sqlite --brain /backup/state.db --out /var/lib/taskbase/unified/yuxun.sqlite
```

F02 已确认原文主要本机采集、以 Git 为准；未来其他应用也可在明确目录归属后提供新 raw。部署负责 Git 同步读取，不新增本 server 的知识原文上传入口；任务/审核状态仍归数据库。Git 冲突或脏工作区应明确报告，不以同步为由强制覆盖；wiki 保留审核后的提交和同步流程。

以统一实现分支的 `deploy/server.env.example` 为配置入口。`YUXUN_DATABASE_FILE` 指向已迁移的统一文件。`YUXUN_DATA_DIR` 继续保存任务产物，`SECONDBRAIN_DATA_DIR` 继续保存知识运维状态，`SECONDBRAIN_VAULT_ROOT` 指向 Git vault。未配置 `YUXUN_DATABASE_FILE` 的实例使用各域原 SQLite 文件。目录和统一文件路径旁的 `.yuxun-*.lock.sqlite` 需由服务用户打开，SQLite 附属文件需要目录写权限。进程退出时 OS 释放锁，保留锁文件。迁移前停止全部旧写者。

模型配置命名空间分开：播客解读用 `YUXUN_ANALYSIS_API_KEY` 与 `YUXUN_ANALYSIS_*`；知识与写作用 `SECONDBRAIN_MODEL_*`。不读取旧通用 `MODEL_*` 或 `DEEPSEEK_API_KEY` 作为统一入口的隐式后备。迁移时显式复制对应值，`/status` 不返回这些配置。生产禁止 mock；`YUXUN_DEMO=1` 才允许 mock 与初次 Owner 初始化。生产 Owner 不自动重建，沿用原数据库。显式 `YUXUN_WEB_COOKIE_SECURE`（兼容 `TASKBASE_WEB_COOKIE_SECURE`）继续生效，公网 URL 仅允许 HTTPS。原 `YUXUN_LEASE_MS/SWEEP_MS/SCHEDULER_MS/SCHEDULE_GRACE_MS/MAX_ARTIFACT_BYTES/WEB_SESSION_TTL_MS` 继续生效；旧知识 `WORKER_INTERVAL_MS/WORKER_MAX_JOBS/WORKER_MAX_PENDING_DRAFTS/LONG_TEXT_THRESHOLD/OFFPEAK_OVERRIDE` 显式迁到示例中的 `SECONDBRAIN_*`，业务默认值不变。

已有应用通过原 CLI/Web 注册；启动只校验 Worker Token 所属 app，不覆盖 manifest、不轮换 token。新装环境先用 `YUXUN_DATA_DIR=/绝对目录 pnpm --dir taskbase bootstrap` 创建 Owner，再暂时关闭 Worker/Runner/maintenance 启动统一入口，用原 CLI 注册播客/解读/转写应用，配置对应凭据后重启。Mac 转写 token、缓存、模型和队列目录保持原状。

## 切换

1. 在测试副本验证：安装锁定依赖，`pnpm check`、`pnpm smoke:web`；记录原代码 SHA、环境文件、unit、nginx 与 CLI 版本。备份必须包含两份 SQLite 一致性快照、artifacts、vault Git、raw 子仓库、未推送提交及 `ops-config.json` / worker 暂停标记。不要只复制活动 WAL 数据库的主文件。
2. 进入维护窗口，停止新增任务；等待 Mac ASR 当前任务完成。停止并禁用旧 `taskbase-api`、`taskbase-web`、`taskbase-podcast-worker`、`taskbase-analysis-worker`、`secondbrain-server`、`secondbrain-worker` 及 `secondbrain-sync.timer` / `secondbrain-backup.timer`（含它们触发的运行中 oneshot）。核对 `systemctl list-timers`、`ps` 和旧端口，确保无漏掉的手工进程；勿同时启动旧新写者。
3. 部署整个 workspace 至 `/opt/yuxun`，运行 `pnpm install --frozen-lockfile`。`/etc/yuxun/server.env` 由 systemd 读取，可 root:root 0600；知识模型策略由服务进程读取，需服务用户可读且非公开，例如 root:dsh 0640（实际组名按环境调整）。按真实路径调整 `deploy/yuxun-server.service` 的 user、Node24 绝对路径、ReadWritePaths；锁路径须通过服务用户实际创建/竞争/释放检查；ReadWritePaths 不授予 Unix 文件权限。还需核验两域路径、Git 仓库身份与 SSH 访问，保留原权限供回滚。
4. 初次启动建议设 `YUXUN_MAINTENANCE_MODE=1`，关闭定时任务、知识后台处理与 Git 定时维护。启用 Runner 和已配对的执行 Worker 所需的凭据后，仍能提交和完成手工任务。仅需关闭 Taskbase 调度时可设 `YUXUN_SCHEDULER_ENABLED=0`。安装并启动唯一 `yuxun-server.service`，确认 `/health` 200、`/readyz` 200、登录及 `/brain` 导航正常。把现有 nginx 的两个 upstream 合并为 `deploy/nginx-location.conf`，保留公网 URL 与证书。检查原 CLI、Mac Worker 的心跳和小任务。
5. 在明确的上线范围内退出维护模式并启用所需的 Worker、Runner 和定时维护，再重启。确认状态只有一组组件、知识 worker 继续原暂停/谷时策略、播客分析和转写结果入库、知识审核产生独立 Git commit；日志归 `journalctl -u yuxun-server`。维护操作与知识写入共用串行闸门。
6. Q08 允许一次性接口和客户端升级、Q13 聚焦 Worker 管理；先确定新版协议/客户端配套发布范围。发布时先部署提供 `GET /v1/worker/status` 的服务端，再升级 CLI。CLI 单独发布白名单 artifact；先保留现有运行时，显式停止本机 Worker 后安装，验证 `yuxun version/status/doctor`，再按现有配置启动 Worker。不要要求用户重新配对或清空模型缓存。安装器不自行停止 Worker、不更新 launchd。

服务 SIGTERM 时先停止新任务/租约与定时触发，保留现有 Worker 心跳、步骤、产物、complete/fail API，最多等待 300 秒（systemd 外层 320 秒）。超时中止本进程工作并退出，未完成租约依赖原协议恢复，下一次启动只做一次知识恢复。所有数据库/锁在排空后关闭。`readyz` 在停机/故障时返回 503，`health` 仅表示进程可响应。

## 定时维护

同步先 fast-forward 拉取 vault 并重建索引，再尝试独立 raw 仓库；两边都成功后推送 vault 的当前 HEAD。默认启动两分钟后第一次同步，随后每 15 分钟一次。备份默认当地时间 03:17（unit 明确 Asia/Shanghai），补做停机期间遗漏的当日备份。单库配置备份共享数据库到知识数据目录的 `backup/`，双库配置分别备份两份 SQLite，两种模式均执行完整性检查。旧独立 timer 必须保持禁用。显式 `SECONDBRAIN_BACKUP_MS` 可改为固定间隔，用于隔离验证。

## 回滚

1. 恢复公网流量前，如迁移或启动验证失败，停止新进程，恢复原发布链接和环境后启动原服务，使用停写保留的双库。确认原服务健康后恢复代理流量。
2. 恢复公网流量后，统一库可能已接收新任务、转写和审核。停止写入，备份统一库与对应产物、vault/raw。优先使用支持该库的证实可用版本。若必须退回双库，先在副本演练反向导出并验收新数据；当前迁移工具只支持正向转换。旧双库快照只代表切换时点。
3. 执行回滚后检查服务、代理、Owner 登录和数据。CLI 可在停止 Worker 后切回安装器保留的 `runtime.previous-*`。

验收保留：旧 `/v1` task/lease 与远端 ASR、新旧 CLI 状态回退、共享登录和 CSRF、知识审核/写作、重启恢复、备份完整性、健康状态、桌面/手机截图。分域搜索、审批与任务状态仍分别负责；本次不提供跨域知识导入桥。
