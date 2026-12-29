# ARC 2.0 Personal Edition — Production Readiness & Cutover Report

**Date:** 2026-12-29 (IST)  
**Target Production Project:** Vercel **`arc`** (`prj_mNW9AA4lwNBsylwLJ5VGroHuIhT0`)  
**Production Domain:** `https://arc-sigma-wheat.vercel.app`  
**Current Live Rollback Deployment:** `dpl_FsXgUMf1sQYbH72ootLJXKrpP5C3` (`master` @ `8804edf`)  
**Git Remote:** `https://github.com/royalpatel23622-eng/ARC.git` (branch `master`)  
**Supabase Production:** `fyoxskaxvtmcodzhkgdq` (migrations `0001`–`0017` applied)  
**Additional Recurring Cost:** **`₹0 / month`** (`$0.00` — zero paid providers or infrastructure added)

> **Status:** All engineering checks, security audits, backups, and documentation are **complete and PASSING**. Three consequential actions remain **paused pending your explicit approval**: (1) updating Vercel production `ARC_INTEGRATION_ENCRYPTION_KEY` + Google Calendar reauthorization, (2) committing/pushing `master` and deploying ARC 2.0 to Vercel production, and (3) optional LeadSense backend read-only endpoint addition.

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
| Clean review archive (`arc-v2-clean-review.zip`) | **PASS** | `2.50 MB`, `509` entries, `FORBIDDEN_COUNT=0` (zero secrets, DBs, logs, or models) |
| `.gitignore` hardening | **PASS** | Added `/arc-v2-clean-review.zip`, `/output/`, and `/supabase/.temp/` so private artifacts can never be committed |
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

## 7. Remaining Explicit Approvals Requested

Please reply approving whichever of these you want me to execute next:

1. **Approve ARC 2.0 Git Commit, Push & Vercel Production Cutover** — I will commit the audited changes on `master` (zero secrets/backups/ZIPs), add the 4 missing Vercel env vars, **update Vercel's `ARC_INTEGRATION_ENCRYPTION_KEY` to match your local key** (so both GitHub connections work immediately on Vercel), deploy to `https://arc-sigma-wheat.vercel.app`, and verify production live. *(You will then click **Reconnect Google** once to re-encrypt Calendar/Gmail under the shared key.)*
2. **Approve LeadSense Backend Endpoint Addition (Optional)** — Say yes if you want me to add the read-only `GET /api/integrations/arc/summary` endpoint to `Leadsense_mvp` in a branch for review before deploying LeadSense.
