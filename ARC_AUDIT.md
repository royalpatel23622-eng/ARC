# ARC Repository Technical Audit (Workstream 1)

**Audit Date:** 2026-12-16  
**Repository:** `ARC` (`c:\Users\sd207\OneDrive\Desktop\ARC`)  
**Runtime Environment Verified:** Windows 11, Node.js `v26.13.0`, npm `11.20.0`, Python `3.15.2`, Git `2.56.0` (`rustc`/`cargo` not installed).

---

## 1. Fresh Baseline Test Results

Executed prior to modifying any code:
- `npm.cmd run typecheck` (`tsc --noEmit`): **PASSED** (0 errors)
- `npm.cmd run lint` (`eslint`): **PASSED** (0 errors)
- `npm.cmd test` (`vitest run`): **PASSED** — **20 test files, 110 tests passed** (duration `8.52s`)

No Playwright test directory (`tests/`) exists in the current repository root (`playwright-core` `1.65.2` is present in `devDependencies`).

---

## 2. Existing Stack & Folder Structure

- **Framework:** Next.js `16.5.1` (App Router, `cacheComponents: true`, `partialPrefetching: true`, Turbopack), React `19.3.1`, TypeScript `^5`, Tailwind CSS `4.3.3`
- **Validation & Utilities:** `zod` `^4.6.7`, `lucide-react` `^1.89.0`, `recharts` `^3.11.3`, `clsx`, `tailwind-merge`
- **External SDKs:** `@supabase/ssr` `^0.12.7`, `@supabase/supabase-js` `^2.120.0`, `google-auth-library` `^11.4.0`, `web-push` `^4.0.0`
- **Application Routes (`src/app/(app)/`):**
  - `/` (Mission Control / Home), `/arc` (ARC Intelligence Voice/Chat Console), `/briefings`, `/calendar`, `/study`, `/business`, `/progress`, `/finance`, `/plan`, `/network`, `/content`, `/vault`, `/personal`, `/quotes`, `/search`, `/settings`, `/login`
- **Existing API Routes (`src/app/api/`):**
  - Auth: `/api/auth/login`, `/api/auth/logout`, `/api/auth/session`
  - AI: `/api/ai/chat`, `/api/ai/command`, `/api/ai/actions`
  - Core Data: `/api/tasks`, `/api/tasks/[id]`, `/api/goals`, `/api/goals/[id]`, `/api/projects`, `/api/projects/[id]`, `/api/milestones`, `/api/notes`, `/api/notes/[id]`, `/api/contacts`, `/api/contacts/[id]`, `/api/interactions`, `/api/content`, `/api/content/[id]`, `/api/study`, `/api/personal`, `/api/finance`, `/api/quotes`, `/api/notifications`, `/api/dashboard`, `/api/profile`, `/api/search`, `/api/quick-capture`, `/api/export`, `/api/import`, `/api/health`
  - Google Integrations: `/api/integrations/google/{connect,callback,status,disconnect}`, `/api/integrations/google/calendar/{sync,events,events/[id]}`
  - Push & Briefings: `/api/push/{subscriptions,subscriptions/[id],preferences,test,deliveries}`, `/api/briefings`, `/api/briefings/ask`, `/api/cron/briefings`

---

## 3. Authentication & Security Model Audit

1. **Private Single-User Guard:**
   - `src/proxy.ts` enforces session checks across all non-public routes (explicitly disabling `/signup` and `/register`, and excluding `/api/cron/*` so cron uses bearer token verification).
   - `src/lib/auth/session.ts` provides `requireApiAuth()` for every API handler, enforcing either Supabase Auth (`supabase.auth.getUser()` + optional `ARC_ALLOWED_EMAIL`) or Local Private Mode (`arc_local_session` HMAC-SHA256 cookie against `.arc-data/auth.json` or `ARC_LOCAL_PASSWORD`).
2. **Persistence Isolation:**
   - `src/lib/db/repository.ts` (`ArcRepository`) abstracts `SupabaseRepository` (per-request user JWT client constrained by PostgreSQL RLS) and `LocalRepository` (`.arc-data/arc-store.json` with serialized write lock and OneDrive/Windows atomic-rename fallback).
   - Server-only secrets (`integration_secrets`, `integration_oauth_nonces`, `push_subscriptions`, `push_rate_limits`) are strictly isolated in `src/lib/integrations/token-vault.ts`, `src/lib/push/push-vault.ts`, and `src/lib/push/push-rate-limit.ts` using AES-256-GCM encryption (`token-crypto.ts`) and service-role clients with zero `anon`/`authenticated`/`public` grants.
