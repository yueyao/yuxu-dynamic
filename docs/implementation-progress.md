# Unified workbench implementation ledger

Plan: docs/unified-workbench-plan.md
Base: 27bcc0b
Secondbrain snapshot: 64b2ca1bcd000f63f794e55172b671750772c8b8

- Setup: isolated Yuxu worktree, original edits preserved.
- Ruling: native worktree tool cannot target this external repository; use git worktree in writable temporary workspace.
- Interfaces: single host owns handler/lifecycle; taskbase/brain own data; UI only shared presentation.
- Tasks: workspace, brain runtime, host/lifecycle/auth, CLI, UI, integration/deploy/review.


## 2026-11-21 implementation and review

- Workspace imported snapshot, Node24/pnpm root, one HTTP composition root and separate domain stores implemented.
- Runtime: async bounded Git, serialized nested SQLite transactions, one recover/start/stop worker, mutation gate, tracked bulk drain.
- UI: shared four-section shell, mounted SSR URLs, session/CSRF/CSP, vanilla client retained; browser checks use isolated Chrome and mocked data.
- CLI: standalone allowlist artifact, original-manifest verification, staged switch/rollback, relative/symlink Worker detection, status/doctor protocol support.
- Independent review: three CLI findings repaired with regressions; host findings (remote ASR drain, failed worker cleanup, disabled runner bypass) repaired. Reviewer also demonstrated stale PID lock takeover race; replaced lock-file deletion with OS-backed SQLite exclusive locks and crash/concurrent acquisition tests.
- Ruling: root Git lock files live beside canonical data roots, outside versioned vault; remain on disk, released by OS at crash/close. Startup must stop old services that cannot honor these locks.
- Ruling: cap module Vitest worker count to 4 for real Git/SQLite fixture resource contention; retain timeout behavioral assertion, avoid global test-timeout relaxation.
- Maintenance: preserve 15-minute sync and local 03:17 daily backup with missed-day catch-up, backup both databases via SQLite online snapshot/integrity check.
- Validation ongoing: Taskbase 136/136 passed; first module full run 416/418 (two Git resource-contention timeouts), targeted fixes applied; final complete run pending. Browser progress/status timestamps are not correctness evidence until the report says passed.
- No actual install, launchd mutation, production data/model access, deploy, merge or push performed.


## Final verification

- `pnpm check` passed on Node 24.19.0: Taskbase **136/136**, Secondbrain **418/418** (46 files), unified integration **11/11**; root/module typechecks, boundaries, docs and depcruise passed.
- `pnpm smoke:web` passed in isolated real Chrome at **390 / 1024 / 1440**. 16 screenshots plus `.test-output/unified-ui/report.json`; no browser exceptions/CSP errors/failed app requests. Native forms, bulk fetch, login returnTo, shared navigation and keyboard focus verified.
- `pnpm cli:pack --out .client-build/yuxun-0.7.0` passed manifest hashes and detached imports. Installable archive `.client-build/yuxun-client-0.7.0.tar.gz` created locally; no global installation.
- Configuration review retained platform lease/sweep/scheduler/grace/artifact/session settings, namespaced knowledge worker/threshold/override, and explicit secure-cookie aliases. Latest root typecheck passed after secure-cookie review fix.
- Source repositories remain unchanged: original Yuxu keeps its prior README/spec-tools edits; original Secondbrain clean. Work remains on `feat/unified-workbench` in isolated worktree.

- Final independent review (`.superpowers/final-review-report.md`): no remaining substantive finding; original three CLI fixes and host/config/secure-cookie changes verified. Final `pnpm check` exited **0**, 136 + 418 + 11 passing; subsequent root typecheck exited **0**. Production deployment, paid model inference and real Mac ASR are intentionally outside this implementation verification.

- Staged import check exposed pre-existing whitespace in source snapshot: PROGRESS Markdown hard breaks, archived HTML blank-line spaces, and quality.ts EOF. Preserved original historical/snapshot content per module rules; new client EOF whitespace removed. These inherited formatting warnings do not affect type, boundary, test or browser checks.
- After final secure-cookie amendment, targeted root typecheck and integration suite revalidated; final review contains no remaining substantive finding.

