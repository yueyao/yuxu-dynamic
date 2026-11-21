# Unified workbench UI contract and route map

The workbench serves a single owner spending long sessions collecting podcasts, reviewing knowledge and writing. The visual system uses pale gray, white, dark ink and one blue accent. Navigation and operational content take precedence over decoration. The historical implementation reference is [unified-workbench-plan.md](unified-workbench-plan.md). [Q03/Q08–Q11](../spec/architecture-alignment.md) now confirm one application process/entrypoint, a unified home and interaction model, a knowledge-first acceptance flow and desktop priority. This map still records current routes; no route migration or standalone retirement has yet been implemented.

## Shared presentation

- `packages/workbench-ui/navigation.js` is the single navigation definition: Podcast / Knowledge / Writing / System, with Chinese labels in the interface.
- `packages/workbench-ui/shell.js` renders the same sidebar for Taskbase and Secondbrain; it also handles mobile navigation and sign-out. `shell.css` owns tokens, shell, focus treatment, controls, tables and status colors. `brain.css` provides SSR content patterns; existing Taskbase feature layouts stay in `web/public/styles.css` and `analysis.css`.
- The host serves these assets at `/workbench/`. No business package is imported by the shared UI. Taskbase remains vanilla JavaScript; Secondbrain remains SSR with small inline scripts. There is no iframe or additional frontend framework.
- Desktop: 224 px sidebar, contained scrolling navigation, flexible content and compact table rows. At 1024 px the sidebar becomes 200 px. At 760 px and below navigation becomes a disclosure above the content, forms wrap, and wide tables scroll inside their content container. Reading columns remain bounded on large screens.
- Navigation uses native links and details, with `aria-current` for the current page. Mobile Escape returns focus to the navigation toggle. A skip link reaches the main content. Taskbase dialogs trap focus by default, support Escape and restore focus to their trigger. Loading, retryable errors, existing empty states and disabled operations remain visible.

## Podcast and system routes

These hash routes retain the existing Taskbase APIs and action semantics. `/v1`, `/api/platform`, `/api/podcast`, `/api/transcription` and the analysis APIs are unchanged.

| Existing route | Unified navigation | Retained actions |
|---|---|---|
| `/#/overview` | Podcast → Overview | Current counts, recent tasks, collection shortcut, schedule and library shortcuts |
| `/#/podcast-shows` | Podcast → Shows | Add programs, inspect detail, collect metadata, create schedules, manage subscriptions |
| `/#/podcast-shows?tab=candidate` | Shows → Candidates | Search, select, collect, archive/restore candidate programs |
| `/#/episodes` | Podcast → Episodes and transcripts | Filter/sort/page episodes, inspect detail, enqueue transcription |
| `/#/episodes?tab=transcripts` | Episodes → Transcripts | Filter/page transcripts, read and download Markdown |
| `/#/transcript/:episodeId` | Episode detail | Read existing transcript, version metadata, Markdown download |
| `/#/tasks?tab=transcribe` | Podcast → Tasks | Filter/page queue, batch selection, retry/cancel/reprocess and result navigation |
| `/#/tasks?tab=collect` | Tasks → Collection | Submit/inspect collection tasks and task logs/results |
| `/#/tasks?tab=analysis` | Tasks → Analysis | Submit/inspect analysis jobs |
| `/#/analysis` plus existing query | Analysis detail | Summary/topic navigation, source references, copy/export and regenerate |
| `/#/tasks-all` | System → All tasks | Filter/cursor pagination, submit, inspect events/logs/results, retry, close |
| `/#/apps` | System → Apps and credentials | Register/update app, view task definitions, rotate/copy Worker token |
| `/#/schedules` | System → Podcast schedules | Create/update schedule, enable/disable and inspect schedule history |
| `/#/system` (new) | System → Service status | Session-authenticated `/api/system/status`; refresh readiness, uptime, version, module state and latest errors |

Aliases remain: `podcast-candidates` → `podcast-shows?tab=candidate`, `transcribe-queue` → `tasks?tab=transcribe`, `podcast-tasks` → `tasks?tab=collect`. Deep links keep their query parameters. Existing DOM IDs used by `app.js` are retained. Navigation elements now use semantic links with the existing `data-route` contract.

## Knowledge and writing routes

For every row below, the unified URL is `/brain` plus the original path. Standalone rendering defaults to an empty base path; the standalone server currently fails to serve the shared assets (review R10), so URL rendering tests do not establish a working standalone UI. Existing query parameters and encoded identifiers are retained.

