# ARC 2.0 — Sprint 1 Progress Report

**Date:** 2026-12-27  
**Branch / Base:** `master` (local working tree — not yet committed or deployed)  
**Roadmap:** [ARC_V2_ROADMAP.md](./ARC_V2_ROADMAP.md)

---

## Completed in Sprint 1

### 1. Reusable Project Intelligence Engine (`src/lib/domain/project-intelligence.ts`)
- Workspace templates (`saas_startup`, `software_dev`, `content_creation`, `research`, `personal`, `custom`) with configurable 14-section definitions (`PROJECT_WORKSPACE_TEMPLATES`, `inferProjectTemplate`, `getEnabledSectionsForTemplate`).
  - `content_creation` checked before `saas_startup` so names like `"Startup Diaries"` classify correctly.
- Explainable Project Health Engine (`calculateProjectHealth`) returning strictly one of 6 states:
  `needs_attention`, `at_risk`, `no_alerts`, `insufficient_data`, `on_hold`, `completed` — each backed by `evidence[]` items and a concrete `nextAction`.
- Deterministic Next-Task Prioritization Engine (`prioritizeNextTasks`) scoring urgency, importance, impact, readiness/blockers (with waiting/blocked detection + optional available-time fit), and project objective alignment, with human-readable `explanation` and user override support.
- Project-wise recorded productivity (`recordedTaskMinutes`, `recordedSessionMinutes`, `totalRecordedMinutes`) and finance (`totalIncome`, `totalExpense`, `netCashflow`) reusing existing `tasks`, `milestones`, `study_sessions`, and `transactions`.
- Single-pass `Map`-indexed `buildFounderCommandSummary()` to avoid repeated `O(P * N)` filtering.

### 2. LeadSense Read-Only Live Connection Hardening
- Updated [types.ts](./src/integrations/leadsense/types.ts), [leadsense-adapter.ts](./src/integrations/leadsense/leadsense-adapter.ts), and [route.ts](./src/app/api/leadsense/route.ts) using **only** the verified existing `LEADSENSE_ENDPOINTS`.
- Introduced explicit connection states: `connected`, `unconfigured`, `unavailable`, `degraded`.
- `getPipelineSnapshot()` isolates `/api/prospects`, `/api/sales/clients`, and `/api/sales/reminders` failures using `Promise.allSettled()`, returning `null` + error message instead of `[]` or `0`.
- Outbound outreach drafts retain `requiresHumanApproval: true` (no autonomous sends).

### 3. Founder Command Center & Plan Workspace UI
- New reusable components under `src/components/founder/`:
  - `ProjectHealthBadge.tsx` — accessible badge for all 6 health statuses.
  - `FounderCommandPanel.tsx` — KPI strip (real stored totals), Next Best Task with rationale & persisted user override (`localStorage`), Projects Requiring Attention with evidence/next action, and Upcoming/Overdue Milestones (14d).
  - `LeadSenseStatusCard.tsx` — live connection badge, isolated Prospects/Clients/Reminders tiles (`—` when unavailable/unconfigured, never `0`), live stage distribution, manual Refresh, and Configure link.
- Upgraded [business/page.tsx](./src/app/(app)/business/page.tsx) with `FounderCommandPanel`, `LeadSenseStatusCard`, and explainable health evidence + recorded time + net cashflow in expandable project workspaces.
- Upgraded [page.tsx](./src/app/(app)/page.tsx) (Today Home) with compact **Founder Pulse** (`FounderCommandPanel compact`) preserving the existing hero, living mascot, Focus Mode, Daily Mission, Study Today, Timeline, Command Score, Executive Radar, and Daily Momentum.
- Upgraded [ProjectsGoalsViews.tsx](./src/components/plan/ProjectsGoalsViews.tsx) with template chip, `ProjectHealthBadge`, logged minutes tile, and health evidence panel.
- Upgraded [api/projects/route.ts](./src/app/api/projects/route.ts) to return enriched intelligence, `founderSummary`, `topNextTasks`, and backward-compatible `?limit=&offset=&overrideTaskId=` pagination.