3. **Database Migrations (`supabase/migrations/0001`–`0007`):**
   - `0001_initial_schema.sql` & `0002_quotes_categories.sql`: 33 domain/AI/study/finance/CRM tables with RLS policies (`auth.uid() = user_id` / `auth.uid() = id`).
   - `0003_authenticated_grants.sql`: Explicit DML grants to `authenticated`, zero `anon` access.
   - `0004_google_integrations.sql`: `integration_connections`, encrypted `integration_secrets`, atomic `integration_oauth_nonces` with composite ownership FKs.
   - `0005_google_calendar_sync.sql`: `google_calendars`, `google_calendar_events`, `google_calendar_audit_logs`.
   - `0006_push_and_briefings.sql`: `push_subscriptions`, `notification_preferences`, `briefing_reports`, `notification_deliveries`.
   - `0007_push_rate_limits.sql`: Atomic DB RPC rate-limiting (`consume_push_rate_limit`).

---

## 4. Existing AI & Intelligence Capabilities

- **Provider (`src/lib/ai/provider.ts`):** Single `OpenAICompatibleProvider` targeting Groq (`openai/gpt-oss-120b` default) via `GROQ_API_KEY`.
- **Command & Chat Engine (`command-engine.ts`, `actions.ts`, `schemas.ts`, `context.ts`):**
  - Deterministic temporal/date parsing (`date-parser.ts`) and fuzzy duplicate detection.
  - Strict Zod action validation (`structuredPendingActionSchema`) supporting task creation, deadline update, priority setting, task deletion (`task-deletion.ts`), notes, revisions, study plans, and Google Calendar CRUD (`calendar-intelligence.ts`).
  - Pending action approval gate (`ai_messages.action_status`) and snapshot undo (`ai_memories` with `category = 'task_attribution'`).
  - Natural TTS sanitization (`speech-cleaner.ts`) and Continuous Voice Mode v2 (`voice-workflow.ts`) with inactivity timeout and shutdown commands.

---

## 5. Identified Technical Debt & Security Findings

| Area | Finding | Impact / Action |
|---|---|---|
| **Single-Provider Coupling** | `src/lib/ai/provider.ts` only supports one OpenAI-compatible env endpoint (`GROQ_API_KEY`). No OpenAI, Anthropic, Gemini, or Ollama adapters, no task-based router, no token/cost tracking, no health probe. | Build Workstream 3 Model Router & Registry while preserving `getAiProvider()` compatibility. |
| **No Unified Task Lifecycle** | AI actions are one-shot `AiPendingAction` payloads without multi-step planning, state-machine validation, streaming agent events, or interrupted/recovery states. | Implement Workstream 2 ARC Core (`ArcTask` state machine + `EventBus` + `ArcOrchestrator`). |
| **Fragmented Security Policies** | Approval binding lives inside individual handlers (`/api/ai/actions`, `/api/ai/command`) rather than a centralized risk-tiered (`L0`–`L5`) Guard engine enforcing directory scopes, untrusted content isolation, and emergency stop. | Implement Workstream 7 ARC Guard (`guard/`) as the mandatory non-bypassable gate. |
| **Flat `ai_memories` Table** | Existing `ai_memories` only stores unstructured strings (mainly `task_attribution`), lacking provenance, confidence scores, retention policies, ranking, or sensitive-data filtering. | Implement Workstream 4 Memory Manager (`memory/`) backed by `arc_memories` + LocalRepository fallback. |
| **Import Validation Gap** | `src/app/api/import/route.ts` uses `z.record(z.string(), z.unknown())` without per-entity field whitelisting. | Harden/document in security posture; do not allow unvalidated writes in new OS endpoints. |
| **Local Session Fallback** | `src/lib/auth/session.ts` falls back to `sha256(cwd)` if `ARC_SESSION_SECRET` and `.arc-data/auth.json` are both missing. | Document mandatory `ARC_SESSION_SECRET` and use cryptographic pairing tokens for `local-agent/`. |
| **Service-Role Header Handling** | `buildServiceRoleClientOptions()` in `token-vault.ts` sends `Authorization: Bearer <key>` unconditionally even with `sb_secret_...` keys where `@supabase/supabase-js` v2.120.0 notes Bearer is JWT-only. | Document and harden safely without breaking existing vault behavior. |
| **Missing Local Runtime, Freefall, Wake, Messaging** | No Windows `local-agent/`, no MCP adapter for `walidboulanouar/freefall`, no local wake-word service, no desktop floating orb companion, no LeadSense integration, and no WhatsApp/Instagram messaging skill. | Implement Workstreams 5, 6, 8, 9, 10 and Features 1–7. |

---

## 6. External Dependency Compatibility Findings

