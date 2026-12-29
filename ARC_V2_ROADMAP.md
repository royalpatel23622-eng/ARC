# ARC 2.0 — Founder Operating System Roadmap

> Living implementation checklist covering Phases 1–6 and all 15 Mandatory Technical Improvements.
> Built incrementally on top of the existing ARC architecture without rebuilding working modules or duplicating database tables.

---

## Status Legend
- `[x]` Completed & verified in Sprint 1
- `[~]` Partially implemented in Sprint 1 (details noted)
- `[ ]` Planned for subsequent sprints

---

## Phase 1 — Founder Command Center
- [x] Reusable `ProjectHealthBadge`, `FounderCommandPanel`, and `LeadSenseStatusCard` components (`src/components/founder/`)
- [x] Executive Home (`/`) Founder Pulse section: active project alerts, overdue deliverables, upcoming milestones, next recommended task with rationale & override
- [x] Business Command Center (`/business`) upgraded with explainable project health, LeadSense live connection status/pipeline, project-wise productivity & finance metrics
- [ ] Full home page decomposition into smaller feature cards (incremental refactor of `src/app/(app)/page.tsx` ~1,700 lines)
- [ ] Upcoming meetings (live synced Google Calendar widget directly inside Founder Command Center)
- [ ] Recent GitHub development activity feed on Founder Command Center (depends on Phase 3 webhooks)
- [ ] Cross-project AI-generated weekly executive insight card backed by stored evidence

## Phase 2 — Project Intelligence Engine
- [x] Pure domain module `src/lib/domain/project-intelligence.ts` reusing existing `projects`, `milestones`, `tasks`, `study_sessions`, `transactions`
- [x] Workspace templates (`saas_startup`, `software_dev`, `content_creation`, `research`, `personal`, `custom`) with configurable section lists
- [x] Explainable Project Health Engine (`needs_attention`, `at_risk`, `no_alerts`, `insufficient_data`, `on_hold`, `completed`) with `EvidenceItem[]` and concrete `nextAction`
- [x] Deterministic Next-Task Prioritization Engine (urgency, importance, impact, readiness/blockers, available time, project objective alignment, explanation, user override)
- [x] Project-wise recorded productivity (linked task actual minutes + completed study sessions) and finance totals (income/expense/net)
- [x] Surfaced in `/api/projects` (backward-compatible) and `/plan` Projects workspace cards + detail drawer
- [x] Dedicated `/projects/[id]` 14-section configurable workspace page (Overview, Roadmap, Engineering, Tasks, Milestones, Analytics, Business metrics, Finance, Knowledge & docs, Decision history, Activity timeline, AI project analyst, Integrations, Settings)
- [x] Optional DB migration (`0013_project_workspace_config.sql`) to persist per-project `template`, `enabled_sections`, `objectives`, and `repo_url` server-side (graceful 409 notice if unmigrated on Supabase)