- Delivery regression: a late repeat exposed a fixture-only 1s Git-hook-start assumption; replaced it with explicit hook start/release files and cleanup that releases any remote fixture lease. Final `pnpm test:integration` **11/11**, exit 0; latest root typecheck exit 0. This removes machine-speed dependence without loosening the heartbeat responsiveness contract.


## 2026-11-21 follow-up deployment, review and specification clarification

- Later explicit user instructions authorized remote shutdown/preparation and then startup for inspection. Commit `bd97b8b` was installed in `/opt/yuxun/releases/bd97b8b`, linked by `/opt/yuxun/current`, and served by `yuxun-server.service` through the existing nginx entrypoints. Owner credentials were preserved. New service startup was verified; this is not user acceptance of every product flow.
- Five background components remained disabled and the new unit was not enabled for boot. Platform schedule scanning and lease sweeping still start: the earlier broad claim that all scheduling was disabled was inaccurate (R7). No schedules were enabled at preparation time. Mac CLI/launchd was not upgraded. This is the recorded state at the last operation, not a fresh observation during documentation work.
- A new five-axis review of the same commit found R1–R10 and inherited S1. Its Request changes verdict supersedes the earlier limited review's “no remaining substantive finding” as the current review disposition; those earlier entries remain historical evidence, not deleted or rewritten results.
- Review verification reran `pnpm check` (136 + 418 + 11 passing), isolated browser smoke and one CSRF-condition mutation. The mutation failed as expected; exact source restored and host tests then passed. Passing tests do not cover the confirmed failure cases. See [fixed review](reviews/review-yuxun-unified-five-axis-2026-11-21-001.md).
- User now requested preserving the review and updating documentation via spec-driven-development with 20 architecture questions. The report is retained byte-for-byte, [capability map](../CAPABILITY-MAP.md) is proposed, [current facts](architecture-baseline.md) are separate from intended architecture, and [Q01–Q20](../spec/architecture-alignment.md) remain unanswered.
- [Review traceability](review-traceability.md) records candidate acceptance criteria, not a repair implementation plan. All findings remain open. No application code, dependencies, CI, credentials, launchd, or running service were modified in this documentation pass. Module specifications and subsequent plans await boundary confirmation.


## 2026-11-21 user architecture answers recorded

- User edited `spec/architecture-alignment.md` by retaining one answer per question, and explicitly requested it be read. All 20 are now recorded as answered; Q18 and Q19 custom wording is preserved exactly.
- Confirmed: personal remote task platform, one Owner, one Node application process/listener, independent business domains, one database instance with domain table/schema ownership, Git/Markdown for knowledge bodies and DB for task/review state, directory-specific writers, optional one-time API/client redesign, unified home/interactions, knowledge ingestion→review→search priority, desktop first, HTTPS + independent Worker credentials, a single paired Mac and a Worker-focused CLI.
- Control: domain-specific pause, bounded component retries, manual tasks allowed while automatic tasks are disabled in maintenance, off-peak and limit-based pause. User did not retain the proposal for separate per-domain budgets, and declined complex disaster recovery. Existing simple backups are not deleted or reinterpreted as redundant.
- Q20 authorizes autonomous fixes/tests inside confirmed scope; architecture, data boundaries and rollout need concrete user-reviewed decisions. No blanket reapproval of every prior authorized action is required.
- Additional clarification F01 (DB engine), F02 (directory owners), F03 (per-domain current-task pause behavior) was requested. Recommendations remain unconfirmed. [Decision ledger](../spec/architecture-decisions.md), capability map, README, baseline annotations and review traceability are synchronized; no application code, data migration or production configuration changed.

## 2026-11-21 SQLite choice and clarification explanations

- User confirmed F01 with “单 SQLite”: target one SQLite file with separately owned domain tables. File path, table naming and migration procedure remain unspecified; deployed code still uses two files.
- User requested explanation of F02/F03. Added concrete local/Web ingestion and editing tradeoffs, graceful versus prompt pause behavior, and the limits of existing ASR checkpoints. These explanations are candidates, not new user decisions.
- Root documentation and project index reflect F01; no source code, data, Git synchronization or running service changed.

## 2026-11-21 Git ingestion and pause policies confirmed

