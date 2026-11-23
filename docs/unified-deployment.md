# 统一服务迁移与回滚

本文件为部署步骤与限制，不是实时状态。首轮实现后，用户另外授权远程停机和启动供检查；已执行结果见 [进展](implementation-progress.md) 与 [架构事实](architecture-baseline.md)。Mac launchd 和实际全局 CLI 尚未升级。要求 Node 24、pnpm 10.34.5、Git；运维页手动备份仍需要 sqlite3。保留现有公网域名/TLS 与 `/v1`、`/api`，新增 `/brain`、`/readyz` 和 Owner 认证的 `/v1/system/status`。

## 当前审查限制

[五轴审查](reviews/review-yuxun-unified-five-axis-2026-11-21-001.md) 记录基线发现，本地修复状态见[审查追踪](review-traceability.md)。Q15–Q17/F03 已确定分域暂停、有限自动重试和维护模式。全局维护模式是启动配置。知识暂停在知识运维页控制，入库中的 Git 提交先收尾，批量审核剩余草稿留待重试。新版 Worker 诊断需要配套服务端 API。Mac ASR 的远程即时暂停与断点验收仍属于 F03 的单独工作。

当前操作记录只证明同机完整备份与启动检查；Q19 明确不考虑复杂灾备，因此保留简单备份/迁移回滚，不追加异机复制或 RPO/RTO 承诺；Q12 已选择统一 HTTPS，切换细则尚未落实。单例锁和数据库备份不能代替应用故障恢复与文件/数据库一致恢复演练。

## 配置与数据

以下双库路径仍描述当前实现。用户 Q05/F01 已选择一个 SQLite 数据库文件、分域表；迁移方法仍需单独可审阅的迁移方案。不能直接把两套 DATA_DIR 指向同一路径，现有代码不会因此安全完成数据库合并。

F02 已确认原文主要本机采集、以 Git 为准；未来其他应用也可在明确目录归属后提供新 raw。部署负责 Git 同步读取，不新增本 server 的知识原文上传入口；任务/审核状态仍归数据库。Git 冲突或脏工作区应明确报告，不以同步为由强制覆盖；wiki 保留审核后的提交和同步流程。

以 `deploy/server.env.example` 为完整入口，数据目录与模型配置必须是绝对路径。`YUXUN_DATA_DIR/taskbase.sqlite`、`SECONDBRAIN_DATA_DIR/state.db` 与 `SECONDBRAIN_VAULT_ROOT` 保持独立，直接使用旧路径即可；不做业务数据导入或表合并。目录真实路径旁有 `.yuxun-*.lock.sqlite` 锁文件，服务用户需能创建/打开锁文件及 SQLite 的附属文件；不要为此放宽整个系统父目录权限。实际首启使用 root 管理的锁文件符号链接指向 dsh 专用锁目录，已隔离验证独占/释放；此环境准备尚未写成通用安装脚本。锁由 OS 在进程退出时释放，不要删除或覆盖锁文件。旧程序不认识该锁，迁移前必须停止全部旧写者。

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

同步先 fast-forward 拉取 vault 并重建索引，再尝试独立 raw 仓库；两边都成功后推送 vault 的当前 HEAD。不自动拉取运行中的代码。默认启动两分钟后第一次同步，随后每 15 分钟一次。备份默认当地时间 03:17（unit 明确 Asia/Shanghai），补做停机期间遗漏的当日备份；SQLite backup API 同时备份两套数据库并做 integrity_check。文件各在数据目录的 `backup/` 下。旧独立 timer 必须保持禁用。显式 `SECONDBRAIN_BACKUP_MS` 可改为固定间隔，用于隔离验证。

## 回滚

1. 停止统一服务并确认进程/子进程退出；保留故障日志、数据快照和两个数据库当前状态。
2. 本次未合并业务 schema。优先恢复旧代码/环境/unit 与 nginx upstream，沿用兼容数据；若需要恢复备份，分别恢复各域完整快照，包含 vault/raw 提交和 SQLite，不能只回滚其中一部分。确认停机后再替换数据库，不将旧 WAL 混入恢复数据。
3. 恢复原服务与 timer，确认旧端口和运行数。统一服务保持停止，避免双写。CLI 可切回安装器留下的 `runtime.previous-*`（同样先停止 Worker），配置、缓存与日志无需恢复或清理。

验收保留：旧 `/v1` task/lease 与远端 ASR、新旧 CLI 状态回退、共享登录和 CSRF、知识审核/写作、重启恢复、备份完整性、健康状态、桌面/手机截图。分域搜索、审批与任务状态仍分别负责；本次不提供跨域知识导入桥。
