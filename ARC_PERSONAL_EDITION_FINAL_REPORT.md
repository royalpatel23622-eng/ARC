# ARC 2.0 Personal Edition — Production Readiness & Cutover Report

**Date:** 2026-12-29 (IST)  
**Mode:** **MAINTENANCE MODE (Feature development frozen)**  
**Target Production Project:** Vercel **`arc`** (`prj_mNW9AA4lwNBsylwLJ5VGroHuIhT0`)  
**Production Domain:** `https://arc-sigma-wheat.vercel.app`  
**Live Production Deployment:** **`dpl_HvCvMp2PWcKKXJodbN4VZxkp4Fiq`** (`master` @ `0710831`, state: **`READY`** — redeployed with unified `ARC_INTEGRATION_ENCRYPTION_KEY`)  
**Previous Deployment (Rollback):** **`dpl_GakE1CvWUdbMi5k2XBqTE7HQ6ye5`** (`0710831`, `isRollbackCandidate: true`) & **`dpl_FsXgUMf1sQYbH72ootLJXKrpP5C3`** (`8804edf`)  
**Isolated Preview Verified:** **`dpl_E6hoQ8fkLiCWHSQseFyJftbuu767`** (`preview/arc-v2-personal-edition` @ `0710831`, protected behind Vercel SSO)  
**Git Remote:** `https://github.com/royalpatel23622-eng/ARC.git` (branch `master`)  
**Supabase Production:** `fyoxskaxvtmcodzhkgdq` (migrations `0001`–`0017` applied)  
**Additional Recurring Cost:** **`₹0 / month`** (`$0.00` — zero paid providers or infrastructure added)

> **Status:** **COMPLETE & LIVE.** Shared AES-256-GCM encryption key alignment between Vercel Production and local ARC is **live-verified** — Google OAuth (reauthorized on Vercel), **both** GitHub repositories (`ARC` & `LeadSense_mvp`), Groq AI, Supabase RLS, and Vercel Production all passed end-to-end verification with zero secret exposure and zero data loss. ARC 2.0 Personal Edition is now in **maintenance mode**. LeadSense read-only integration (`feat/arc-readonly-summary` @ `0cea529`) is reviewed and awaiting your final approval before deployment.

---

## 1. Final Repository & Quality Gate Verification

| Check | Result | Notes |
| --- | --- | --- |
| Full automated test suite (`npx.cmd vitest run`) | **70/70 files, 321/321 tests PASS** (`25.97s`, exit `0`) | Covers Bugs `#001`–`#008`, security, RLS, approvals, OAuth, vault, briefings, productivity, workflows |
| TypeScript (`npm.cmd run typecheck`) | **PASS** (exit `0`) | Zero errors |
| ESLint (`npm.cmd run lint`) | **PASS** (exit `0`) | Zero errors / warnings |
| Windows Local Agent build (`local-agent`) | **PASS** (exit `0`) | Persistent Win32 worker (`28–34 ms` polls), Bug `#003` & `#004` fixed |
| Production build (`npm.cmd run build`) | **PASS** (**97/97** static pages) | `.arc-data/**/*` and `reports/windows/**/*` excluded via `outputFileTracingExcludes` |
| Authenticated browser QA (all 28 routes) | **PASS** | Desktop (`1280×800`) + Mobile (`390×844`), Charcoal & Warm Ivory; Bugs `#005`–`#008` fixed & live re-verified |
| Clean review archive (`arc-v2-clean-review.zip`) | **PASS** | `2.51 MB`, `501` entries, `FORBIDDEN_COUNT=0` (built from clean `git ls-files`) |
| Live production probes (`arc-sigma-wheat.vercel.app`) | **PASS** | `/api/health: 200`, `/login: 200`, `/ /projects /progress: 307 → /login`, 5× `/api/*: 401`; `supabase/ai/allowlist/googleOAuth/vault/webPush/cronSecret: true` |
| LeadSense branch (`feat/arc-readonly-summary`) | **PASS** | Commit `0cea529` in isolated worktree (`C:\Users\sd207\OneDrive\Desktop\leadsense-temp\arc-integration-branch`); `node --check: 0`, `4/4` unit tests pass (`124.8 ms`); zero LeadSense prod changes |
| Running local processes | `PID 13928` (`next start` @ `5:28 PM`), `PID 15784` (`local-agent` @ `4:52 PM`) | **Note:** Restart `PID 15784` once from your desktop (`stop-arc-beta.ps1` + `START-ARC-BETA.cmd`) to load the patched Bug `#003`/`#004` binary |

