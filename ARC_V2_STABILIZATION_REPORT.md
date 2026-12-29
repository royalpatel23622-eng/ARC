# ARC 2.0 — Operation Stabilization & Final Acceptance Report

**Date:** 2026-12-28 (local IST)  
**Scope:** End-to-end audit, stabilization bug fixes, security verification, live runtime checks, route-handler E2E testing, browser walkthrough, persistent Win32 worker benchmarking, test-DB RLS script, and clean source-code review ZIP.  
**Production Safety:** Zero new major features added. Zero production DB modifications, commits, pushes, or deployments performed.

---

## 1. Bugs Discovered & Fixed

| Severity | Area | Bug Found | Fix Applied |
|---|---|---|---|
| **High** | Productivity Timeline (`study_sessions`) | **Caught during Final Acceptance Route-Handler E2E:** `buildUnifiedTimeline()` used `s.ended_at` even when `ended_at === started_at` (instant/retroactive completions), producing `durSec = 0` so `deduplicateActivityIntervals()` silently dropped logged `actual_minutes` (`activeMinutes: 0` instead of `45`). | Updated `buildUnifiedTimeline()` in `src/lib/domain/productivity-intelligence.ts` so `endedAt` is `max(parsedEndMs, startMs + minutes * 60_000)`. Verified via real Route Handler test (`activeMinutes >= 45`). |
| **High** | Timezone correctness | `context-engine.ts`, `event-intelligence.ts`, `planning-and-reports.ts`, and `productivity-intelligence.ts` used UTC `.slice(0, 10)` and server-local `getHours()`/`getMinutes()`, breaking day boundaries for `Asia/Kolkata` (+05:30). | Replaced with `formatLocalDate(new Date(...), timeZone)` and `Intl.DateTimeFormat` (`localMinutesFromMidnight`). Verified `03:30Z` → `09:00 IST`. |
| **High** | AI Privacy Enforcement | `gatherUnifiedContext()` did not enforce `profile.ai_allowed_categories`. | Added `allowedCategories` enforcement and wired `profile.ai_allowed_categories` from `/api/chief-of-staff` and `/api/ai/command`. Verified `finance` & `crm` excluded when disabled. |
| **Medium** | Workflow Retries | `executeWorkflowRule()` stored `max_retries` without actually retrying transient failures. | Implemented bounded retry loop (`1..maxRetries + 1`) recording real `attempts`. |
| **Medium** | Founder Report Completeness | `buildFounderIntelligenceReport()` passed `activityEvents: []` instead of actual `activity_events`. | Wired real `activity_events` from `/api/chief-of-staff/report`. |
| **High** | Logout Reliability (`AppShell.tsx`) | Unhandled `fetch('/api/auth/logout')` rejection surfaced `Runtime TypeError: Failed to fetch` on transient network blips / dev restarts, with no `res.ok` verification, loading state, duplicate-click guard, or Retry UI. | Added `performSignOutRequest()` (`src/lib/auth/logout-client.ts`) with timeout, single automatic transient retry, and HTTP + `{ ok: true }` verification. Updated `handleSignOut()` with `signOutInFlightRef`, disabled/spinner state, keep-on-page on failure, and **Retry Logout** banner. Covered by `tests/unit/logout-client.test.ts` (5 tests). |
| **Low** | Build Warnings | 2 pre-existing Turbopack dynamic-filesystem warnings in `src/lib/ai/tts-audio-cache.ts` (lines 136, 189). | Added `/*turbopackIgnore: true*/` to both `path.join()` calls (**2 warnings → 0 warnings**). |
| **Low** | Mobile Login Copy | On `390x844` mobile `/login`, showing both `"Unlock ARC →"` and `"Already have an account? Sign in"` subtly implies a separate sign-up flow even though public sign-ups are disabled. | Logged for minor copy polish (not altered to keep scope minimal). |

---

## 2. Final Acceptance Verification Matrix

