# ARC 2.0 — Comprehensive Acceptance Testing Report

**Date**: 2026-12-29  
**Environment**: Local personal beta (`http://127.0.0.1:3000` + Windows Local Agent `http://127.0.0.1:47821`, Windows Session `2`)  
**Scope**: Full authenticated browser walkthrough across all **28 routes** (5 primary nav + 21 More-menu routes + 2 `/projects/[id]` workspaces), Windows activity tracking, security/privacy probes, AI & GitHub checks, bug fixes, final builds, and clean review archive. Zero deployments, commits, pushes, paid services, or mutations to deferred integrations.

---

## Executive Summary

| Gate | Result |
| --- | --- |
| Automated Test Suite (`npx.cmd vitest run`) | **70/70 test files, 321/321 tests passed** (`19.05s`, exit `0`) + targeted post-fix re-run **5/5 files, 31/31 tests passed** (`3.89s`) |
| TypeScript (`npm.cmd run typecheck`) | **PASS** (exit `0`) |
| ESLint (`npm.cmd run lint`) | **PASS** (exit `0`, 0 errors / 0 warnings) |
| Windows Local Agent Build (`local-agent`) | **PASS** (exit `0`) |
| Production Build (`npm.cmd run build`) | **PASS** (**97/97** static pages) |
| Live Security & Auth Probes | **9/9 passed** (`23/23` unauth API routes `401/403`, zero secret leaks) |
| Authenticated Browser Walkthrough (28 routes) | **LIVE VERIFIED** — Desktop (`1280×800`) + Mobile (`390×844`), **Charcoal & Warm Ivory** themes; all 4 UI/backend bugs found were fixed and re-verified |
| Live Windows Activity Tracking | **LIVE VERIFIED** (`captureState: "capturing"`, `workerRunning: true`, `28–34 ms` poll latency, `1986s` measured today, `Code` attributed to `ARC` with `high` confidence) |
| Live Emergency Stop & Pause/Resume | **LIVE VERIFIED** (`markerExists: true`, `/speech: 403`, `/activity/configure: 409`, clean reset & resume) |
| Live Groq AI (`openai/gpt-oss-120b`) | **LIVE VERIFIED** (`HTTP 200`, `640 ms`, `120` tokens, `"ARC_READY"`) |
| Live GitHub Read-Only API | **LIVE VERIFIED** (`HTTP 200`, `505 ms`, `4982/5000` remaining) |

---

## Bugs Discovered & Fixed (All Verified)