| Original path | Unified navigation / purpose |
|---|---|
| `/` | Knowledge → Overview; ingest, digest, usage and review shortcuts |
| `/articles`, `/articles/:rawPath` | Knowledge → Sources; filtering, sorting, pagination, source timeline and draft detail |
| `/audit`, `/audit/:draftId` | Knowledge → Review; findings, search, accept/reject, bulk review and job progress |
| `/audit/matches`, `/audit/:draftId/matches` | Review → Matching suggestions and batch report |
| `/review`, `/review/:draftId` | Preserved compatibility redirects to mounted audit routes |
| `/nodes`, `/nodes/:file` | Knowledge → Nodes; type/search filters, bubble visualization, claims pagination and link creation |
| `/topics` | Knowledge → Topic map; filter/page topic coverage, node/article/QA links |
| `/claims` | Knowledge → Claims; filter/page stored judgments |
| `/search` | Knowledge → Search; query existing knowledge and review context |
| `/kb-health`, `/orphans` | Knowledge → Health; inspect issues, merge/deduplicate/archive and orphan review |
| `/exceptions` | Knowledge → Exceptions; preserved operational exception view |
| `/compose`, `/compose/:id` | Writing → Editor; create, outline, body generation, refinement, version history and restore |
| `/compose/:id/diff` | Article → Version comparison |
| `/compose/:id/export.md` | Article → Markdown export |
| `/deai` | Writing → Style cleanup; deterministic analysis, rewrite and output copy |
| `/qa` | Writing → Question chains; source selection, generation and saved results |
| `/operations`, `/admin` | System → Knowledge operations; `/admin` keeps its redirect |
| `/usage` | System → Model usage by day/profile |
| `/guide`, `/about` | System → Usage guide / About |

## Preserved Secondbrain mutations

All of these POST paths receive the `/brain` prefix under the unified host. They retain existing approval, model-use confirmation and business behavior.

| Area | Original POST paths |
|---|---|
| Ingestion | `/actions/ingest`, `/actions/digest` |
| Individual review | `/audit/:draftId/accept`, `/audit/:draftId/reject`; compatible `/review/:draftId/...` paths |
| Batch review | `/actions/review/preflight`, `/actions/review/bulk-accept`, `/actions/review/repair`, `/actions/review/reject-blocked`, `/actions/review/shadow-matches`, `/actions/review/adopt-match` |
| Nodes and health | `/actions/nodes/link`, `/actions/health/cleanup-duplicates`, `/actions/health/archive-unsourced`, `/actions/health/dedupe-claims`, `/actions/health/merge-nodes` |
| Writing | `/actions/compose/create`, `/actions/compose/outline`, `/actions/compose/outline/generate`, `/actions/compose/body/generate`, `/actions/compose/refine`, `/actions/compose/restore`, `/actions/compose/deai`, `/actions/compose/finalize`, `/actions/compose/reopen` |
| Independent tools | `/actions/deai/analyze`, `/actions/deai/rewrite`, `/actions/qa` |
| Worker | `/actions/worker/pause`, `/actions/worker/resume` |
| Operations | `/actions/ops/config`, `/actions/ops/scan`, `/actions/ops/sync`, `/actions/ops/backup`, `/actions/ops/repo/pull`, `/actions/ops/repo/push`, `/actions/ops/repo/all`, `/actions/ops/repo/remote` |

Brain JSON GET APIs also mount under `/brain`: `/api/health`, `/api/queue`, `/api/reviews/:id`, `/api/overview`, `/api/usage`, `/api/search`, `/api/jobs`, `/api/jobs/:id`. Overview polling and bulk-job polling explicitly use the same URL helper as links and forms.

## Rendering and authentication boundary

The host calls `withPresentation({ basePath, csrfToken, username, path, nonce }, callback)` around the brain handler. `path` is the original pathname including the mount; the request-scoped AsyncLocalStorage context survives asynchronous reads and is isolated between requests. No mutable module-level render configuration is used.

`brainUrl(path)` constructs only local absolute URLs, at their construction sites in templates, pagination, references, scripts and server redirects. Responses are never rewritten. `csrfField()` emits an escaped hidden `_csrf` input for native POST forms; GET forms deliberately omit it to avoid putting tokens in URLs. Inline fetch mutations set `x-csrf-token`. Each inline script receives the host nonce, and confirmation attributes are delegated through the nonce-bearing listener rather than inline event attributes. User data is HTML-escaped or serialized with script-safe JSON as appropriate.

Login keeps the original session API and supports `returnTo` for local `/brain` paths or Taskbase hash routes. External origins and protocol-relative targets are rejected. Sign-out uses the existing session endpoint and CSRF header.

## Verification record

- Module TypeScript check passes.
- `vitest run apps/server/test/presentation.test.ts apps/server/test/e2e.test.ts`: 35 passing tests, including the existing 29 route/business e2e tests and 6 new rendering-boundary tests.
- New coverage: standalone default paths, malformed/nonlocal URLs, interleaved context isolation, encoded paths and pagination, native POST/alternate action CSRF, GET token omission, job polling/redirect paths, CSP nonces and hostile-string escaping.
- The legacy navigation e2e assertion now checks the four shared sections and current-page semantics. Business assertions remain intact; the overview title assertion follows the new title.
- Root `pnpm smoke:web` passed: 16 real Chrome screenshots at 390 / 1024 / 1440; native forms, bulk fetch CSRF, mounted redirects, CSP, navigation, focus and page overflow. See `.test-output/unified-ui/report.json`.