## Phase 3 — LeadSense & Live Project Intelligence
- [x] Hardened read-only live LeadSense adapter (`src/integrations/leadsense/leadsense-adapter.ts` + `src/lib/integrations/leadsense-extended.ts`) reusing verified `LEADSENSE_ENDPOINTS` with SSRF guard, `/api/sales/activities`, and conversion % (strictly `null` when unavailable)
- [x] Explicit connection states (`connected`, `unconfigured`, `unavailable`, `degraded`) — failed/unconfigured requests never appear as `0`
- [x] Reusable encrypted per-project integration store (`src/lib/integrations/project-integration-store.ts`, AES-256-GCM via `token-crypto.ts`) supporting unlimited custom projects
- [x] Multi-repo read-only GitHub connector (`src/lib/integrations/github-connector.ts`): commits, contributors, issues (PRs excluded), PRs/review state, branches, releases, GitHub Actions runs/failed builds, ETag `304` caching, rate-limit tracking
- [x] Authenticated GitHub webhook route (`/api/webhooks/github/[projectId]`) with HMAC-SHA256 `timingSafeEqual` verification and duplicate `x-github-delivery` rejection
- [x] Optional zero-cost infrastructure connectors (`src/lib/integrations/infra-connector.ts`) for Vercel, Render, and Supabase health
- [x] Event-driven workflow engine (`src/lib/domain/project-events.ts`): failed builds, open issues, releases, failed deployments, stale indicators, duplicate-safe `+ Task` creation, evidence-backed weekly report (`/api/projects/[id]/report`)
- [x] LeadSense status wired into Daily Briefings (`src/lib/briefings/generator.ts`) without breaking offline briefings
- [x] AI Project Analyst (`/api/projects/[id]/analyze`) grounded in live GitHub/LeadSense/Infra snapshots + deterministic offline fallback
- [x] Root-cause fix for `undoSavedPlan` (`src/lib/planner/service.ts` + `LocalRepository.removeMany`) — dropped `planner-mode.test.ts` from 15s timeout to ~1.7s
- [x] Interrupted atomic write crash recovery in `LocalRepository.readStore` (recovers from `.bak` on `ENOENT`)
- [x] Additive SQL migration `supabase/migrations/0014_project_integrations.sql` (strict server-only RLS on `project_integration_connections`, owner RLS on `project_integration_events`)
- [ ] Live production verification with real authorized GitHub, Vercel, Render, Supabase, and LeadSense tokens (not connected in this workspace)
- [ ] Desktop/mobile browser screenshot pass of `/projects/[id]` Engineering & Integrations tabs across loading/empty/disconnected/stale/error states

## Phase 4 — Idea Incubator
- [x] Lifecycle workflow: `Captured → Research → Validation → Evaluation → Ready to Build → Converted to Project` (plus `Parked`, `Rejected`, `Archived`)
- [x] Dedicated `/ideas` Command Center (List, Kanban Pipeline, Compare Radar & table, search/filter/sort, quick capture, upcoming validation deadlines)
- [x] Comprehensive `/ideas/[id]` workspace (Overview, Research & Market, Validation & Feedback, Evaluation radar + overrides, Decisions & Links, AI Analyst)
- [x] Explainable 10-factor configurable-weight heuristic evaluation engine (explicitly labeled as heuristic, never guaranteed success)
- [x] Founder Workload Intelligence advisory (active projects, blockers, overdue tasks, study goal, Content Studio schedule) with manual override
- [x] Safe idempotent idea → project conversion with preview modal (transfers objectives, risks, decisions, docs, starter MVP milestones & tasks)
- [x] Universal capture (`Quick Capture`, `ARC AI command`, `Ctrl+Alt+I`, Command Palette) + Search + Daily Briefings validation deadlines
- [x] Additive migration `0015_idea_incubator.sql` with strict owner RLS & dual `LocalRepository` / `SupabaseRepository` parity
- [x] Hardened SSRF guard (`ssrf-guard.ts`): IPv4-mapped IPv6, NAT64, ULA, Teredo, DNS rebinding protection, and manual redirect validation
- [ ] Live desktop/mobile visual screenshot pass of `/ideas` and `/ideas/[id]`

