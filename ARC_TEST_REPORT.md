# ARC Personal AI Operating System — Test Report (`ARC_TEST_REPORT.md`)

**Executed:** 2026-12-16  
**Environment:** Windows 11, Node.js `v26.13.0`, npm `11.20.0`, Python `3.15.2`

---

## 1. Commands Executed & Verified Results

| Check | Command | Result |
|---|---|---|
| Root TypeScript Typecheck | `npm.cmd run typecheck` (`tsc --noEmit`) | **PASSED (0 errors)** |
| Local Agent TypeScript Typecheck & Build | `npm.cmd run typecheck` & `npm.cmd run build` (in `local-agent/`) | **PASSED (0 errors)** |
| ESLint | `npm.cmd run lint` (`eslint`) | **PASSED (0 errors, 0 warnings)** |
| Automated Test Suite | `npm.cmd test` (`vitest run`) | **PASSED — 27/27 files, 136/136 tests** |
| Production Next.js Build | `npm.cmd run build` (`next build`, Next.js 16.5.1 Turbopack) | **PASSED** |

---

## 2. New ARC OS & Feature Expansion Test Suites

- **`tests/unit/arc-os-core.test.ts` (4 tests):**
  - Deterministic 10-state task state machine (`created -> planning -> awaiting_approval -> approved -> executing -> verifying -> completed | failed | cancelled | interrupted`) and invalid transition rejection.
  - Multi-provider Model Router (`selectModelRoute`, `routeAndCompleteModel`, `routeAndCompleteStructuredJson`), `local_only` privacy enforcement, automatic fallback on simulated Groq outage, token/cost telemetry.
  - Long-Term Memory CRUD, TF-IDF relevance ranking, and secret/credential/raw-frame rejection.
  - Core Skill Registry schema contracts across all 8 skills (`developer`, `research`, `business`, `communication`, `productivity`, `computer`, `document`, `analytics`).
- **`tests/security/arc-guard-and-local-agent.test.ts` (4 tests):**
  - L0–L5 risk classification and autonomous L5 financial/credential blocking.
  - Directory scope allowlist enforcement, secret leakage prevention, prompt-injection sanitization, and Emergency Stop lock.
  - Hash-bound approval integrity, tampered payload rejection, and duplicate replay blocking.
  - Windows `LocalPolicyEnforcer`: DNS-rebinding `Host` check, disallowed `Origin` check, short-lived HMAC token validation, missing `approvalId` rejection, and prohibited arbitrary shell execution rejection.
- **`tests/integration/freefall-and-leadsense.test.ts` (2 tests):**
  - Freefall MCP (`MockFreefallTransport`): verifies all 9 upstream MCP tools (`freefall_observe`, `freefall_run_task`, `freefall_task_status`, `freefall_tasks`, `freefall_act`, `freefall_point`, `freefall_decide`, `freefall_stop`, `freefall_set_mode`), task monitoring, and crash recovery.
  - LeadSense Adapter: authentic local project directory inspection (`package.json`, `server.mjs` route detection, `test/` count) and human-approval-gated outreach draft preparation.
- **`tests/integration/wake-and-messaging.test.ts` (4 tests):**
  - Wake phrases (`"ARC arise"`, `"Wake up ARC"`), sleep phrases (`"ARC go to sleep"`, `"Stand by ARC"`), standby chatter filtering, global hotkey fallback, Windows session-lock pause, microphone permission denial, honest `.onnx` missing limitation, and continuous follow-up conversation window.
  - All 9 Floating Orb overlay states and Escape dismissal.
  - WhatsApp & Instagram natural-language parsing, recipient resolution, ambiguous contact clarification, exact preview, edit-reconfirm flow, cancellation, idempotency duplicate-send guard, mocked Official Meta Graph API dispatch, and honest `unavailable` reporting when offline.
- **`tests/e2e/arc-os-workflows.test.ts` (1 test):**
  - Acceptance Scenarios 1–3 (`Open Chrome & research`, `Investigate LeadSense`, `Send this email` requiring L4 approval), opt-in automation rules (disabled vs enabled), and Emergency Stop interruption.

## 3. Existing Suites Preserved

All 20 pre-existing Vitest suites (110 tests covering Auth, Config, Calendar Sync & AI Tools, Briefings, Web Push Security & Rate Limits, Command Engine, Voice v2, Study v2, OAuth Vault & Exclusive File Locking) continue to pass cleanly alongside the 5 new OS suites (15 new tests).

---

## 4. Windows 11 Host Activation & Live Runtime Verification

