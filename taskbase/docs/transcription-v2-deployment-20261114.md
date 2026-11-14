# 转写 v2 部署记录

部署日期：2026-11-14（北京时间）；记录更新：2026-11-15。用户明确要求提交代码、部署，并核实是否正常运行。本次完成服务端、全局 CLI 和 Mac Worker 升级，线上真实任务端到端验证通过。自然多人准确率与一小时整集性能仍待验收。

## 发布版本

| 项目 | 实际值 |
| --- | --- |
| 分支 | `feat/transcription-v2`，未合并 `main` |
| 运行时代码 | [`39078c7bd0c4c016aa90733d5323eb98540030f6`](https://github.com/yueyao/yuxu-dynamic/commit/39078c7bd0c4c016aa90733d5323eb98540030f6) |
| GitHub CI | [Actions 43591784931](https://github.com/yueyao/yuxu-dynamic/actions/runs/43591784931)，通过 |
| 生产入口 | <http://43.156.253.152/> |
| 服务端运行目录 | `/opt/taskbase` → `/opt/taskbase-release-39078c7` |
| 旧代码保留目录 | `/opt/taskbase-rollback-39078c7` |
| 发布包 SHA-256 | `56dcbe95458fda18cacaf5b398ff21edb93b43f164f8722a3e0b6a7340f59074` |

发布包来自该提交，仅包含部署所需代码；未包含密钥、本地音频、基准稿件或用户其他未提交内容。后续部署文档提交不改变上述运行时代码。

## 执行与备份

1. 暂停 Web 队列并确认没有在途任务，空闲时停止旧 Mac Worker。
2. 检查生产配置、磁盘与备份；在独立恢复副本上演练增量迁移。
3. 停止服务，保存最终数据库和产物备份，再切换发布目录。更新任务 manifest，核实应用凭据未轮换。
4. 启动 `taskbase-api`、`taskbase-web`、`taskbase-podcast-worker`，核验健康接口和历史数据。
5. 更新本机持久 Python 环境、全局运行时和 Worker 配置；自检通过后启动 launchd Worker。
6. 通过 Web 队列执行一集真实任务，核验 Web Runner 入库、版本读取与下载；恢复队列运行。

服务端备份均在 `/var/backups/taskbase/`：

| 路径 | 用途 |
| --- | --- |
| `v2-39078c7-preflight/` | 升级前备份及完整性检查 |
| `v2-39078c7-rehearsal/` | 备份恢复、增量迁移演练 |
| `v2-39078c7-final/` | 停止服务后保存的最终备份 |
| `v2-39078c7-activation.json` | 原稿字段、284 份稿件计数及 SHA-256 基线 |
| `v2-39078c7-canary.json` | 真实验证任务和旧稿关联 |
| `v2-39078c7-verification.json` | 2026-11-14 部署后完整核验结果 |
| `v2-39078c7-verification-20261115.json` | 2026-11-15 07:06（北京时间）再次核验结果 |

Mac 升级前的运行时、环境配置和 launchd plist 保存在 `~/.local/share/yuxun/backups/transcription-v2-39078c7/`。备份含本机配置，应保持原权限，不提交 Git。

如需回滚，先暂停队列并等待任务结束，保存当前数据库和新增产物，再停止 Worker 与服务，使用保留的旧运行目录及对应配置恢复。数据库恢复需显式确认新任务数据的保留方式；`final/` 是升级前快照，直接覆盖会丢失之后新增的 v2。恢复后检查健康、历史稿件和 Worker，再恢复队列。此次实际验证了备份恢复和迁移演练，未在生产执行回滚。

## 本机运行环境

| 配置 | 部署值 |
| --- | --- |
| 全局运行时 | `~/.local/share/yuxun/runtime`，`RELEASE_COMMIT=39078c7` |
| CLI | `~/.local/bin/yuxun`，已随运行时更新，显示版本仍为 `0.6.0` |
| launchd | `gui/501/com.yuxun.worker`，使用稳定 Node 24.19.0 绝对路径 |
| ASR | `TRANSCRIPTION_PROVIDER=whisper`、`TRANSCRIPTION_WHISPER_BACKEND=mlx`、`small` |
| MLX Python | `~/.local/share/yuxun/asr-venv/bin/python` |
| pyannote Python | `~/.local/share/yuxun/diarization-venv/bin/python` |
| 说话者模型 | `pyannote/speaker-diarization-community-1`，`pyannote.audio==4.0.7` |
| 固定 revision | `3533c8cf8e369892e6b79ff1bf80f7b0286a54ee` |
| 设备与离线 | `TRANSCRIPTION_DIARIZATION_DEVICE=mps`、`TRANSCRIPTION_DIARIZATION_OFFLINE=1`、`HF_HUB_OFFLINE=1` |

`worker.env` 中 Python 使用完整绝对路径，上表的 `~` 仅便于阅读。升级保留原凭据与其他自定义环境；未覆盖旧全局 Whisper 兼容脚本。持久环境依赖检查、离线 MPS 模型加载及全局 `doctor` 通过。本机 CLI 已升级，用户无需再安装一次；其他机器仍需单独升级。

## 线上真实任务

通过正式 Web 队列提交已有 v1 的单集，仅处理该集，没有批量重转旧稿：

| 项目 | 结果 |
| --- | --- |
| 标题 | 这也能赚钱？狭缝里的脑洞与野生新路子｜成都故事开放麦报名 |
| 音频时长 | 138 秒 |
| episode_id | `5c1c2c1f5f255df927279c87bf38e4e3f96ac5dadaba2b4adad054ff77491768` |
| task_id | `8f55a373-6453-4282-beb9-65a3f47e6f13` |
| 旧 v1 | `transcript-8dfaec38-2554-474b-bbc7-353d69008490`，保留 |
| 新 v2 | `transcript-ca9e3d29-75e4-4f23-87cb-863c1d3a75f9` |
| 任务结果 | `succeeded`，进度 100；队列 `done`，error 为 null |
| 创建至成功 | 91.451 秒，含生产网络与调度开销 |
| 输出 | 709 字符，61 段，1 个有标签的说话者，19 段未知 |
| 产物 | 仅 1 份 v2 Markdown，文件 SHA-256 与登记值一致 |

核验使用真实 Worker → 平台结果 → Web Runner → 数据库存储链路；CLI 未独立决定入库。

## 核验结论与边界

- 迁移前 284 份稿件按所有原字段计算 SHA-256，与基线完全相同；升级后均为 v1，新增 v2 一份，共 285 份。
- 同集默认读取 v2，`available_versions=[1,2]`；显式读取 v1 返回原稿 ID。两版 Markdown 均含正确版本，v2 含说话者标签。
- SQLite `integrity_check=ok`。队列恢复 `active=1`、`paused=0`，部署后核验时无在途任务；既有 1 项 failed 为部署前记录。
- API、Web、podcast-worker 均为 `active/running`，部署后核验时 `NRestarts=0`、`ExecMainStatus=0`；公开健康接口返回 `{"ok":true}`，Mac Worker 在线。
- 提交前 Node 测试 89/89、Python 测试 8/8、类型检查、前端语法与 diff 检查通过；隔离 Chrome 冒烟覆盖登录、分页、双人替身阅读、版本切换和复制。CI 通过不替代生产实测。

2026-11-15 07:06（北京时间）复查：上述真实任务、版本读取、两版下载、产物摘要、SQLite 完整性、队列恢复和三个服务状态再次通过；Worker 最近心跳距核验约 8 秒，三个服务的 `NRestarts` 仍为 0。再次独立核对 284 份 v1 的原字段摘要，均未变化。本机 launchd Worker 为 running，运行时代码标记仍为 `39078c7`。

结论：此次部署及已测的生产转写、入库、版本读取和导出链路正常。真实验证样本只得到一个有标签的说话者，且仍有未知段，不能据此确认自然多人准确率。双人/三人标注样本、一小时整集的三轮计时与内存验收仍未完成，不以短样本线性外推。
