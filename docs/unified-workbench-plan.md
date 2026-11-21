# Unified workbench implementation plan

Historical implementation record (2026-11-21), not a newly approved specification. The user authorized server-code consolidation without business-layer fusion and corresponding CLI work. The implemented choices were: Yuxu repository, Node 24 LTS, pnpm workspace, one Node server process and HTTP listener. Separate Taskbase and Secondbrain business models, databases, model configuration and schedules. Mac ASR worker stays remote. No source ingestion bridge, knowledge CLI commands, merged search or state machine.

See [specification index](../spec/README.md) for the confirmed architecture answers and remaining module specification work and [review findings](review-traceability.md) for unresolved acceptance gaps. The deployment exclusion below describes the original implementation task; a later explicit user request authorized preparation and startup for inspection, recorded in the implementation ledger.

## Original deliverables
1. Keep taskbase/, import fixed secondbrain snapshot in modules/secondbrain/, create apps/server/ composition root and packages/workbench-ui/.
2. Side-effect-free handlers and start/stop/health lifecycle; one brain runtime/recovery; retain Worker HTTP protocol through loopback. Explicit background switches, production no seed/mock. Absolute paths, isolated tokens/models. Drain 300s with existing worker completion routes available.
3. Async Git, SQL transaction context serialization, brain mutation coordination, singleton and maintenance scheduling. No changes to business approval semantics.
4. Preserve /v1 and /api; mount brain /brain with URL helpers, session and CSRF including native forms. Add /readyz and Owner-auth /v1/system/status.
5. Redesign light desktop-first UI with shared shell/tokens/navigation, Podcast / Knowledge / Writing / System. Preserve SSR and vanilla JS, no iframe. Complete old route/action map, keyboard/mobile at 390/1024/1440.
6. CLI same commands/outputs and address precedence; status/doctor unified service with old-server fallback only for 404/explicit unsupported. Standalone minimal runtime manifest, no workspace imports. Staging upgrade, retain previous runtime, reject active worker, preserve credentials/data. Explicit installation only.
7. Existing 398 brain and 116 taskbase test coverage plus host lifecycle/concurrency/auth/CLI artifact/browser tests. No paid models or production data. One systemd unit, old services/timers disabled during explicit rollout. Backup/rollback docs. No production deploy or actual CLI/launchd installation.

## Implementation boundaries
Agents own disjoint files and share interface decisions with coordinator. No commits until checks pass; final review required. Preserve original working tree edits. This plan and progress ledger are the durable execution record.