## Phase 5 — Productivity Intelligence
- [x] Explicit opt-in Windows local agent activity tracking (`local-agent/src/activity-tracker.ts`) — disabled by default, native Win32 APIs (`GetForegroundWindow`, `GetWindowThreadProcessId`, `GetLastInputInfo`, `LogonUI`), auto-pause on idle/lock, atomic `.bak` crash recovery, zero keystrokes/clipboard/passwords/screenshots
- [x] Privacy controls (`ProductivitySettingsPanel.tsx` + `/api/productivity/settings`): enable/disable, immediate pause, excluded apps, allowed project dirs, idle/poll thresholds, retention days, local-only mode, aggregates-only sync, per-category toggles, configurable Focus Mode shortcut (`Ctrl+Alt+F`), JSON export, delete history
- [x] Automatic conservative project detection rules with confidence levels (`high`/`medium`/`low`/`none`) and inline manual correction
- [x] Interval overlap deduplication (`manual` > `focus_session` > `study_session` > `local_agent`), strict separation of passive app activity, calendar-scheduled time, idle time, and completed task outcomes
- [x] Productivity Command Center tab inside `/progress`, project-wise productivity card inside `/projects/[id]`, daily/weekly/monthly JSON+CSV reports, advisory schedule recommendations, and grounded AI Productivity Analyst (with deterministic offline fallback)
- [x] Natural `"ARC, let's work on <project>."` intent in `/api/ai/command` + optional `productivitySummary` in Daily Briefings
- [ ] Live end-to-end Windows desktop Win32 probe soak test (unit tests exercised via injected samples; native PowerShell probe built & ready)
- [ ] Desktop/mobile visual screenshot pass of `/progress` Activity & Privacy tab and `/projects/[id]` Analytics tab

## Phase 6 — ARC Chief of Staff
- [x] Unified Context Engine (`src/lib/chief-of-staff/context-engine.ts`) across all 15 modules with token budgeting, freshness tags, trust levels, and prompt-injection sanitization
- [x] Proactive Event Intelligence (`src/lib/chief-of-staff/event-intelligence.ts`) for 17 event categories with persistent deduplication, urgency, cooldowns, expiration, and disabled-type suppression
- [x] Intelligence Inbox & Chief of Staff Workspace (`/chief-of-staff`) with Accept, Create Linked Task, Snooze, Resolve, Dismiss, Disable Similar actions
- [x] Capacity-bounded Daily Plan preview preserving fixed Google Calendar commitments (explicit approval required before rescheduling)
- [x] Founder Intelligence Reports (weekly/monthly JSON, CSV, Markdown) with explicit data sources & missing information
- [x] Guarded Workflow Automation Engine (`src/lib/chief-of-staff/workflow-engine.ts`) with dry-run preview, idempotency, recursion-loop guard, overlap check, cooldowns, Emergency Stop enforcement, and L5/sensitive-action blocking
- [x] Dynamic Contextual Work Routines (`Start <Project> work`, `Start study session`, `Prepare Startup Diaries`)
- [x] Cross-entity ARC Memory links, AI Usage Dashboard (`getUsageDashboardSummary`), and shortcuts (`Ctrl+Alt+J` Chief of Staff, `Ctrl+Alt+B` Daily Briefing)
- [x] Additive migration `0017_chief_of_staff.sql` (`intelligence_insights`, `workflow_runs`, `chief_of_staff_settings`) audited by RLS suite
- [ ] Live production rollout of migrations `0013`–`0017` and authorized external connector verification
- [ ] Desktop/mobile browser screenshot pass across `/chief-of-staff`, `/ideas`, `/progress`, and `/projects/[id]`

---

## Mandatory Technical Improvements (15 Items)

1. **[x] Fix Windows-style path validation failures on Linux in security tests**
   - Updated `isPathWithinAllowedDirectories()` in `src/guard/policy-engine.ts` and path check in `local-agent/src/policy-enforcer.ts` to explicitly detect and reject mismatched Windows drive-letter/UNC paths on POSIX systems. Added cross-platform unit tests.
2. **[~] Improve local JSON storage corruption handling & recovery + propose SQLite migration**
   - Updated `src/lib/db/local-repository.ts` to distinguish `ENOENT` from corruption, maintain rolling `.bak` snapshots, quarantine corrupt files as `.corrupt-<timestamp>.bak`, auto-recover from valid `.bak`, and throw `LocalStoreCorruptionError` rather than wiping data silently.
   - **Safe SQLite Migration Proposal** (for Sprint 2, non-destructive):
     1. Introduce `better-sqlite3` (or Node built-in `node:sqlite` once stabilized across deployment target) behind the existing `ArcRepository` interface as `SqliteRepository`.
     2. Enable WAL mode, foreign keys, and schema tables mirroring `supabase/migrations/0001`–`0012`.
     3. Provide a one-time idempotent CLI migrator (`scripts/migrate-json-to-sqlite.mjs`) that backs up `.arc-data/arc-store.json` with a timestamp, imports inside a single transaction, verifies row counts per table, and leaves the original JSON read-only until explicitly archived.
     4. Gate activation via `ARC_LOCAL_STORAGE=sqlite` so rollback is a single env flip.