### 4. Targeted Mandatory Technical Improvements
- **#1 Cross-platform path validation:** Hardened `isPathWithinAllowedDirectories()` in `src/guard/policy-engine.ts` and `local-agent/src/policy-enforcer.ts` to reject Windows drive (`C:\...`) and UNC paths against POSIX allowlists.
- **#2 Local JSON corruption handling & rolling backup:** Hardened `src/lib/db/local-repository.ts` to distinguish `ENOENT` from corruption, rotate the previous valid store into `<storeFile>.bak` via atomic metadata `fs.rename` (zero extra byte copy), quarantine corrupt files to `<storeFile>.corrupt-<timestamp>.bak`, auto-recover from valid `.bak`, and throw `LocalStoreCorruptionError` rather than wiping data silently. Safe SQLite migration plan documented in `ARC_V2_ROADMAP.md`.
- **#3 Pagination:** Added optional `?limit=&offset=` with `total` / `hasMore` to `GET /api/projects`.
- **#4 Failed integrations never appear as zero:** Fixed in `LeadSenseAdapter`, `GET /api/leadsense`, and `business` skill (`src/skills/core-skills.ts`).
- **#5 Research Skill verification:** Fixed `research` skill in `src/skills/core-skills.ts` to return `verified: false` with explicit unverified-synthesis evidence.
- **#6 Content Studio → Daily Briefings:** Added optional `contentStudioSummary` to `BriefingReport['sections']` (`src/lib/types.ts`), wired into `src/lib/briefings/generator.ts` (emitted only when upcoming/overdue recordings, publishes, or pending scripts exist), and rendered in `src/components/briefings/BriefingsWorkspace.tsx`. Older saved briefings remain untouched.
- **#9 ESLint warnings eliminated:** Replaced all 9 `<img>` tags in `src/components/content/` (`ContentStudioOverview.tsx`, `ContentSubViews.tsx`, `IdeaVaultAndPipeline.tsx`) with `next/image` `<Image ... unoptimized />` with explicit dimensions (**9 warnings → 0 warnings**).

---

## Verification Matrix (Mocked vs Live)

| Check | Status | Notes |
|---|---|---|
| `npm run typecheck` | PASS (`0` errors) | Baseline & Sprint 1 |
| `npm run lint` | PASS (`0` errors, `0` warnings) | Reduced from 9 warnings → 0 |
| `npm test` (unit + integration + security) | PASS (`59/59` files, `267/267` tests, `15.00s`) | Includes new `project-intelligence` & `arc-v2-reliability` suites |
| `npm run build` | PASS (`BUILD_EXIT=0`, `85/85` static pages) | Only 2 pre-existing Turbopack warnings in `tts-audio-cache.ts` |
| LeadSense API (`getPipelineSnapshot`) | **Mocked verification only** | Tested with stubbed `fetch` (unconfigured & degraded 500/503 cases). Live LeadSense server was not configured/reachable in this environment. |
| Research & Business Skills | **Static + unit test verification** | Live external LLM/API calls not exercised in CI tests. |
| UI viewport checks (desktop/mobile) | Not yet visually re-captured | Responsive Tailwind classes verified; live browser walkthrough recommended before deploy. |

---

## Architecture Decisions
1. **No duplicate tables / no destructive migrations:** All Sprint 1 intelligence computes deterministically over existing `projects`, `milestones`, `tasks`, `study_sessions`, `transactions`, and `content_items`.
2. **Explicit `null` vs `0` semantics:** Unavailable or unconfigured LeadSense metrics strictly return `null` with an error reason so UI shows `—`, never fake zeroes.
3. **Explainability over opaque scores:** Project health uses 6 named categorical states backed by concrete evidence entries instead of arbitrary numeric percentages.
4. **Backward-compatible API & snapshot schemas:** `contentStudioSummary` on `BriefingReport['sections']` is optional; `?limit=&offset=` on `GET /api/projects` is optional and returns all projects when omitted.

---

## Pending Work (Next Sprints)
- Dedicated `/projects/[id]` 14-section configurable workspace + optional `0013_project_workspace_config.sql` migration.
- Full decomposition of `src/app/(app)/page.tsx` (~1,730 lines) into focused cards.
- Surface Content Studio recording/publish milestones natively on the global `/calendar` grid.
- Full LeadSense workspace view, GitHub read-only webhook/API tracking, and infrastructure status connectors.
- Idea Incubator (Phase 4), Productivity Intelligence opt-in local agent (Phase 5), and ARC Chief of Staff event workflows (Phase 6).
- Safe SQLite repository adapter behind `ARC_LOCAL_STORAGE=sqlite` (per proposal in `ARC_V2_ROADMAP.md`).
- Pagination for `/api/tasks`, `/api/notes`, `/api/contacts`, `/api/notifications`.
- Update installation docs to cover migrations `0001`–`0012`.

---