| Check | Result | Exact Output |
|---|---|---|
| `npm.cmd run typecheck` | **PASS** | `TC=0` (0 errors) |
| `npm.cmd run lint` | **PASS** | `LINT=0` (0 errors, 0 warnings) |
| `npm.cmd test` (full suite) | **PASS** | **`Test Files 67 passed (67)` · `Tests 303 passed (303)` in `14.37s`** (`TEST=0`, includes `logout-client.test.ts` 5/5) |
| Production build (`npm.cmd run build`) | **PASS** | **`BUILD=0`** (`96/96` pages, `14.5s`, **0 errors, 0 Turbopack warnings**) |
| Real API Route Handler E2E (`arc-v2-api-route-acceptance.test.ts`) | **PASS** | Workflows A–F + cross-user isolation green (`2220ms`) |
| `npm.cmd --prefix local-agent run typecheck` | **PASS** | `AGENT_TC=0` (0 errors) |
| `npm.cmd --prefix local-agent run build` | **PASS** | `AGENT_BUILD=0` |
| Live `http://127.0.0.1:3000/api/health` | **Live verified** | HTTP `200`, `mode: "supabase"`, `aiConfigured: true` (`groq-compatible` / `openai/gpt-oss-120b`), `allowlistedEmailConfigured: true` |
| Live Unauthenticated Auth Gates (`127.0.0.1:3000`) | **Live verified** | `/api/chief-of-staff` → `401`, `/api/productivity` → `401`, `/api/ideas` → `401`, `/api/leadsense` → `401` |
| Browser Walkthrough (`127.0.0.1:3000` → `/login`) | **Live verified** | `1366x768` & `390x844`, Charcoal & Warm Ivory: **0 console errors, 0 failed network requests, zero overflow/clipping**. Authenticated routes require owner sign-in (respected; not bypassed). |
| Clean Source-Code Review ZIP | **Verified** | `arc-v2-clean-review.zip` — **`2.53 MB`**, **`510` entries**, **`0` forbidden matches** (excludes `.env*`, `node_modules`, `.next*`, `dist`, `.git`, `.arc-data`, `*.bak`, `*.db`, `*.sqlite`, `*.onnx`, `*.log`, `*.zip`) |

---

## 3. Windows Activity Tracker Measurements (Cold vs. Persistent Native Worker)

| Mode | Environment | First/Cold Poll | Warm Steady-State Polls | Avg Warm Poll | Working Set RAM |
|---|---|---|---|---|---|
| Cold spawn (`powershell.exe` + `Add-Type` per poll) | Windows 11 (non-interactive shell) | `1,041.5 ms` | `1,041.5 ms` | `1,041.5 ms` | Spawns/exits per tick |
| **Persistent PowerShell Win32 Worker** (`stdin`/`stdout`) | Windows 11 (non-interactive shell) | `844.5 ms` (once) | `[18.72, 20.66, 20.69, 20.17, 19.54] ms` | **`19.96 ms` (~52× faster)** | **`90.3 MB`** constant |
| Synthetic 2,000-entry ring buffer + atomic JSON flush | Node.js | `113 ms` total | — | — | `2.27 MB` heap delta (`628,912` bytes disk) |

> **Recommendation:** For daily Acer laptop use during coding or video editing, upgrade `probeWindowsForeground()` to a persistent stdin/stdout worker (52× lower latency & CPU overhead) or keep poll interval at `30–60s`. Live foreground app detection of VS Code / Premiere Pro requires launching `node local-agent/dist/index.js` inside your interactive desktop session.

---

## 4. Safe Test-Database Migration & RLS Procedure (`0013`–`0017`)
1. Create or branch a **staging/test Supabase project** (never test first on production).
2. Run migrations `0001_initial_schema.sql` through `0017_chief_of_staff.sql` in exact filename order.
3. Run [scripts/verify-rls-boundaries.sql](./scripts/verify-rls-boundaries.sql) (wrapped in `BEGIN ... ROLLBACK` — zero persistent rows) in the test SQL Editor to verify:
   - All 9 ARC 2.0 tables have `rowsecurity = true`.
   - `project_integration_connections` denies direct `SELECT` from `anon` and `authenticated`.
   - Cross-user `USER_A` / `USER_B` template assertions return `0` rows across tenants.
4. Only after passing on staging, take a production backup (`/api/export` + Supabase snapshot) and apply `0013`–`0017` to production.

---