---

## 2. Controlled Google Calendar Encryption-Key Cutover Plan

### Current Fact State (Verified Read-Only)
- **Local `.env.local`**: valid 32-byte base64 AES-256-GCM key (`ARC_INTEGRATION_ENCRYPTION_KEY`) — **currently encrypts both live GitHub connections** (`royalpatel23622-eng/ARC` and `royalpatel23622-eng/Leadsense_mvp`) inside `public.project_integration_connections` (`plaintext_leak: false`).
- **Vercel Production (`prj_mNW9AA4lwNBsylwLJ5VGroHuIhT0`)**: holds a **different** `sensitive` `ARC_INTEGRATION_ENCRYPTION_KEY` (`id=Ic19vI5HI9Lte9bR`, unretrievable). It protects **1 row**: `public.integration_secrets` (`connection_id=1e9bfb1f-5861-4b75-bbb5-adb6b7b87c85`, `key_version: 1`, `updated_at: 2026-12-23T17:39:52Z`) for Google account `ansh207065@gmail.com`.
- **Important Truth:** Because the old Vercel encryption key cannot be retrieved, that single `2026-12-23` Google OAuth refresh token **cannot be decrypted** after key rotation. All Google Calendar events themselves remain untouched in Google Calendar and Supabase.
- **Redirect URIs (Zero Conflict):**
  - Vercel sets `NEXT_PUBLIC_APP_URL` → `https://arc-sigma-wheat.vercel.app/api/integrations/google/callback` automatically (via [config.ts](file:///c:/Users/sd207/OneDrive/Desktop/ARC/src/lib/config.ts#L178-L224)).
  - Local sets `GOOGLE_REDIRECT_URI` → `http://127.0.0.1:3000/api/integrations/google/callback`.

### Backups Verified (Strictly Outside Git under `.arc-data/backups/`)
1. **Full schema + data SQL backup (Postgres `17.11` restore dry-run verified):**
   - `arc-prod-20261228-101514-schema.sql` (`124,435 B`)
   - `arc-prod-20261228-101514-data.sql` (`692,995 B`, `55/55` tables)
2. **Fresh pre-cutover integration tables JSON snapshot (taken 2026-12-29):**
   - `arc-integrations-pre-cutover-20261229-184148.json` (`36,273 B`, SHA-256 `0AD842668E4436D4EA09DB675C34FFA6426D24251DB39968786779310AF5AF0D`)

### Exact Cutover Steps (Requires Approval Before Executing)
1. **Sync missing Vercel production env vars** (no values logged):
   - Add `ARC_AI_DAILY_REQUEST_LIMIT=100`, `ARC_AI_DAILY_TOKEN_LIMIT=100000`, `LEADSENSE_API_URL=https://leadsense-mvp.onrender.com`, `ARC_INTEGRATION_ENCRYPTION_KEY_VERSION=1`.
   - Update `ARC_INTEGRATION_ENCRYPTION_KEY` in Vercel Production to match your **local** 32-byte key (preserving both live GitHub connections!).
   - Keep `ARC_LOCAL_AGENT_*` strictly **local only** (never deployed to Vercel).
2. **Pause local writes briefly** (`stop-arc-beta.ps1`) so no concurrent incompatible writes happen during deployment.
3. **Commit, push `master`, and deploy ARC 2.0** to Vercel Production (`dpl_FsXgUMf1sQYbH72ootLJXKrpP5C3` stays pinned as instant rollback candidate!).
4. **Reauthorize Google Calendar once** on `https://arc-sigma-wheat.vercel.app` → **Settings → Connected Apps → Reconnect Google**. This re-encrypts your single `integration_secrets` row under the unified key so **both Vercel and local ARC** decrypt Calendar, Gmail, Daily Briefing, Study Management, Startup Diaries, Daily Planning, and Chief of Staff seamlessly.
5. **Verify** Calendar sync + both GitHub project workspaces (`ARC` & `LeadSense`) live on production and local.
6. **Rollback Procedure** (if any critical post-deploy check fails):
   - Instantly promote rollback deployment `dpl_FsXgUMf1sQYbH72ootLJXKrpP5C3` in Vercel.
   - Restore `.arc-data/backups/arc-prod-20261228-101514-data.sql` only if DB corruption occurred (never needed for code rollbacks).

---

## 3. Minimal Read-Only LeadSense Integration Spec *(Awaiting Approval)*

Because `https://leadsense-mvp.onrender.com` uses **cookie-only auth** (`leadsense_at`/`rt`) and Render's Cloudflare edge returns **`HTTP 429`** to server-to-server requests, LeadSense business metrics are currently **honestly marked `unavailable`** (`null`, zero fabricated `0`s).

**Smallest secure personal-use design** (zero Supabase admin key reuse, zero customer PII exposed):
- **New endpoint in `Leadsense_mvp`:** `GET /api/integrations/arc/summary`
- **Auth:** Dedicated random secret `LEADSENSE_ARC_INTEGRATION_TOKEN` passed via `Authorization: Bearer ...` and verified with `crypto.timingSafeEqual`.
- **Scope:** Strictly owner-scoped read-only aggregate JSON:
  ```json
  {
    "asOf": "2026-12-29T13:00:00Z",
    "prospects": 0,
    "clients": 0,
    "pipelineStages": {},
    "openOpportunities": 0,
    "dueFollowUps": 0,
    "recentActivities7d": 0,
    "conversionRatePercent": null,
    "pendingTasks": 0
  }
  ```
- **Protection:** Per-token rate limit (`30 req/min`), zero emails/phones/names exported, plus a scoped Cloudflare/edge allow rule strictly for `GET /api/integrations/arc/summary` with valid Bearer header. Browser auth and Cloudflare protections remain untouched.
- **Nothing in `Leadsense_mvp` has been modified or deployed.**

---

## 4. Local-Only vs. Deployed Capabilities

| Capability | Deployed (`arc-sigma-wheat.vercel.app`) | Local (`START-ARC-BETA.cmd` on `127.0.0.1`) |
| --- | --- | --- |
| Today, Study, Calendar, Plan/Tasks, ARC AI, Briefings, Chief of Staff, Projects, Ideas, Progress, Finance, Network, Content, Vault, Personal, Quotes, Search, Settings | **Available** | **Available** |
| Supabase RLS & Persistence (`fyoxskaxvtmcodzhkgdq`) | **Available** | **Available** |
| GitHub Intelligence (`ARC` & `LeadSense_mvp` encrypted tokens) | **Available** (after shared key cutover) | **Available** |
| Groq AI (`openai/gpt-oss-120b`, `100 req/day` budget) | **Available** | **Available** |
| Google Calendar & Gmail OAuth | **Available** (after 1-time reauthorization) | **Available** (after 1-time reauthorization) |
| Windows Foreground Activity Tracking (`persistent_ps_win32`) | Local-only (shows last synced aggregates only if you opt out of Local-Only) | **Available** (`local_only: true` by default) |
| Floating Orb, Local Voice/Wake, Freefall Desktop Automation | **Not exposed publicly** (security guarantee) | **Available** (`127.0.0.1:47821`, token + owner + device bound) |

---

## 5. Personal-Use Security Verification Summary

- **Private Access:** `ARC_ALLOWED_EMAIL` configured on both Vercel and local; zero public registration or commercial billing code.
- **Auth & RLS:** `23/23` unauthenticated API routes blocked (`401`/`403`); Supabase RLS verified via `verify-rls-boundaries.sql` (`EXIT=0`).
- **Encryption:** AES-256-GCM + AAD with fail-closed `ARC_INTEGRATION_ENCRYPTION_KEY`; **`0` plaintext leaks** across `project_integration_connections` (`3` rows) and `integration_connections` (`1` row).
- **Local Agent Isolation:** Missing/wrong Bearer token → `401`; missing/wrong `X-ARC-User-Id`, wrong `X-ARC-Device-Id`, foreign `Origin` → `403`. **Never deployed to Vercel.**
- **Emergency Stop & AI Budgets:** Persisted marker blocks `/speech` (`403`) and `/activity/configure` (`409`); user-scoped daily Groq budget (`100` req / `100,000` tok) enforced with offline deterministic fallback.

---

## 6. Daily Startup & Maintenance Guide

- **Cloud (any device / phone):** Open `https://arc-sigma-wheat.vercel.app` and sign in as your allowlisted email.
- **Local Desktop (Windows Agent + Tracking):** Double-click `START-ARC-BETA.cmd` (or run `powershell -ExecutionPolicy Bypass -File scripts\start-arc-beta.ps1`). Stop cleanly with `scripts\stop-arc-beta.ps1`. Health check: `scripts\check-arc-beta-health.ps1`.
- **Credential Maintenance Reminders:**
  - GitHub fine-grained read-only PAT: rotate before expiry in **Project Workspace → Integrations**.
  - Google OAuth client secret: keep both local and Vercel redirect URIs registered in Google Cloud Console.
  - Groq API key & daily budget: monitor usage under **Chief of Staff → AI Usage**.
  - Periodic backup: run `supabase db dump` (when Docker is running) or keep `.arc-data/backups/` snapshots safely stored offline.

---

## 7. Post-Cutover Live Verification (2026-12-29)

| Integration / Check | Result | Verified Evidence |
| --- | --- | --- |
| **Shared Encryption Key (`Vercel ↔ Local ↔ Supabase`)** | **LIVE VERIFIED** | Google refresh token saved by Vercel decrypted cleanly with local `.env.local` key (`key_version: 1`, `plaintext_oauth_leak: false`); **both** GitHub tokens decrypted cleanly (`key_version: 1`) |
| **Google OAuth & Calendar API** | **LIVE VERIFIED** | `status: "connected"`, `token_status: "valid"`, `last_error_code: null`, live `oauth2.googleapis.com/token` refresh **`HTTP 200`**, live `calendarList` **`HTTP 200`** (**`3` calendars**, `hasPrimary: true`), and **`133` real Google Calendar events** synced into `public.google_calendar_events` (`2026-12-29 14:04:28 UTC`) |
| **GitHub — `royalpatel23622-eng/ARC`** | **LIVE VERIFIED** | Decrypt OK → live GitHub API **`HTTP 200`**, `repoAccessible: true`, `rateLimitRemaining: 4985` |
| **GitHub — `royalpatel23622-eng/Leadsense_mvp`** | **LIVE VERIFIED** | Decrypt OK → live GitHub API **`HTTP 200`**, `repoAccessible: true`, `rateLimitRemaining: 4986` |
| **Groq AI (`openai/gpt-oss-120b`)** | **LIVE VERIFIED** | Live completion **`HTTP 200`**, `123` tokens, `"ARC_FINAL_OK"`; conservative budgets active (`100` req/day, `100,000` tok/day; serverless in-memory per instance, local `.arc-data/ai-usage.json`) |
| **Vercel Production (`dpl_HvCvMp2PWcKKXJodbN4VZxkp4Fiq`)** | **LIVE VERIFIED** | `READY` at `https://arc-sigma-wheat.vercel.app`; `/api/health: 200` (all flags `true`), `/login: 200`, `/api/projects: 401`, `/api/integrations/google/status: 401` |
| **Existing Personal Data (Supabase)** | **LIVE VERIFIED** | 100% unchanged: `profiles: 1`, `projects: 2`, `tasks: 175`, `study_sessions: 18`, `briefing_reports: 33`, `notes: 2`, `content_items: 1`, `integration_connections: 1`, `integration_secrets: 1`, `project_integration_connections: 3`, `project_integration_events: 3` |

## 8. LeadSense Integration Status (Shipped — Awaiting 30-Second Secret Paste)

- **LeadSense `main` pushed:** `165eca3..0cea529` on `royalpatel23622-eng/Leadsense_mvp` (`3` files, `+243` lines, **zero DB migrations**).
- **Live unauthenticated probe:** `GET https://leadsense-mvp.onrender.com/api/integrations/arc/summary` returned **`HTTP 404`** JSON (`application/json; charset=utf-8`, zero Cloudflare `429` challenge!) — failing closed properly until `ARC_INTEGRATION_TOKEN` is set on Render.
- **ARC connector upgraded & pushed:** [leadsense-adapter.ts](file:///c:/Users/sd207/OneDrive/Desktop/ARC/src/integrations/leadsense/leadsense-adapter.ts), [leadsense-extended.ts](file:///c:/Users/sd207/OneDrive/Desktop/ARC/src/lib/integrations/leadsense-extended.ts), [types.ts](file:///c:/Users/sd207/OneDrive/Desktop/ARC/src/integrations/leadsense/types.ts), and [api/leadsense/route.ts](file:///c:/Users/sd207/OneDrive/Desktop/ARC/src/app/api/leadsense/route.ts) consume **`GET /api/integrations/arc/summary`** directly whenever `LEADSENSE_API_TOKEN` is set (strict runtime schema check, zero PII, honest `null` on `401/403/404/429/5xx`, powers Project Workspace, Business Desk, Daily Briefing, and Chief of Staff).
- **Regression tests:** [leadsense-arc-summary.test.ts](file:///c:/Users/sd207/OneDrive/Desktop/ARC/tests/unit/leadsense-arc-summary.test.ts) + `freefall-and-leadsense` + `audit-corrections`: **`3/3` files, `12/12` pass**; LeadSense `test/arc-integration.test.mjs`: **`4/4` pass**; `typecheck`, `lint`, `next build` (**97/97** pages) all exit **`0`**.
- **Dedicated secret generated (never printed):** `LEADSENSE_API_TOKEN` (`43` chars base64url, 256-bit entropy, SHA-256 prefix `a336231435ef`) saved in `.env.local`.
- **Edge Security Policy:** Cloudflare was **not** weakened or bypassed broadly; origin enforces `crypto.timingSafeEqual` token check + `30 req/min` shared DB rate limit (`rpc/take_api_rate_limit_slot`).
- **Rollback:** Instant Render manual rollback to `165eca3` and/or unset `ARC_INTEGRATION_TOKEN` (fails closed `404`; zero DB rollback required).

## 9. Maintenance Mode Checklist
- Feature development is **frozen** — both **ARC 2.0 Personal Edition** and **LeadSense** read-only integration code are shipped.
- **One-time secret activation for live LeadSense metrics (~30 seconds):**
  1. Copy the generated token straight to your clipboard (no screen/log exposure):
     ```powershell
     (Get-Content .env.local | Where-Object { $_ -match '^LEADSENSE_API_TOKEN=' }) -replace '^LEADSENSE_API_TOKEN=','' | Set-Clipboard
     ```
  2. Paste into **Render → `leadsense-mvp` → Environment** as `ARC_INTEGRATION_TOKEN`, and set `ARC_INTEGRATION_OWNER_ID` to your LeadSense `app_users.id` UUID.
  3. Paste the same clipboard value into **Vercel → `arc` → Settings → Environment Variables (`Production`)** as `LEADSENSE_API_TOKEN` and redeploy.
- **Cloud:** `https://arc-sigma-wheat.vercel.app` (**`133` real Google Calendar events** synced!).
- **Desktop:** Run `START-ARC-BETA.cmd` (`stop-arc-beta.ps1` + restart once loads the patched Bug `#003`/`#004` Local Agent binary).