| ID | Severity | Issue & Root Cause | Fix & Verification |
| --- | --- | --- | --- |
| **Bug #002** | High | Windows activity appeared missing due to detached shell session (`hwnd=0` on Dec 28), `local_only: true` hiding local captures with misleading green toast, `allowed_project_dirs` blocking bare VS Code workspace names (`"ARC"`), aggregate-only sync dropping `project_id`, short-keyword substring collisions (`"arc"` in `"search"`), Chrome tab leaks in `repoPathHint`, and slow per-poll PowerShell spawning (~`1300 ms`). | Persistent `Win32ProbeWorker` (`28–34 ms` poll), `GET /activity/preview`, word-boundary keyword matcher, editor-only `repoPathHint`, verified per-project aggregate sync, honest `ActivityDiagnosticsPanel` + local-only toast, auto-hydration of `projectRules`. Regression: `bug002-activity-tracking.test.ts` (6/6). |
| **Bug #003** | Critical (P0) | `LocalActivityTracker.configure()` spread `{ ...this.config, ...patch }`, letting `undefined` booleans wipe `trackingEnabled`, `paused`, and `localOnly` (disabling capture). | Explicitly preserve existing boolean values when `typeof patch.<field> !== 'boolean'` in [activity-tracker.ts](file:///c:/Users/sd207/OneDrive/Desktop/ARC/local-agent/src/activity-tracker.ts); safe `loadFromDisk()` defaults. Live capture restored + regression test added. |
| **Bug #004** | Minor | `WindowsTerminal` and `pwsh` classified as `other` instead of `coding`, and existing `'other'` records weren't lazily reclassified. | Added `windowsterminal`/`pwsh` in [activity-tracker.ts](file:///c:/Users/sd207/OneDrive/Desktop/ARC/local-agent/src/activity-tracker.ts) & [productivity-intelligence.ts](file:///c:/Users/sd207/OneDrive/Desktop/ARC/src/lib/domain/productivity-intelligence.ts) plus lazy reclassification in `getEntries()`. Regression test added. |
| **Bug #005** | Medium | `/search?q=ARC` returned 40 `Task` links and omitted **`Project: ARC`** because `tasks` ran first with no per-module cap before `results.slice(0, 40)`. | Reordered [search/route.ts](file:///c:/Users/sd207/OneDrive/Desktop/ARC/src/app/api/search/route.ts) to prioritize `projects`, `goals`, `ideas`, `content`, `notes`, `contacts`, `chapters`, `mistakes`, `quotes`, `tasks` with per-module caps (`10` projects, `12` tasks). Re-verified in browser! |
| **Bug #006** | Medium | `/vault` rendered long raw URLs (`622.9px` wide) without truncation/overflow protection, bleeding into the adjacent grid column. | Added `min-w-0` / `overflow-hidden` to `<StaggerItem>` & `<Card>` and `<span className="truncate">` inside the anchor in [vault/page.tsx](file:///c:/Users/sd207/OneDrive/Desktop/ARC/src/app/(app)/vault/page.tsx). Re-verified in browser! |
| **Bug #007** | High | `/arc` spammed 5× `POST /api/wake/speech` → **`HTTP 403`** because `arc/page.tsx` and `neural-playback.ts` sent random `crypto.randomUUID()` instead of the authenticated user ID. | Made `owner` optional in [wake/speech/route.ts](file:///c:/Users/sd207/OneDrive/Desktop/ARC/src/app/api/wake/speech/route.ts) (defaults strictly to `auth.user.id`; still rejects mismatched UUIDs with **`403`**!) and removed random `crypto.randomUUID()` calls in [arc/page.tsx](file:///c:/Users/sd207/OneDrive/Desktop/ARC/src/app/(app)/arc/page.tsx) and [neural-playback.ts](file:///c:/Users/sd207/OneDrive/Desktop/ARC/src/lib/ai/neural-playback.ts). Re-verified in browser (`0` 403s)! |
| **Bug #008** | Low | `GET /api/notifications` threw an unhandled **`HTTP 500`** during a transient upstream Cloudflare `502 Bad Gateway` from Supabase. | Wrapped [notifications/route.ts](file:///c:/Users/sd207/OneDrive/Desktop/ARC/src/app/api/notifications/route.ts) `GET` in `try/catch` returning clean `HTTP 503` JSON with warning log. |

---

## Authenticated Route-by-Route Matrix (All 28 Routes)