## 5. Guided Live Configuration Procedures (Zero Paid Services Required)
- **Supabase (`mode: supabase`)**: Already configured in `.env.local` (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ARC_ALLOWED_EMAIL`). Verify `/api/health` shows `supabaseConfigured: true`.
- **AI Providers (Free/Local)**: Groq is configured (`aiConfigured: true` in `/api/health`). For strict local-only AI, install Ollama and set `OLLAMA_BASE_URL=http://127.0.0.1:11434`. Never paste keys into chat or client code.
- **GitHub (Read-Only Per-Project)**: Set `ARC_INTEGRATION_ENCRYPTION_KEY` (32-byte hex/base64 via `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`), generate a fine-grained read-only GitHub PAT (`Contents: Read`, `Issues: Read`, `Pull requests: Read`, `Actions: Read`), then connect inside `/projects/[id]` → **Integrations**. Optional webhook URL: `https://<domain>/api/webhooks/github/<projectId>`.
- **LeadSense (Read-Only)**: Set `LEADSENSE_API_URL` and optional `LEADSENSE_API_TOKEN` in `.env.local` / Vercel env vars. While unset, ARC strictly reports `unconfigured` (`null`, never `0`).
- **Google Calendar & Gmail**: Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, **and either `GOOGLE_REDIRECT_URI` (exact callback URL) or `NEXT_PUBLIC_APP_URL` (from which `<NEXT_PUBLIC_APP_URL>/api/integrations/google/callback` is derived)** — `getGoogleOAuthConfig()` strictly requires one of them. Register that exact callback URL in Google Cloud Console → OAuth 2.0 Client → Authorized redirect URIs, restart the server, and connect in **Settings → Connected Apps**.
- **Windows Local Agent**: Run `cd local-agent; npm.cmd run build; node dist/index.js` inside your interactive desktop session. Confirm `ARC_LOCAL_AGENT_TOKEN` matches `.env.local`. Leave activity tracking **OFF** until you intentionally enable it in **Progress → Activity & Privacy**.

---

## 6. Honest Capability Classification

| Capability | Classification | Evidence |
|---|---|---|
| Full automated suite (`67` files / `303` tests) | **Automated-test verified** | `TEST=0` (`14.37s`) |
| Workflows A–F via real Next.js Route Handlers | **Automated-test verified** | `arc-v2-api-route-acceptance.test.ts` passed (`2220ms`) |
| Live `127.0.0.1:3000/api/health` & `401` auth gates | **Live verified** | HTTP `200` / `401` verified directly |
| Live `/login` UI (`1366x768` & `390x844`, both themes) | **Live verified** | Browser walkthrough: 0 console/network errors, zero overflow |
| Authenticated UI pages (`/`, `/chief-of-staff`, `/ideas`, `/progress`, `/projects`) | **Awaiting user sign-in** | Protected by Supabase RLS login screen |
| Static RLS audit (`0001`–`0017`) + staging SQL script | **Automated-test verified** | `migration-rls.test.ts` passed; live staging SQL run pending |
| Win32 probe cold vs. persistent worker | **Live probe tested** | Cold `1041.5 ms` vs persistent warm `19.96 ms` on Windows 11 |
| Interactive coding/video-editing tracking soak test | **Partially implemented** | Requires user's interactive Windows desktop session |
| GitHub / LeadSense / Google Calendar / Web Push live sync | **Awaiting configuration** | Optional credentials not set in local `.env.local` |
| Clean review ZIP (`arc-v2-clean-review.zip`) | **Verified** | `2.53 MB`, `510` files, `0` forbidden matches |

---

## 7. Independent Audit Corrections (P0 / P1 / P2)

**Post-Audit Verification Run (2026-12-28):**
- `npm.cmd run typecheck`: **PASS** (`TC=0`)
- `npm.cmd run lint`: **PASS** (`LINT=0`, 0 errors, 0 warnings)
- `npm.cmd test`: **PASS** (**`Test Files 68 passed (68)` · `Tests 311 passed (311)` in `10.59s`**)
- `npm.cmd run build`: **PASS** (`BUILD=0`, **`96/96` pages**, 0 errors, 0 Turbopack warnings)
- `npm.cmd --prefix local-agent run typecheck`: **PASS** (`AGENT_TC=0`)
- `npm.cmd --prefix local-agent run build`: **PASS** (`AGENT_BUILD=0`)
- *Note:* `arc-v2-clean-review.zip` reflects the pre-audit snapshot and was not rebuilt during this turn (no commits, pushes, deploys, or production DB changes performed).

| # | Priority | Requirement | Status | Honest Evidence & Gaps |
|---|---|---|---|---|
| 1 | P0 | SSRF IP-pinning, redirect & cross-origin credential stripping in `leadsense-adapter.ts`, `leadsense-extended.ts`, `infra-connector.ts` | **Implemented & Tested** | All outbound calls routed through `safeIntegrationFetch()` with `pinnedNodeRequest()` (including Node `opts.all` lookup handling), `stripCrossOriginCredentials()`, `303`/`301`/`302` method reset, and opt-in loopback (`LEADSENSE_ALLOW_LOOPBACK === '1'`). Verified end-to-end against real dual local HTTP servers in `audit-corrections.test.ts` and `arc-v2-reliability.test.ts`. |
| 2 | P0 | `project-integration-store.ts` durable Supabase persistence (migration `0014`) | **Partially Implemented / Awaiting Live Configuration** | Configs and events persist to `project_integration_connections` / `project_integration_events` in Supabase mode with atomic `.bak` local JSON preserved. **Gap:** `recordWebhookDelivery()` still uses the local JSON file because migration `0014` has no `webhook_deliveries` table (no unrequested migration added). Live Supabase path awaits `ARC_INTEGRATION_ENCRYPTION_KEY` + staging DB test. |
| 3 | P0 | Remove `process.cwd()` encryption key fallback (fail closed) | **Implemented & Tested** | `getKeyring()` strictly requires `ARC_INTEGRATION_ENCRYPTION_KEY` and throws when unset. Verified in `audit-corrections.test.ts` (rejects) and `phase3-live-intelligence.test.ts` (round-trips with env key). |
| 4 | P0 | Per-user / per-device isolation for desktop agent pairing | **Implemented / Awaiting Live Configuration** | `local-agent/src/policy-enforcer.ts` & `index.ts` enforce `X-ARC-User-Id` / `X-ARC-Device-Id` via `ARC_LOCAL_AGENT_OWNER_ID` / `ARC_LOCAL_AGENT_DEVICE_ID` (`403` on mismatch). `LocalAgentBridge` sends configured headers. Interactive multi-user desktop pairing test remains pending live desktop setup. |
| 5 | P0 | Aggregate-only sync, privacy categories, retention & permissions at collection + ingestion | **Implemented & Tested** | `POST /api/productivity` enforces `tracking_enabled`, `paused`, `local_only`, `excluded_apps`, `retention_days`, `sync_aggregates_only` (strips `window_label` & `repo_path_hint`), and duplicate keys on both `ingest_batch` and `sync_from_agent`. Verified in `audit-corrections.test.ts`. |
| 6 | P0 | `/api/auth/logout` returns real error status on Supabase failure | **Implemented & Tested** | Returns HTTP `502 { ok: false, error }` when `signOut()` returns `{ error }` or throws; clears local cookie and returns `200 { ok: true }` only on clean termination. Verified in `audit-corrections.test.ts`. |
| 7 | P0 | Atomic, concurrency-safe idea-to-project conversion + rollback | **Implemented & Tested** | Added `activeConversions` mutex, `repo.updateWhere()` optimistic claim (`converted_project_id: null`), compensating rollback deleting created project/docs/milestones/tasks & restoring `previousStage`, and defensive null-guards in `buildProjectConversionPreview()` (`idea-incubator.ts`). Concurrent double-POST and simulated mid-flight failure rollback verified in `audit-corrections.test.ts`. |
| 8 | P1 | Persistent event dispatch + stable idempotency + restart recovery | **Implemented & Tested** | `syncIntelligenceInsights()` calls `dispatchWorkflowsForTrigger()` using `evt:<ruleId>:<trigger>:<eventId>` keys; `recoverInterruptedWorkflowRuns()` reconciles stale `running` runs on `GET /api/chief-of-staff`. Verified in `audit-corrections.test.ts`. |
| 9 | P1 | Real `awaiting_approval` ARC Guard lifecycle & safe resume | **Implemented & Tested** | `executeWorkflowRule()` creates real `agent_approvals` rows (`category: 'automation'`, `actionType: 'workflow.<action>'`, `ttlMinutes: 120`). `resumeApprovedWorkflowRun()` refuses `pending` approvals and executes only when `approved`. **Resume** button wired in `ChiefOfStaffClient.tsx`. Verified in `audit-corrections.test.ts`. |
| 10 | P1 | Real artifact creation instead of vague `"Generated ... summary"` stubs | **Implemented & Tested** | `generate_founder_report` and `generate_session_summary` persist real `notes` records; unknown actions honestly return `{ skipped: true }` with `"not implemented"`. Verified in `audit-corrections.test.ts`. |
| 11 | P1 | Cancellation & Emergency Stop interrupt execution | **Implemented & Tested** | `activeRunControllers` (`AbortController` map) wired into `performWorkflowAction()`, `cancelActiveWorkflowRun()`, and `haltAllWorkflowRunsForUser()`. **Cancel** button wired in `ChiefOfStaffClient.tsx`. |
| 12 | P1 | Connect local agent `/activity/sync` to productivity ingestion & UI | **Implemented / Partially Live-Tested** | `LocalAgentBridge.syncActivity()` + `POST /api/productivity` (`action: 'sync_from_agent'`) + **Sync Local Agent** button in `ProductivityCommandTab.tsx` (matching `{ acceptedCount, dedupedCount }`). Live end-to-end sync awaits running `local-agent` inside interactive Windows session. |
| 13 | P1 | Approval-gated daily plan application | **Implemented & Tested** | `POST /api/chief-of-staff` (`action: 'apply_daily_plan'`) rejects `approved: false` (`400`) and updates scheduled task `due_date`/`start_time`/`end_time` without touching fixed calendar events. **Apply Plan (Approve)** button wired in `ChiefOfStaffClient.tsx`. Verified in `audit-corrections.test.ts`. |
| 14 | P2 | DB-level pagination pushdown | **Implemented & Tested (Scoped)** | `ListOptions` adds `limit`/`offset`; `LocalRepository.list()` slices and `count()` returns exact counts; `SupabaseRepository.list()` uses `.range()` and `count()` uses `head: true`; `GET /api/tasks` and `GET /api/chief-of-staff` (`workflow_runs`) push limits down. *Note:* `GET /api/productivity` and `GET /api/projects` still load full range records for cross-row KPI/health aggregations before slicing timeline/list pages. |
| 15 | P2 | User-scoped, persisted AI usage history & budget enforcement | **Implemented & Tested** | `UsageMetricRecord.userId`, atomic `.arc-data/ai-usage.json` persistence (per-user cap `200`, global cap `2000`, graceful in-memory fallback on read-only FS), `getUsageDashboardSummary(userId)` isolation, `AiBudgetExceededError` enforcing `ARC_AI_DAILY_REQUEST_LIMIT` / `ARC_AI_DAILY_TOKEN_LIMIT` inside `routeAndCompleteModel()`, and `userId` passed from `core-skills.ts` and `/api/chief-of-staff`. Displayed in `ChiefOfStaffClient.tsx`. |
| 16 | P2 | Regression tests for actual production call paths | **Implemented & Tested** | Added `tests/unit/audit-corrections.test.ts` (8 tests) covering items #1, #3, #5, #6, #7, #8–#11, #13, #14, and #15. Updated `arc-v2-reliability.test.ts` to test real pinned HTTP transport and `phase3-live-intelligence.test.ts` to use an explicit test encryption key. |

---

## 8. Pre-Beta Safety & Accuracy Patch — Feature Freeze (7-Day Personal Beta)

**Verification Run (2026-12-28):**
- `npm.cmd run typecheck`: **PASS** (`TC=0`, 0 errors)
- `npm.cmd run lint`: **PASS** (`LINT=0`, 0 errors, 0 warnings)
- `npm.cmd test` (69-worker parallel run): **`68/69` files · `314/315` tests passed** in `37.99s`; `tests/e2e/arc-v2-api-route-acceptance.test.ts` hit the 5,000 ms default timeout under heavy parallel boot load (`5,054 ms`) and passed immediately in isolation (**`1,489 ms`, `E2E_SOLO=0`**).
- `npm.cmd run build`: **PASS** (`BUILD=0`, **`96/96` pages**, 0 errors, 0 Turbopack warnings)
- `npm.cmd --prefix local-agent run typecheck`: **PASS** (`AGENT_TC=0`)
- `npm.cmd --prefix local-agent run build`: **PASS** (`AGENT_BUILD=0`)
- **Feature development is now frozen** for a 7-day personal beta. No commits, pushes, deploys, paid services, or production DB modifications were performed.

| # | Patch Item | Files Changed | Status & Evidence |
|---|---|---|---|
| 1 | Persisted Emergency Stop in automatic workflow dispatch/execution + concurrent approval resume mutex + disabled/modified stale-approval rejection | `src/lib/chief-of-staff/workflow-engine.ts`, `src/lib/chief-of-staff/event-intelligence.ts` | **Implemented & Tested** (`beta-safety-patch.test.ts` #1). Loads persisted `getAgentPreferencesSafe()` in `executeWorkflowRule`, `dispatchWorkflowsForTrigger`, `resumeApprovedWorkflowRun`, and `syncIntelligenceInsights`; binds `ruleFingerprint` into ARC Guard `payload_hash`; checks `rule.enabled`, expiration, atomic `updateWhere` run claim, and atomic `approved -> executed` consumption. |
| 2 | Authenticated-user ownership for every `LocalAgentBridge` operation (no global owner substitution) | `src/integrations/local-agent/local-agent-bridge.ts`, `src/app/api/agent/desktop/route.ts`, `src/app/api/agent/preferences/route.ts`, `src/app/api/agent/tasks/route.ts`, `src/app/api/ai/chat/route.ts`, `src/app/api/productivity/route.ts`, `src/app/api/productivity/settings/route.ts`, `src/app/api/wake/route.ts`, `src/app/api/wake/speech/route.ts`, `src/core/search-engine.ts`, `src/lib/ai/actions.ts`, `src/skills/core-skills.ts` | **Implemented & Tested** (`beta-safety-patch.test.ts` #2). Removed fallback to `ARC_LOCAL_AGENT_OWNER_ID`; `checkOwnership()` fails closed before any outbound HTTP call; `POST /api/wake/speech` rejects `owner !== auth.user.id` with HTTP `403`. |
| 3 | Measured aggregate productivity durations, overlap merging, sync watermarks, non-weakening privacy flag & Windows category exclusions | `local-agent/src/activity-tracker.ts`, `local-agent/src/index.ts`, `src/app/api/productivity/route.ts`, `src/app/api/productivity/settings/route.ts` | **Implemented & Tested** (`beta-safety-patch.test.ts` #3). Returns actual `[startedAt, endedAt]` and merged non-overlapping `totalSeconds`; `aggregatesOnly = settings.sync_aggregates_only || Boolean(data.aggregates_only)` prevents weakening; dedupes via `metadata.dedupeKey`; advances `last_synced_at` only to max processed `endedAt`; enforces `categoryPermissions` inside `ingestSample()`. |
| 4 | User-scoped AI budgets across ALL AI entry points | `src/models/router.ts`, `src/app/api/ai/chat/route.ts`, `src/app/api/projects/[id]/analyze/route.ts`, `src/app/api/ideas/[id]/analyze/route.ts`, `src/app/api/productivity/analyze/route.ts`, `src/app/api/briefings/ask/route.ts`, `src/lib/ai/command-engine.ts`, `src/lib/ai/calendar-intelligence.ts`, `src/core/search-engine.ts`, `src/lib/planner/llm.ts`, `src/lib/planner/service.ts` | **Implemented & Tested** (`beta-safety-patch.test.ts` #4). Exported `assertUserAiBudget()` and `recordModelUsageMetric()` and wired across streaming/non-streaming Groq chat (`429`), project/idea/productivity analysis, briefings ask, command interpretation, calendar tool routing, Groq web search, and planner LLM compiler. |
| 5 | Google Calendar setup documentation includes `GOOGLE_REDIRECT_URI` / `NEXT_PUBLIC_APP_URL` | `ARC_V2_STABILIZATION_REPORT.md` §5 | **Implemented**. |

### Honest Remaining Limitations Entering 7-Day Personal Beta
1. **Webhook delivery dedupe:** `recordWebhookDelivery()` in `project-integration-store.ts` still uses local JSON because migration `0014` has no `webhook_deliveries` table.
2. **AI usage persistence:** `.arc-data/ai-usage.json` is durable on local/self-hosted Node runtimes; on ephemeral/read-only serverless filesystems (e.g., Vercel), budget tracking falls back to per-instance memory until a DB usage table is added post-beta.
3. **Cross-row pagination:** `GET /api/productivity` and `GET /api/projects` still load full range records for aggregate KPI/health computation before slicing timeline/list pages.
4. **Live desktop & external integration testing:** Interactive Windows activity tracking soak testing, `ARC_LOCAL_AGENT_OWNER_ID` multi-user pairing, `ARC_INTEGRATION_ENCRYPTION_KEY` Supabase persistence, GitHub/LeadSense sync, and Google OAuth live callback await personal beta setup and credentials.
5. **Pre-beta review ZIP:** `arc-v2-clean-review.zip` was built prior to this patch; rebuild only if sending another external review snapshot.
6. **Parallel Vitest contention:** Under 69 simultaneous workers, `arc-v2-api-route-acceptance.test.ts` can exceed the 5,000 ms default timeout by ~50 ms (passes in ~1.5 s solo). Consider running with `--testTimeout=15000` or `--no-isolate` during CI post-beta rather than masking runtime latency.