## Known Limitations
- Pre-existing untracked draft `src/components/study/StudyFocusRing.tsx` was left untouched.
- Turbopack emits 2 pre-existing dynamic path warnings in `src/lib/ai/tts-audio-cache.ts` (unrelated to Sprint 1).
- User task override in `FounderCommandPanel` is currently persisted in browser `localStorage` (per-device); server-side preference persistence can be added in Phase 2 migration.
- No live LeadSense instance is running in this workspace, so LeadSense live connection status displays `Not Configured` until `LEADSENSE_API_URL` is provided.

---

## Phase 2 Completed (Project Intelligence Engine — 2026-12-27)

### Deliverables
- **14-Section Configurable Project Workspace (`/projects/[id]`):**
  - [projects/[id]/page.tsx](./src/app/(app)/projects/[id]/page.tsx), [ProjectWorkspaceClient.tsx](./src/components/projects/ProjectWorkspaceClient.tsx), [ProjectWorkspaceTabs.tsx](./src/components/projects/ProjectWorkspaceTabs.tsx).
  - Supports **unlimited custom projects** with template defaults (`saas_startup`, `software_dev`, `content_creation`, `research`, `personal`, `custom`) and per-project section toggles (keeping `overview` and `settings` always accessible).
  - Sections: Overview, Roadmap, Engineering, Tasks, Milestones, Analytics (Recharts real data), Business Metrics (LeadSense live card + CRM contacts), Finance (income/expense ledger + quick add), Knowledge & Docs, Decision History (timestamped append), Activity Timeline (real stored timestamps), AI Analyst, Integrations, Settings (metadata, template, sections, approval-gated delete).