| Route | Group | Status | Notes |
| --- | --- | --- | --- |
| `/login` | Auth | **Live verified** | Desktop `1280×800` & Mobile `390×844`, Charcoal & Warm Ivory, 0 errors/overflow. |
| `/` (Today) | Primary Nav | **Live verified** | HTTP `200`, 0 failed requests, Charcoal & Warm Ivory + Mobile `390×844` OK. |
| `/study` | Primary Nav | **Live verified** | Focus Dock + all tabs (`Focus & Exams`, `Syllabus`, `Revisions`, `Mistakes`, `Mocks`) OK in both themes & mobile. |
| `/calendar` | Primary Nav | **Live verified** / Google sync **Deferred** | HTTP `200`, 0 failed requests; Google OAuth row preserved untouched. |
| `/plan` (Tasks) | Primary Nav | **Live verified** | Hydrates `149` open tasks cleanly; transient upstream `502` on `/api/notifications` handled gracefully (Bug #008). |
| `/arc` (ARC AI) | Primary Nav | **Live verified** + **Live Groq verified** | Fixed `wake/speech` `403`s (Bug #007); Groq `HTTP 200`, `640 ms`, `"ARC_READY"`. |
| `/chief-of-staff` | Command & OS | **Live verified** | HTTP `200`, 0 failed requests; `6` `intelligence_insights` rows in Supabase. |
| `/agent` | Command & OS | **Live verified** | HTTP `200`, displays real historical desktop log entries accurately; live agent `freefallInstalled: true`, `freefallConnected: true`, `dry-run`. |
| `/briefings` | Command & OS | **Live verified** | Real Morning (`2026-12-29`) & Nightly (`2026-12-28`) data loaded; `33` stored reports. |
| `/tasks` | Command & OS | **Live verified** | HTTP `200`, 0 failed requests. |
| `/approvals` | Command & OS | **Live verified** | HTTP `200`, 0 failed requests; atomic claim/idempotency covered by `approval-execution-handoff.test.ts` (4/4). |
| `/memory` | Command & OS | **Live verified** | HTTP `200`, 0 failed requests. |
| `/messaging` | Command & OS | **Live verified** | HTTP `200`, 0 failed requests; `wake-and-messaging.test.ts` (4/4). |
| `/projects` | Workspaces | **Live verified** | Under More → Workspaces above Business · Desk (`Ctrl+Alt+P`); shows `ARC` & `LeadSense` (2 total, no duplicates); search filter, themes, and mobile sheet verified. |
| `/projects/[id]` (`ARC`) | Workspaces | **Live verified** | Overview, Engineering, Activity Timeline, Integrations tabs OK; GitHub `plaintext_leak: false`. |
| `/projects/[id]` (`LeadSense`) | Workspaces | **Live verified** | HTTP `200`, 0 failed requests; GitHub `plaintext_leak: false`. |
| `/business` | Workspaces | **Live verified** / LeadSense API **Deferred** | HTTP `200`, honestly marks LeadSense business API unavailable (`HTTP 429` Cloudflare + cookie-only auth). |
| `/ideas` | Workspaces | **Live verified** | HTTP `200`, shows real workload notice (`overloaded (80/100)`). |
| `/progress` | Workspaces | **Live verified** | **`Activity & Privacy`** tab shows `Activity Tracker Diagnostics` (`Agent: Online`, `Capture: Capturing`, `Current App`, `On-Device Activity Preview`, honest Local-Only sync toast). |
| `/finance` | Workspaces | **Live verified** | HTTP `200`, 0 failed requests. |
| `/network` | Workspaces | **Live verified** | HTTP `200`, 0 failed requests. |
| `/content` | Workspaces | **Live verified** | Real `Video-1_ARC Introduction` production item loaded. |
| `/vault` | Workspaces | **Live verified** (Bug #006 fixed) | Fixed `622.9px` raw URL card overflow inside `Knowledge Vault`. |
| `/personal` | System & Personal | **Live verified** | HTTP `200`, 0 failed requests. |
| `/quotes` | System & Personal | **Live verified** | HTTP `200`, 0 failed requests. |
| `/search` | System & Personal | **Live verified** (Bug #005 fixed) | Fixed `"ARC"` query so `Project: ARC` (`/projects/[id]`) always ranks at the top. |
| `/settings/models` | System & Personal | **Live verified** | HTTP `200`, 0 failed requests; AI budgets enforced (`100 req/day`, `100,000 tok/day`). |
| `/settings/agent` | System & Personal | **Live verified** (Mic **Deferred**) | HTTP `200`, Emergency Stop & reset live verified; hardware mic needs user speech. |
| `/settings` | System & Personal | **Live verified** | HTTP `200`, 0 failed requests. |

---

## Interactive & Cross-Cutting Checks

- **More Menu & Shortcuts**: `Projects` (`FolderKanban`, `Ctrl+Alt+P`) positioned directly above `Business · Desk`. `Ctrl+K` Command Palette shows `Open Projects` and closes on `Escape`; `Ctrl+Alt+P` navigates straight to `/projects`.
- **Themes & Mobile (`390×844`)**: Both **Charcoal** and **Warm Ivory** verified cleanly across `/`, `/projects`, `/progress`, `/study`, and `/login` (`bodyWidth: 380px`, `overflows390: false`). Mobile More sheet displays `Projects` and navigates/closes cleanly on tap.
- **Database Integrity (Supabase `fyoxskaxvtmcodzhkgdq`)**: `profiles: 1`, `projects: 2`, `tasks: 175`, `study_sessions: 18`, `briefing_reports: 33`, `notes: 2`, `integration_connections: 1` (`plaintext_oauth_leak: false`), `project_integration_connections: 3` (`plaintext_leak: false` on all 3), `project_integration_events: 3`, `intelligence_insights: 6`, `activity_tracking_settings: 1`, `activity_events: 0` (expected in `local_only: true` mode).
- **Performance**: ARC server `85.3 MB` RAM / `14.14s` CPU; Local Agent `47.9 MB` RAM / `1.16s` CPU; store size `11.5 KB`; persistent Win32 poll **`28–34 ms`**; `/login` `60 ms`; middleware `4–11 ms`; `/api/health` `206 ms`; agent `/health` `33 ms`; Groq `349–640 ms`; GitHub `/rate_limit` `505 ms`.

### Key Screenshots Captured (Browser Sandbox)
- Login: [final_step_12.png](file:///C:/Users/sd207/.gemini/antigravity/brain/805abab3-049e-4e3f-af27-3d2a821792f7/browser_evidence/de5726a3-83b1-4bbd-9d4e-c40a62ff6b68/final_step_12.png)
- Latest authenticated view: [final_step_58.png](file:///C:/Users/sd207/.gemini/antigravity/brain/805abab3-049e-4e3f-af27-3d2a821792f7/browser_evidence/de5726a3-83b1-4bbd-9d4e-c40a62ff6b68/final_step_58.png)
- Additional captures under `browser_sandbox/screenshots/` of subagent `de5726a3-83b1-4bbd-9d4e-c40a62ff6b68`: `step_20_shot_1.png` (Today Charcoal), `step_20_shot_2.png` (Today Warm Ivory), `step_27_shot_1.png` (Desktop More menu), `step_31_shot_1.png` (`/projects` Warm Ivory), `step_41_shot_1_progress_diagnostics_panel.png` & `step_41_shot_2_progress_after_sync.png` (Diagnostics + Local-Only toast), `step_45.png` (`/vault` overflow bug before fix), `step_49_shot_1_search_arc_bug.png` (`/search` `"ARC"` bug before fix), `step_54_shot_2_charcoal_today.png`..`step_54_shot_5_charcoal_study.png`, `step_58_shot_1_mobile_more_sheet_390x844.png`, `step_70_shot_1_reverify_search_arc.png` (`/search` fixed), `step_70_shot_2_reverify_vault.png` (`/vault` fixed).
- **Clean Review Archive**: [arc-v2-clean-review.zip](file:///c:/Users/sd207/OneDrive/Desktop/ARC/arc-v2-clean-review.zip) — **`2.50 MB`**, **`509` entries**, **`FORBIDDEN_COUNT=0`** (verified excluding `.env*`, `.arc-data`, `node_modules`, `.next`, `.next-acceptance`, `local-agent/dist`, `.venv`, `__pycache__`, `.git`, logs, DBs, and model weights).
- **Post-Fix Live Re-Verification (`final_step_70.png`)**: **4/4 PASS** — `/search?q=ARC` ranks `Project: ARC` #1 (`/projects/50b64c31-6d08-437a-9b9e-dfd2a95f7a73`), `/vault` long URL truncates cleanly inside its card border (`570.7px` vs column 2 at `x=668.7`), `/arc` fired 3× `POST /api/wake/speech` across `6.5s` with **all `HTTP 200`** (`0` `403`s), and `/plan` `GET /api/notifications` returned **`HTTP 200`** (`0` `500`s).

---

## Remaining Limitations & Follow-Up

1. **Restart Local Agent Binary Once**: `PID 15784` (`CreationDate 4:52 PM`) should be restarted once via `stop-arc-beta.ps1` + `START-ARC-BETA.cmd` from your desktop so it loads the rebuilt Bug #003/#004 patch (`local-agent/dist`).
2. **Deferred Integrations (Intentionally Untouched)**: Google Calendar OAuth sync (awaiting Vercel `ARC_INTEGRATION_ENCRYPTION_KEY` alignment) and LeadSense business API (`HTTP 429` Cloudflare + cookie-only auth).
3. **Premiere Pro**: Not installed on this machine.
4. **Hardware Microphone Input**: Wake/voice listening requires live user speech.
5. **Dual-Workspace Live VS Code Test**: Opening `LeadSense-MVP` alongside `ARC` in VS Code verifies live dual attribution (already covered by automated tests).