- **Local Agent Runtime (`local-agent/dist/index.js`, Node `v26.13.0`):** Compiled and tested live on `127.0.0.1:47821` (`GET /health` `200`, `GET /overlay/state` `401` unauthenticated / `200` authenticated, `Host` DNS-rebinding `403`, disallowed `Origin` `403`, `POST /companion/command` `200`, `POST /emergency-stop` & `/reset` `200`).
- **Electron Floating Orb Companion (`v35.7.5`):** Installed locally in `local-agent/node_modules/electron`, fixed `sandbox: true` preload to CommonJS (`companion/preload.cjs`) and tray bitmap rendering (`createArcTrayIcon`), and verified live against `local-agent` (`alwaysOnTop: true`, positioning & resizing `320x260` <-> `420x480`, `CommandOrControl+Shift+A` global hotkey registration, SSE stream sync across all 9 visual states, and renderer -> IPC -> `local-agent` command round-trip).
- **Freefall `v0.2.0` (`Freefall-windows-x64.msi`):** SHA-256 verified (`2ffaef857ce97a0719af6f79349a1a11cac9f1d2ec482842788fdda46cc37ab`), extracted cleanly to `%LOCALAPPDATA%\ARC-Freefall\PFiles64\Freefall` (bundled Python `3.12.16`, `freefall 0.2.0`, `mcp 1.30.0`, `mss 10.2.0`, `pywin32 312`). Verified `freefall.cli doctor`, live stdio MCP handshake, `tools/list` (all 9 tools), `freefall_set_mode("dry-run")`, and `freefall_stop()`. Screen capture/cursor APIs (`BitBlt`, `GetCursorPos`) require an unlocked interactive user desktop session; `draw` overlays remain macOS-only in Freefall `v0.2.0`.
- **Voice Wake Detection (`"ARC arise"`):** Global hotkey (`CommandOrControl+Shift+A`), `/api/wake` phrase evaluator, and tray/UI wake sync verified live. Real microphone wake-word recognition is **not** active because system Python `3.15.2` currently lacks `onnxruntime` wheels and custom `.onnx`/`.ppn` models for `"ARC arise"` are not installed.
- **ARC Next.js + Playwright & Messaging (`Local Private Mode` isolated test):** Verified live Next.js + `local-agent` bridge (`/api/auth/login`, `/api/wake`, `/api/messaging` alias + WhatsApp preview/edit/cancel without external send, `/api/agent/tasks`, `/api/leadsense`, `/api/memory`) and headless Chromium desktop (`1440x900`) + Samsung Galaxy S24 (`390x844`) layout across `/agent`, `/tasks`, `/approvals`, `/memory`, `/messaging`, `/settings/models`, `/settings/agent` with 0 console errors, 0 page errors, and 0 HTTP 5xx responses.
- **`tests/unit/freefall-lifecycle-and-vision.test.ts` (7 tests):**
  - Centralized Freefall/Ollama loopback validation and `dry-run` + `qwen3.5:4b` safe defaults.
  - `FreefallManager`: `initialize` -> `tools/list` discovery, concurrent connect deduplication, duplicate Brain port guard, bounded crash-recovery scheduling, explicit `confirmDrive` gating, and clean shutdown.
  - `vision-pipeline.ts`: strict JPEG header + SOF dimension validation, corrupt/empty frame rejection, local-only endpoint privacy enforcement (refusing cloud LLMs), timeout aborts, and end-to-end `describeDesktopWithVision`.
  - `FreefallTaskRunner` & `FreefallClient`: accurate Freefall `state` + `notes` schema classification (`done`, `stopped` / `computer.input.nack` interruption, timeout cancellation, single active task lock).
  - Command intent routing (`Hello ARC.` conversational vs L0 read-only `describe my desktop` vs L3 Guard approval vs `Stop`) and `LocalPolicyEnforcer`.
- **`tests/integration/freefall-desktop-agent.test.ts` (2 tests):**
  - `ArcOrchestrator` L3 Guard approval gating for `"Open Chrome..."`, unpaired failure enforcement for `"ARC, describe my desktop"`, and `/api/agent/desktop` rejection of unconfirmed `drive` mode switches.

---

## 5. Freefall 0.2.0 & Ollama Qwen3.5:4b Windows Verification Summary

- Verified `/desktop/health` and `/desktop/test` live against `local-agent` (`Freefall Runtime & Python` via bundled Python `3.12.16`, `Freefall MCP Handshake` returning all 9 tools, and live `Ollama qwen3.5:4b` on `127.0.0.1:11434`).
- Observed live Ollama `qwen3.5:4b` running CPU-only (`size_vram: 0`) taking ~50–63s per image inference, motivating the default `ARC_OLLAMA_VISION_TIMEOUT_MS=150000`.
- Confirmed headless/background terminals return `Error executing tool freefall_observe: [Errno 5] GetCursorPos failed` rather than fabricating desktop output; interactive unlocked Windows user session (or attached `freefall-windows.exe`) is required for live screen observation.

- **Supabase `0008_arc_os_core.sql`:** Composite FK `agent_approvals_task_owner_fkey` fixed (`on delete cascade`), zero collisions with migrations `0001`–`0007`, RLS/grants & `LocalRepository`/`SupabaseRepository` parity verified; NOT executed against production database.