- **Project Detail & Grounded Analyst APIs:**
  - [api/projects/[id]/route.ts](./src/app/api/projects/[id]/route.ts) — `GET` full enriched workspace payload, `PATCH` with `workspace_template`, `enabled_sections`, `objectives`, `repo_url`, and `append_decision` (graceful `409` if Supabase migration `0013` isn't applied yet), `DELETE` scoped to `auth.user.id`.
  - [api/projects/[id]/analyze/route.ts](./src/app/api/projects/[id]/analyze/route.ts) — `POST` grounded Q&A returning record citations (`mode: 'ai_grounded' | 'deterministic_grounded'`). Works offline/without AI keys via deterministic evidence synthesis.
- **Additive Backward-Compatible Migration:**
  - [0013_project_workspace_config.sql](./supabase/migrations/0013_project_workspace_config.sql) — adds optional `workspace_template`, `enabled_sections`, `objectives`, and `repo_url` columns to `public.projects` while leaving existing RLS policies untouched.
- **Cross-Module Links & Technical Improvements:**
  - Linked `/projects/[id]` from Founder Command Panel, Business Desk, Plan Projects drawer, and Universal Search (`GET /api/search`).
  - **#6 Complete:** Surfaced unpublished Content Studio recording & publish milestones natively in global `/calendar` ([CalendarWorkspace.tsx](./src/components/calendar/CalendarWorkspace.tsx)) using the same `content_items` IDs (`content-rec-<id>`, `content-pub-<id>`) with reschedule support via `PATCH /api/content/[id]`.
  - **#3 Complete:** Added backward-compatible `?limit=&offset=` pagination + `{ total, hasMore, limit, offset }` to `GET /api/tasks`, `GET /api/notes`, `GET /api/contacts`, and `GET /api/notifications`.
  - **#12 Complete:** Updated [README.md](./README.md) with all migrations `0001`–`0013`.
- **Next.js 16 Prerender Compatibility:**
  - Wrapped `AppShell` in `<Suspense>` inside [layout.tsx](./src/app/(app)/layout.tsx) and the dynamic loader inside [projects/[id]/page.tsx](./src/app/(app)/projects/[id]/page.tsx) so `/projects/[id]` compiles cleanly as Partial Prerender (`◐`).

### Verification (Phase 2)
- `npm.cmd run typecheck`: **PASS** (`0` errors)
- `npm.cmd run lint`: **PASS** (`0` errors, `0` warnings)
- `npm.cmd test`: **60/60 test files passed** (`270/270` tests; `planner-mode.test.ts` passed `10/10` in `1.56s` with 30s parallel-load timeout)
- `npm.cmd run build`: **PASS** (`BUILD_EXIT=0`, `86/86` pages; `/projects/[id]` built as `◐ Partial Prerender`)
- **Mocked vs Live:** GitHub repo stats, CI/CD, and Vercel/Supabase infra intentionally report `unconfigured` (no fake metrics). LeadSense remains unconfigured in this environment. AI Analyst tested statically + type/build; live LLM call depends on configured provider key.

---

## Phase 3 Completed (Live Project & Business Intelligence — 2026-12-27)

### Deliverables
- **Security & Encryption Layer:**
  - [ssrf-guard.ts](./src/lib/integrations/ssrf-guard.ts) — blocks cloud metadata IPs (`169.254.169.254`, `metadata.google.internal`), RFC1918 private ranges, embedded URL credentials, non-HTTP(S) schemes, and loopback unless explicitly allowed (`allowLoopback: true`).
  - [project-integration-store.ts](./src/lib/integrations/project-integration-store.ts) — AES-256-GCM encrypted token & webhook-secret storage reusing `token-crypto.ts` (zero plaintext tokens on disk or in API responses), strict `(userId, projectId)` isolation, configurable refresh interval + staleness detection, bounded webhook delivery dedupe log, and event dedupe log.
  - [0014_project_integrations.sql](./supabase/migrations/0014_project_integrations.sql) — additive server-only `project_integration_connections` (restrictive deny policy + `revoke all` from `anon`/`authenticated`/`public`) and owner-RLS `project_integration_events`. Registered in `tests/security/migration-rls.test.ts`.
  - Reviewed `0013_project_workspace_config.sql`: strictly additive `ADD COLUMN IF NOT EXISTS` statements, zero destructive edits, production untouched.
- **Zero-Cost Read-Only Connectors:**
  - [github-connector.ts](./src/lib/integrations/github-connector.ts) — multi-repo read-only GitHub REST API (commits, contributors, issues excluding PRs, PRs & review states, branches, releases, GitHub Actions workflow runs & failed builds), ETag `304 Not Modified` caching, rate-limit tracking, and constant-time HMAC-SHA256 webhook signature verification.
  - [infra-connector.ts](./src/lib/integrations/infra-connector.ts) — optional Vercel deployments, Render deploys, and Supabase Auth health connectors.
  - [leadsense-extended.ts](./src/lib/integrations/leadsense-extended.ts) — SSRF-guarded LeadSense extension adding `/api/sales/activities`, conversion % (`null` when either input unavailable), and Daily Briefings formatting helper.
- **Event-Driven Workflows, APIs & Grounded Analyst:**
  - [project-events.ts](./src/lib/domain/project-events.ts) — extracts duplicate-safe action suggestions (`failed_build`, `new_issue`, `new_release`, `failed_deployment`), derives live health/stale signals, and builds evidence-backed weekly project reports.
  - [api/projects/[id]/integrations/route.ts](./src/app/api/projects/[id]/integrations/route.ts) — `GET` masked metadata/events/signals; `POST` `connect`, `sync`, `disconnect`, `create_suggested_task` (duplicate-safe), `dismiss_event`.
  - [api/projects/[id]/report/route.ts](./src/app/api/projects/[id]/report/route.ts) — evidence-backed weekly project report endpoint.
  - [api/webhooks/github/[projectId]/route.ts](./src/app/api/webhooks/github/[projectId]/route.ts) — HMAC-SHA256 verified webhook handler rejecting invalid signatures (`401`) and duplicate `x-github-delivery` IDs.
  - [api/projects/[id]/analyze/route.ts](./src/app/api/projects/[id]/analyze/route.ts) — grounded in cached GitHub, LeadSense, and Infra snapshots with deterministic fallback for build failures, open issues, LeadSense growth, blockers, and next task.
  - [briefings/generator.ts](./src/lib/briefings/generator.ts) — optionally appends live LeadSense summary when configured.
- **Project Workspace UI Upgrade:**
  - [ProjectLiveIntelligence.tsx](./src/components/projects/ProjectLiveIntelligence.tsx) embedded in `/projects/[id]` **Engineering** (`mode="engineering"`) and **Integrations** (`mode="all"`) tabs — multi-repo GitHub management, token-clearing form, ETag/quota/stale badges, failed workflow logs, commits, weekly report panel, event action suggestions with one-click `+ Task`, and Vercel/Render/Supabase cards.
- **Reliability & Root-Cause Performance Fixes:**
  - [local-repository.ts](./src/lib/db/local-repository.ts) — interrupted atomic-write recovery: on `ENOENT` for main store, checks and recovers from `<storeFile>.bak` instead of returning empty store. Added `removeMany()` for single-write batch deletes.
  - [planner/service.ts](./src/lib/planner/service.ts) — refactored `undoSavedPlan()` to prefetch tasks/revisions once into `Map`s and call `removeMany()`, cutting ~360 reads + ~180 writes down to 2 reads + 2 writes (**`planner-mode.test.ts` dropped from 15s timeout to 1.70s under full parallel suite with default 5s timeout restored**).

### Configuration Instructions (Zero-Cost Optional Env Vars)
- `ARC_INTEGRATION_ENCRYPTION_KEY`: 32-byte hex or base64 key (required in production to encrypt tokens).
- `LEADSENSE_API_URL` / `LEADSENSE_API_TOKEN`: optional read-only LeadSense endpoint.
- `VERCEL_API_TOKEN` / `RENDER_API_KEY`: optional read-only infra tokens (or connect per-project directly in `/projects/[id]` → **Integrations**).
- GitHub Webhook URL: `https://<your-domain>/api/webhooks/github/<projectId>` with a matching webhook secret configured on the repo integration (events: `workflow_run`, `issues`, `release`).

### Verification (Phase 3)
- `npm.cmd run typecheck`: **PASS** (`0` errors)
- `npm.cmd run lint`: **PASS** (`0` errors, `0` warnings)
- `npm.cmd test`: **PASS** (`61/61` test files, `275/275` tests, `17.30s`)
- `npm.cmd run build`: **PASS** (`BUILD_EXIT=0`, `86/86` pages; includes `/api/projects/[id]/integrations`, `/api/projects/[id]/report`, `/api/webhooks/github/[projectId]`)
- **Mocked vs Live Verification:**
  - **Mocked / unit-tested:** SSRF blocking, HMAC-SHA256 webhook signature verification, AES-256-GCM encryption & masking, user/project isolation, duplicate webhook/event rejection, GitHub sync (commits, PR-excluded issues, failed runs, ETag `304`), interrupted-write `.bak` recovery, weekly report math, migration RLS audit (`0001`–`0014`).
  - **Not live-tested in this environment:** Real GitHub, Vercel, Render, Supabase, and LeadSense API calls require user-provided read-only credentials. No live browser screenshot pass was run in this turn.

---

## Phase 4 Completed (Intelligent Idea Incubator — 2026-12-27)

### Deliverables
- **Domain Engine ([idea-incubator.ts](./src/lib/domain/idea-incubator.ts)):**
  - Lifecycle: `captured → research → validation → evaluation → ready_to_build → converted` (+ `parked`, `rejected`, `archived`) with safe transition guards (`canTransitionIdeaStage`).
  - Natural capture extraction (`extractIdeaDraftFromText`) preserving exact `original_idea`.
  - Explainable 10-factor configurable-weight evaluation engine (`evaluateIdea`) with per-factor evidence, missing-field checklist, confidence level, manual overrides, and honest heuristic disclaimer.
  - Dynamic Founder Workload Intelligence (`assessFounderWorkload`) across active projects, blockers, overdue tasks, upcoming deadlines, study goal, and Content Studio schedule.
  - Idempotent conversion preview builder (`buildProjectConversionPreview`) with template inference and zero hardcoded project names.
- **Database & Dual-Repo Parity:**
  - [0015_idea_incubator.sql](./supabase/migrations/0015_idea_incubator.sql) — additive `public.startup_ideas` table with `(user_id, stage)` and `(user_id, updated_at desc)` indexes and strict owner RLS (`auth.uid() = user_id`). Audited by `tests/security/migration-rls.test.ts`.
  - Registered `startup_ideas` in [repository.ts](./src/lib/db/repository.ts), [local-repository.ts](./src/lib/db/local-repository.ts), and [supabase-repository.ts](./src/lib/db/supabase-repository.ts).
- **APIs (Paginated, Authenticated, User-Isolated):**
  - [api/ideas/route.ts](./src/app/api/ideas/route.ts) (`GET` paginated/filtered/sorted + workload + stage counts + upcoming validations; `POST` create).
  - [api/ideas/[id]/route.ts](./src/app/api/ideas/[id]/route.ts) (`GET`, `PATCH` with experiment/feedback/decision/document appends & lifecycle checks, `DELETE`).
  - [api/ideas/[id]/analyze/route.ts](./src/app/api/ideas/[id]/analyze/route.ts) (`POST` grounded AI Idea Analyst via ARC Model Router + offline deterministic fallback; unverified AI hypotheses explicitly labeled).
  - [api/ideas/[id]/convert/route.ts](./src/app/api/ideas/[id]/convert/route.ts) (`GET` preview; `POST` idempotent conversion creating project, docs, MVP milestones, and tasks while preserving idea history).
  - [api/ideas/[id]/tasks/route.ts](./src/app/api/ideas/[id]/tasks/route.ts) (`POST` duplicate-safe validation task linked to ARC `tasks`).
- **UI Workspaces (`/ideas` & `/ideas/[id]`):**
  - [IdeaIncubatorClient.tsx](./src/components/ideas/IdeaIncubatorClient.tsx) & [ideas/page.tsx](./src/app/(app)/ideas/page.tsx) — Command Center with workload advisory, instant capture bar, KPI strip, upcoming validation deadlines, List / Kanban Pipeline / Radar Comparison views.
  - [IdeaWorkspaceClient.tsx](./src/components/ideas/IdeaWorkspaceClient.tsx) & [ideas/[id]/page.tsx](./src/app/(app)/ideas/[id]/page.tsx) — Overview, Research & Market, Validation & Feedback (with `+ Task`), Evaluation (Recharts Radar + 10 factor overrides), Decisions & Links, AI Analyst, and Conversion Preview Modal.
- **Cross-Module Integration:**
  - `Ctrl+Alt+I` / `Cmd+Option+I` shortcut, More menu link, and Command Palette entry in [AppShell.tsx](./src/components/layout/AppShell.tsx).
  - `kind: 'idea'` in [QuickCaptureModal.tsx](./src/components/QuickCaptureModal.tsx) and [quick-capture/route.ts](./src/app/api/quick-capture/route.ts).
  - Natural `"save an idea ..."` interception in [ai/command/route.ts](./src/app/api/ai/command/route.ts).
  - Universal Search ([search/route.ts](./src/app/api/search/route.ts)), Daily Briefings validation deadlines ([generator.ts](./src/lib/briefings/generator.ts)), and Founder Command Center quick link ([FounderCommandPanel.tsx](./src/components/founder/FounderCommandPanel.tsx)).
  - Updated [README.md](./README.md) migration list (`0001`–`0015`).
- **Phase 3 Security Hardening:**
  - Hardened [ssrf-guard.ts](./src/lib/integrations/ssrf-guard.ts) with IPv4-mapped IPv6 (`::ffff:*` dotted & hex), NAT64, ULA, Teredo, multicast checks, `resolveAndValidateIntegrationUrl()` (DNS rebinding defense), and `safeIntegrationFetch()` (manual redirects, max 3 hops, HTTPS downgrade block).

### Verification (Phase 4)
- `npm.cmd run typecheck`: **PASS** (`0` errors)
- `npm.cmd run lint`: **PASS** (`0` errors, `0` warnings)
- `npm.cmd test`: **PASS** (`62/62` test files, `281/281` tests, `18.25s`, including 6 new tests in `phase4-idea-incubator.test.ts` and RLS audit of `0015`)
- `npm.cmd run build`: **PASS** (`BUILD_EXIT=0`, `89/89` pages; `/ideas` `○`, `/ideas/[id]` `◐ Partial Prerender`)
- **Not live-tested in this environment:** Live desktop/mobile visual screenshot pass and live LLM call in AI Idea Analyst (offline deterministic fallback works immediately).

---

## Phase 5 Completed (Intelligent Productivity & Activity Tracking — 2026-12-27)

### Deliverables
- **Pure Domain Engine ([productivity-intelligence.ts](./src/lib/domain/productivity-intelligence.ts)):**
  - Opt-in & privacy gates (`createDefaultTrackingSettings`, `shouldCaptureActivity`, `stripForbiddenActivityFields`, `sanitizeActivityLabel`). Unconditionally strips forbidden keys (`keystrokes`, `clipboard`, `password`, `screenshot`, `window_content`, `cookie`, `token`, etc.).
  - Conservative automatic project detection (`matchActivityToProject`): active Focus Mode session (`high`) → explicit rule path (`high`) → window keyword (`medium`) → repo slug (`high`) → generic unattributed activity (`none`, never guessed).
  - Interval overlap deduplication (`deduplicateActivityIntervals`): priority order `manual` > `focus_session` > `study_session` > `local_agent`, eliminating double-counting and strictly separating `calendarScheduledSeconds`, `idleSeconds`, and completed task outcome markers.
  - Context-switch calculator (`computeContextSwitches`), daily series, 30-day activity heatmap, app usage, category breakdown, goal alignment %, neglected active projects (7d+), tasks exceeding estimate, advisory schedule recommendations (never auto-reschedules!), daily/weekly/monthly report builders (JSON + CSV), and grounded deterministic analyst (`answerProductivityQuestion`).
- **Database Migration & Dual-Repo Parity:**
  - [0016_productivity_activity.sql](./supabase/migrations/0016_productivity_activity.sql) — additive `public.activity_events` and `public.activity_tracking_settings` (`tracking_enabled` default `false`, `local_only` default `true`) with strict owner RLS (`auth.uid() = user_id`) and indexes. Audited by `tests/security/migration-rls.test.ts`.
  - Registered in [repository.ts](./src/lib/db/repository.ts), [local-repository.ts](./src/lib/db/local-repository.ts), and [supabase-repository.ts](./src/lib/db/supabase-repository.ts).
- **Windows Local Activity Tracker ([activity-tracker.ts](./local-agent/src/activity-tracker.ts)):**
  - Disabled by default; native Win32 APIs (`GetForegroundWindow`, `GetWindowThreadProcessId`, `GetLastInputInfo`, `LogonUI` lock screen detection) — zero keystrokes, clipboard, passwords, private messages, or screenshots.
  - Session boundary merging, auto-pause on lock/idle, excluded-app drop before persistence, Emergency Stop enforcement, bounded 2,000-entry ring buffer, retention pruning, atomic `.bak` crash recovery, and loopback endpoints (`/activity/status`, `/activity/configure`, `/activity/sync`, `/activity/clear`) wired into [local-agent/src/index.ts](./local-agent/src/index.ts) and [local-agent-bridge.ts](./src/integrations/local-agent/local-agent-bridge.ts).
- **Server APIs (Authenticated, Paginated, User-Isolated, Privacy-Gated):**
  - [api/productivity/route.ts](./src/app/api/productivity/route.ts) (`GET` snapshot + filtered/paginated timeline + `?scope=project`; `POST` `log_manual`, `correct_project`, `ingest_batch` respecting opt-in/pause/local-only, `delete_event`).
  - [api/productivity/settings/route.ts](./src/app/api/productivity/settings/route.ts) (`GET`, `GET ?export=1`, `PATCH` synced to paired local agent, `DELETE` tracked history).
  - [api/productivity/analyze/route.ts](./src/app/api/productivity/analyze/route.ts) (`POST` grounded AI Productivity Analyst via `routeAndCompleteModel`; deterministic local-only answer when `local_only` is enabled or AI unavailable).
  - [api/productivity/report/route.ts](./src/app/api/productivity/report/route.ts) (`GET` daily/weekly/monthly JSON & CSV).
- **UI & Cross-Module Integration:**
  - [ProductivityCommandTab.tsx](./src/components/productivity/ProductivityCommandTab.tsx) & [ProductivitySettingsPanel.tsx](./src/components/productivity/ProductivitySettingsPanel.tsx) added as the **Activity & Privacy** tab inside [progress/page.tsx](./src/app/(app)/progress/page.tsx).
  - [ProjectProductivityCard.tsx](./src/components/productivity/ProjectProductivityCard.tsx) embedded in `/projects/[id]` **Analytics** tab ([ProjectWorkspaceTabs.tsx](./src/components/projects/ProjectWorkspaceTabs.tsx)).
  - `Ctrl+Alt+F` / `Cmd+Option+F` Focus Mode shortcut hint & listener in [AppShell.tsx](./src/components/layout/AppShell.tsx).
  - Natural `"ARC, let's work on <project>."` intent in [ai/command/route.ts](./src/app/api/ai/command/route.ts).
  - Optional `productivitySummary` in Daily Briefings ([generator.ts](./src/lib/briefings/generator.ts)).
  - Updated [README.md](./README.md) migration list (`0001`–`0016`).

### Measured Local Tracker Resource Benchmark (Node.js)
- Workload: 2,000 alternating app-switch samples + atomic JSON flush (current timestamps, full 2,000-entry ring buffer retained)
- Wall time: `113 ms` · User CPU: `47 ms` · Sys CPU: `0 ms`
- Heap delta: `2.27 MB` (process RSS: `66.94 MB`) · Disk store: `628,912 bytes` (~614 KB)

### Verification (Phase 5)
- `npm.cmd run typecheck`: **PASS** (`0` errors)
- `npm.cmd --prefix local-agent run typecheck`: **PASS** (`0` errors)
- `npm.cmd --prefix local-agent run build`: **PASS** (`0` errors)
- `npm.cmd run lint`: **PASS** (`0` errors, `0` warnings)
- `npm.cmd test`: **63/63 test files passed** (`288/288` tests — `phase5-productivity.test.ts` 7/7 in `38ms`, RLS audit of `0001`–`0016` passed)
- **Mocked vs Live Verification:**
  - **Mocked / unit-tested:** idle detection, lock/unlock, session boundaries, excluded apps, forbidden-field stripping, overlap deduplication, calendar-vs-active separation, project detection confidence, emergency stop, restart recovery, user isolation, reports, grounded analyst answers, and RLS audit.
  - **Not live-tested in this environment:** Live interactive Windows `GetForegroundWindow` / `LogonUI` PowerShell polling soak test and desktop/mobile visual screenshot pass.

---

## Phase 6 Completed (Proactive AI Chief of Staff — 2026-12-27)

### Deliverables
- **Unified Context & Memory Link Engine ([context-engine.ts](./src/lib/chief-of-staff/context-engine.ts)):**
  - Bounded, token-budgeted retrieval across all 15 modules (`projects`, `leadsense`, `github`, `deployments`, `productivity`, `ideas`, `study`, `calendar`, `finance`, `content`, `crm`, `vault`, `tasks`, `memory`, `approvals`).
  - Tags every snippet with `source`, `timestamp`, `projectId`, `freshness`, `permissionScope`, `trustLevel`, and `evidenceRef`; runs `sanitizeUntrustedExternalText()` to neutralize prompt injection and redact credentials; computes `memoryLinks` distinguishing observed facts from AI inferences.
- **Proactive Event Intelligence ([event-intelligence.ts](./src/lib/chief-of-staff/event-intelligence.ts)):**
  - Covers 17 event categories (`failed_deployment`, `failed_ci`, `new_github_issue`, `new_release`, `overdue_task`, `upcoming_milestone`, `project_inactivity`, `upcoming_meeting`, `content_recording_deadline`, `upcoming_publication`, `overdue_followup`, `new_idea`, `idea_validation_deadline`, `study_target_deviation`, `excessive_workload`, `focus_session_complete`, `daily_review`, `weekly_review`).
  - Persists insights into `intelligence_insights` with deduplicated fingerprints, cooldowns, snooze expiry, and disabled-type suppression.
- **Daily Planning & Founder Reports ([planning-and-reports.ts](./src/lib/chief-of-staff/planning-and-reports.ts)):**
  - `buildDailyPlanPreview()` preserves fixed Google Calendar commitments, allocates study/break/task blocks strictly within capacity, explains priorities, and always sets `requiresApproval: true`.
  - `buildFounderIntelligenceReport()` exports weekly/monthly JSON, CSV, and Markdown reports with explicit `dataSources` and `missingInformation`.
- **Guarded Workflow Engine & Routines ([workflow-engine.ts](./src/lib/chief-of-staff/workflow-engine.ts)):**
  - Opt-in trigger-condition-action automation with dry-run previews, idempotency keys, active-run overlap checks, cooldowns, recursion depth cap (`<= 1`), bounded retries, Emergency Stop enforcement, and hard rejection of autonomous sensitive external/L5 actions.
  - Dynamic `buildContextualRoutines()` (`Start <Project> work`, `Start study session`, `Prepare Startup Diaries`).
- **Database, APIs & UI:**
  - [0017_chief_of_staff.sql](./supabase/migrations/0017_chief_of_staff.sql) (`intelligence_insights`, `workflow_runs`, `chief_of_staff_settings` — owner RLS, audited).
  - [api/chief-of-staff/route.ts](./src/app/api/chief-of-staff/route.ts) & [api/chief-of-staff/report/route.ts](./src/app/api/chief-of-staff/report/route.ts).
  - [ChiefOfStaffClient.tsx](./src/components/chief-of-staff/ChiefOfStaffClient.tsx) & [chief-of-staff/page.tsx](./src/app/(app)/chief-of-staff/page.tsx).
  - Unified cross-module chat intents in [ai/command/route.ts](./src/app/api/ai/command/route.ts), AI Usage Dashboard helper in [router.ts](./src/models/router.ts), shortcuts (`Ctrl+Alt+J`, `Ctrl+Alt+B`) in [AppShell.tsx](./src/components/layout/AppShell.tsx), and SSRF `resolveValidatedDestination()` in [ssrf-guard.ts](./src/lib/integrations/ssrf-guard.ts).

### Final Verification (Phase 6 / Full ARC 2.0)
- `npm.cmd run typecheck`: **PASS** (`TC=0`)
- `npm.cmd run lint`: **PASS** (`LINT=0`, `0` errors, `0` warnings)
- `npm.cmd test`: **64/64 test files passed, 293/293 tests passed** (`15.85s`, `TEST=0`)
- `npm.cmd --prefix local-agent run typecheck`: **PASS** (`AGENT_TC=0`)
- `npm.cmd --prefix local-agent run build`: **PASS** (`AGENT_BUILD=0`)
- `npm.cmd run build`: **PASS** (`BUILD=0`, **96/96 pages**)
- See [ARC_V2_FINAL_REPORT.md](./ARC_V2_FINAL_REPORT.md) for the complete platform summary.