### A. Freefall (`walidboulanouar/freefall` v0.2.0, MIT)
Inspected directly from `walidboulanouar/freefall` (`pyproject.toml`, `LICENSE`, `src/freefall/mcp/__init__.py`, `src/freefall/platforms.py`, `src/freefall/act/windows.py`, `src/freefall/safety/gate.py`, `docs/release-notes/v0.2.0.md`):
- **MCP Server:** Exposed via `freefall mcp` (`stdio` default, or streamable HTTP `LocalHTTP` on `127.0.0.1:8766` requiring `FREEFALL_MCP_TOKEN` >= 32 printable ASCII chars, no spaces).
- **Exact Verified MCP Tools (9):**
  1. `freefall_observe()` -> returns JSON metadata + base64 JPEG screen frame
  2. `freefall_run_task(text, mode?, provider?, decider?)` -> `mode` in `["dry-run", "background", "drive", "guide"]`
  3. `freefall_task_status(id: int)`
  4. `freefall_tasks()`
  5. `freefall_act(lines: list[str])`
  6. `freefall_point(instruction: str)` (requires `FREEFALL_POINTER` and single-app client)
  7. `freefall_decide(questions: list[{ name, kind: "predicate"|"choice"|"score", instructions, options?, levels? }])`
  8. `freefall_stop()`
  9. `freefall_set_mode(mode: "dry-run"|"background"|"drive"|"guide")`
- **Windows Compatibility:** Windows is explicitly labeled **preview** (`SendInput` ctypes mouse/keyboard backend in `act/windows.py`, `mss` screen capture, UI Automation, `Esc`-twice emergency stop). Screen drawing (`draw`) is macOS-only. Freefall is **not installed** in the local Windows environment by default, so ARC must check availability via diagnostics, bind to `stdio` when installed, support an authenticated mock adapter for tests, and never falsely claim desktop control is live when unavailable.

### B. LeadSense (`C:\Users\sd207\OneDrive\Desktop\LeadSense-MVP`)
Inspected directly from `server.mjs`, `lib/opportunities.mjs`, `lib/sales.mjs`, `lib/website-intelligence.mjs`:
- Verified endpoints: `GET /api/health`, `GET/POST /api/opportunities/*`, `GET/POST/PATCH /api/sales/{clients,activities,reminders,drafts,reports}`, `GET/POST /api/prospects`, `GET /api/searches`, `POST /api/website-intelligence/analyze`, `GET/POST /api/tasks`.
- Note: LeadSense explicitly enforces `confirm_sent === true` on sales pitch activity creation and strictly prohibits automated cold outreach.

### C. Windows Companion & Wake Word
- **Desktop Shell Choice:** `rustc`/`cargo` are absent; `Node v26.13.0` + `Python 3.15.2` are present. Therefore **`Electron`** (isolated inside `local-agent/companion/`) is the optimal genuine Windows frameless, transparent, always-on-top, multi-monitor, DPI-aware companion shell.
- **Wake Word Engine:** `openWakeWord` (Apache-2.0, local ONNX inference in Python, offline) is preferred over proprietary `Porcupine` (`.ppn` + commercial key limits), with explicit model verification (`custom .onnx`/`.ppn` models required for `"ARC arise"`, `"Wake up ARC"`, `"ARC wake up"`) and a global keyboard shortcut fallback (`Ctrl+Shift+A`).

---

## 7. Exact Reuse vs Create Strategy

- **Reuse & Preserve Intact:** `ArcRepository` (`LocalRepository` & `SupabaseRepository`), auth/session cookies (`requireApiAuth`), encrypted Google Token Vault, Calendar & Push/Briefings subsystems, `speech-cleaner.ts`, `voice-workflow.ts`, `date-parser.ts`, existing UI theme (`#FAF3E1`, `#F5E7C6`, `#FF6D1F`, `#222222` + dark obsidian surfaces), and all 20 existing Vitest suites.
- **Extend:** `src/lib/types.ts`, `src/lib/db/{repository,local-repository,supabase-repository}.ts`, `src/components/layout/AppShell.tsx`, `src/app/(app)/arc/page.tsx`, `src/app/(app)/settings/page.tsx`.
- **Create:** `src/core/`, `src/models/`, `src/memory/`, `src/guard/`, `src/perception/`, `src/presence/`, `src/skills/`, `src/integrations/{freefall,leadsense,local-agent}/`, `local-agent/`, `supabase/migrations/0008_arc_os_core.sql`, dedicated App Router screens (`/agent`, `/tasks`, `/approvals`, `/memory`, `/messaging`, `/settings/models`, `/settings/agent`), API endpoints (`/api/agent/*`, `/api/models/*`, `/api/memory/*`, `/api/approvals/*`, `/api/skills/*`, `/api/messaging/*`, `/api/wake/*`, `/api/leadsense/*`), and comprehensive unit/integration/security/E2E/recovery tests.