3. **[x] Implement pagination for growing records**
   - Added backward-compatible `?limit=&offset=` pagination + metadata (`total`, `hasMore`, `limit`, `offset`) to `GET /api/projects`, `GET /api/tasks`, `GET /api/notes`, `GET /api/contacts`, and `GET /api/notifications`.
4. **[x] Prevent failed integrations from appearing as valid zero-value metrics**
   - Fixed `LeadSenseAdapter`, `GET /api/leadsense`, and `business` skill so failed/unconfigured fetches return `null` data with explicit status (`unconfigured` / `unavailable` / `degraded`) and error messages instead of silently coercing to `[]` / `0`.
5. **[x] Fix Research Skill verification**
   - Updated `research` skill in `src/skills/core-skills.ts` to return `verified: false` for pure LLM synthesis with explicit evidence labeling (`not independently verified against external sources`).
6. **[x] Connect Content Studio recording & publishing dates with Daily Briefings & Calendar**
   - Wired `content_items` into `src/lib/briefings/generator.ts` as an optional `contentStudioSummary` section (appears only when relevant upcoming/overdue production work exists; older saved briefings remain untouched).
   - Surfaced unpublished Content Studio recording & publish milestones natively inside the global `/calendar` timeline grid (`CalendarWorkspace.tsx`) using the same underlying `content_items` IDs (`content-rec-<id>`, `content-pub-<id>`) with reschedule support via `PATCH /api/content/[id]`.
7. **[ ] Refactor excessively large page components**
   - `src/app/(app)/page.tsx` (~1,729 lines) started extracting reusable `src/components/founder/` widgets in Sprint 1; full decomposition scheduled for Sprint 2.
8. **[~] Optimize database queries and avoid repeated filtering**
   - Indexed tasks/milestones/transactions/study sessions by `project_id` with `Map` lookups inside `project-intelligence.ts` (`O(N)` single pass instead of repeated `O(P * N)` filters in `/api/projects`).
9. **[x] Improve image optimization and resolve existing ESLint warnings**
   - Replaced all 9 `<img>` tags in `src/components/content/` (`ContentStudioOverview.tsx`, `ContentSubViews.tsx`, `IdeaVaultAndPipeline.tsx`) with `next/image` `<Image ... unoptimized />` with explicit dimensions. ESLint warnings reduced from 9 → 0.
10. **[x] Preserve existing Supabase RLS policies and enforce strict user isolation**
    - Zero changes to RLS policies; all new API enrichment runs strictly after `requireApiAuth()` scoped by `auth.user.id`.
11. **[ ] Design future per-user and per-device desktop agent pairing**
    - Scheduled alongside Phase 5 (`agent_devices` table already exists in migration `0008`).
12. **[x] Update installation documentation to include all existing migrations (`0001`–`0013`)**
    - Updated `README.md` with the complete ordered list of Supabase migrations (`0001_initial_schema.sql` through `0013_project_workspace_config.sql`).
13. **[ ] Introduce durable background job processing where required**
    - Scheduled for Phase 6 / Sprint 3.
14. **[~] Implement structured errors, retries and recovery mechanisms**
    - Added `LocalStoreCorruptionError` and per-endpoint structured error reporting in `LeadSenseAdapter.getPipelineSnapshot()`.
15. **[x] Ensure destructive operations remain approval-gated**
    - All outbound LeadSense drafts keep `requiresHumanApproval: true`; no autonomous sends or destructive deletes introduced; existing ARC Guard L0–L5 gates untouched.