- F02 user answer: “资料主要在本机采集，总之以git为准，不会再这个server上传，后期有可能由另一个应用存入新的raw”. Raw content enters this server through Git; no knowledge-source upload entrypoint is planned. Future external producers may supply new raw under explicit directory ownership. Do not hard-code one Mac as the only possible producer or conflate content authority with task/review state in SQLite.
- F03 user answer: “按你的建议来处理”. Collection/analysis/knowledge tasks finish the current task; Mac ASR stops promptly and preserves already saved segments; review/file/Git commits finish or safely roll back. No exact continuation of an incomplete ASR segment is promised; external collection apps are outside platform pause control.
- All 20 questions and F01–F03 are answered. Alignment, decisions, capability map, collaboration guide, deployment constraints and review acceptance candidates are synchronized. Module contracts, migration procedure and operational parameters remain to be specified; review findings remain open. No application code, database or production service changed.

## 2026-11-21 permanent documentation location

- At the user's request, the necessary unified-project specifications, decisions, review evidence, implementation baseline and deployment references now live in `/Users/dynamic/Documents/GitHub/yuxu-dynamic`. Source documentation state: `87de5eb`.
- This is a documentation-only transfer to the existing `feat/podcast-analysis` checkout. Existing README additions and `spec/tools/` are preserved. Unified source, dependencies, generated assets and temporary test files are not transferred; code references use Git revisions when absent from this checkout.
- The temporary worktree remains an implementation workspace, not the authoritative documentation location. Future documentation updates start from `spec/README.md` in the permanent repository.

## 2026-11-23 五轴审查修复

- `feat/unified-workbench` 的 `bd91eb4` 实现 R1–R10 和 S1。分批核对修复及回归场景见[审查追踪](review-traceability.md)。根 `pnpm check` 通过 574 项，隔离 Chrome 冒烟和独立 CLI 打包通过。
- 新根 CI 已配置，尚待 GitHub Actions 实际运行。生产服务、Mac CLI 和 launchd 尚未升级。单 SQLite 迁移与真实 Mac ASR 分域暂停仍待各自规格与验收。

## 2026-11-23 五项非阻断改进

- 统一实现分支 `0728506` 完成原文及备份校验隔离、UTF-8 解码、统一配置和版本读取、宿主职责拆分。根 `pnpm check` 通过 577 项，隔离 Chrome 冒烟通过；合成环境心跳数据见[审查追踪](review-traceability.md#非阻断改进验证)。
- GitHub Actions 实际运行、生产切换与真实 Mac ASR 验收仍待执行。

## 2026-11-24 F01–F03 实施

- `feat/unified-workbench` 的 `5e7af4b` 加入离线单 SQLite 迁移、Git raw 端到端验收和 Mac ASR 暂停与检查点恢复。Git 用例覆盖重复扫描、审核后搜索和 raw 拉取失败。Mac 用例使用合成 Worker。
- 当时的根 `pnpm check` 通过 581 项，浏览器冒烟通过。此记录为 11 月 24 日验证结果。

## 2026-11-28 生产迁移与上线

- 发布 `d26aa0c`，由 `bd97b8b` 切换到 `/opt/yuxun/releases/d26aa0c`。发布前发现原迁移工具缺少播客、转写、解读和 Web 会话表初始化。修复后用生产快照演练迁移和启动，保留任务事件自增序号。Taskbase 137 项、Secondbrain 422 项、宿主集成 22 项通过。常规全量运行中部分 Secondbrain 用例超时，降低并发后 422 项全部通过，超时设置保持原值。
- 短暂停写后备份双库、产物、vault/raw、运维状态和部署配置。迁入 Taskbase 27 张表、16,736 行，Secondbrain 9 张表、14,332 行。统一库 `/var/lib/taskbase/unified/yuxun.sqlite` 通过完整性和外键检查。备份及迁移报告在服务器 `/var/lib/yuxun-cutover.L5zFmd`。原库文件保留。
- 服务进程确认两域连接使用同一 SQLite 文件。Owner 原凭据、播客列表、转写队列、Mac 暂停状态和知识页面验证通过。公网 `/health` 和 `/readyz` 返回 200，复查时系统服务无自动重启、近五分钟无告警。
- 沿用原服务开机启动策略、自动后台开关和 nginx 入口。可信 HTTPS、真实 Mac ASR 及 CLI/launchd 升级、GitHub Actions 和切换后反向迁移演练仍待完成。操作和回滚边界见 [统一服务迁移与回滚](unified-deployment.md)。
