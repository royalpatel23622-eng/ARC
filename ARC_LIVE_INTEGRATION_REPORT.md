# ARC 2.0 — Live Integration & Personal Beta Report

**Date:** 2026-12-28 (IST)  
**Environment:** Windows 11 local runtime (`http://127.0.0.1:3000`, `PID 10404`) + Windows Local Agent (`http://127.0.0.1:47821`, `PID 24588`) + Supabase Production (`fyoxskaxvtmcodzhkgdq`, Postgres `17.12.0.002`)  
**Total Additional Cost:** **`$0.00 / month`** (zero paid APIs, subscriptions, or infrastructure activated)  
**Security Guarantee:** Zero credentials, tokens, or encryption keys are recorded in this report. `Leadsense_mvp` Supabase database (`xdbywdvcfzodfsznmuoz`) was **never modified**.

---

## 1. Live Integration Status Dashboard

| Integration | Classification | Last Successful Sync | Verified Live Capabilities | Missing / Limitations |
|---|---|---|---|---|
| **Supabase (`fyoxskaxvtmcodzhkgdq`)** | **Live verified** | `2026-12-28 10:25 IST` | Service role `sb_secret_*` auth (`HTTP 200`), all migrations **`0001`–`0017`** applied (including `0012` grants), `verify-rls-boundaries.sql` `EXIT=0`, `project_integration_connections` denies `anon`/`authenticated` (`401/42501`), recoverable schema+data SQL backup verified under `.arc-data/backups/` | Existing data 100% preserved: `profiles: 1`, `projects: 2`, `tasks: 174`, `study_sessions: 18`, `notes: 2`, `briefing_reports: 31`, `integration_connections: 1`. `webhook_deliveries` dedupe remains local JSON (no table in `0014`). |
| **GitHub — `royalpatel23622-eng/ARC`** | **Live verified** | `2026-12-28T05:06:10Z` | Read-only fine-grained PAT encrypted (AES-256-GCM + AAD) in `project_integration_connections`; `15` commits, `1` contributor, `2` branches, `0` open issues/PRs/releases/runs, rate limit `4987/5000`, `plaintextLeak: false` | Optional HTTPS webhook requires public deployment. |
| **GitHub — `royalpatel23622-eng/Leadsense_mvp`** | **Live verified** | `2026-12-28T05:06:11Z` | Encrypted in `project_integration_connections`; `15` commits, `1` contributor, `2` branches, **`20` Actions runs (`5` failed)**, **`3` deduped `failed_build` events** stored in `project_integration_events`, rate limit `4983/5000`, `plaintextLeak: false` | Suggested remediation tasks ready inside `/projects/1e58c786-2596-4b4a-98bc-944c35c65834`. |
| **LeadSense API (`https://leadsense-mvp.onrender.com`)** | **Disconnected / Unavailable** | `2026-12-28T05:10:55Z` (attempt) | Read-only route audit completed (`server.mjs`, `lib/sales.mjs`, `lib/opportunities.mjs`); `LEADSENSE_API_URL` saved; all metrics strictly `null` (never fabricated `0`s) | Render edge returns **`HTTP 429` Cloudflare anti-bot challenge**. Backend uses **cookie-only auth** (`leadsense_at`/`rt`), not Bearer API tokens. `/api/opportunities` is `/api/opportunities/runs`; `/api/website-intelligence` is `POST`-only. Requires approved read-only integration endpoint on LeadSense. |
| **Google Calendar & Gmail OAuth** | **Configured but unverified (deferred safely)** | `2026-12-23T17:39:51Z` *(prior Vercel sync)* | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` saved & valid; `/api/health` reports `googleOAuthConfigured: true`; existing row `ansh207065@gmail.com` preserved untouched (`calendar_enabled: true`, `gmail_enabled: true`) | Deferred to avoid re-encrypting the shared `integration_connections` row with a different local `ARC_INTEGRATION_ENCRYPTION_KEY` than Vercel. See §4 rotation plan. |
| **AI Provider — Groq (`openai/gpt-oss-120b`)** | **Live verified** | `2026-12-28 11:02 IST` | Direct live completion `HTTP 200` (`536 ms`, `124` tokens, exact match `ARC_OK`); free-tier headers `99` req / `7,640` tok remaining; conservative daily budgets set in `.env.local` (`ARC_AI_DAILY_REQUEST_LIMIT=100`, `ARC_AI_DAILY_TOKEN_LIMIT=100000`); paid providers disabled (`OPENAI`, `ANTHROPIC`, `GEMINI` unset) | Automated budget-gate regression verified (`429` JSON + deterministic fallback on `briefings/ask`). Local `.arc-data/ai-usage.json` persistence is durable locally; serverless falls back to per-instance memory. |
| **Windows Local Agent (`127.0.0.1:47821`)** | **Live verified** | `2026-12-28 11:03 IST` | Paired via `ARC_LOCAL_AGENT_TOKEN` (`9523d0c6e85d`), owner UUID + device `acer-laptop-main` bound; `no token → 401`, `missing owner → 403`, `wrong user → 403`, `wrong device → 403`; **`trackingEnabled: false`**, **`localOnly: true`**, all 9 sensitive apps excluded; Orb `listening→sleeping` `200/200`; Emergency Stop persisted marker + blocked `/speech` (`403`), `/wake/configure` (`409`), `/activity/configure` (`409`) + reset cleanly. **RAM: `81.57 MB` · CPU: `0.922s`.** | `freefallInstalled: false` (desktop UI automation inactive until Freefall is installed). Interactive VS Code / Premiere Pro activity tracking & voice microphone test require user opt-in in desktop session. |
| **Optional: Vercel / Render / Web Push / Cron** | **Awaiting credentials** | — | Not configured or altered | Zero paid infrastructure provisioned. |

---

## 2. Live Workflow Verification vs. Automated-Test Verification

| Workflow | Classification | Evidence |
|---|---|---|
| **Supabase backup & `0013`–`0017` upgrade** | **Live verified** | `arc-prod-20261228-101514-schema.sql` (`124,435` B) + `data.sql` (`692,995` B, `55/55` tables) + Postgres `17.11` restore dry-run + live apply + `verify-rls-boundaries.sql` `EXIT=0` + row-count match |
| **Project Development (GitHub → Alerts)** | **Live verified (API/DB)** | Both repos live-synced; `3` `failed_build` events inserted into `project_integration_events` for LeadSense. Browser UI click-through (`alert → task → focus → report`) ready once signed in. |
| **LeadSense Monitoring** | **Blocked / Honestly Unavailable** | Live probe stopped on HTTP `429` anti-bot challenge; auth mismatch documented; `null` metrics displayed instead of fake `0`s. |
| **Idea Incubator & Daily Planning** | **Automated-test verified** | Covered by `audit-corrections.test.ts` (concurrent conversion + rollback) & `beta-safety-patch.test.ts` (approval gates); authenticated browser click-through ready during beta. |
| **AI Completion & Paid-Provider Prohibition** | **Live verified** | Groq `openai/gpt-oss-120b` answered live in `536 ms`; `paidProvidersConfigured: false`; budgets enforced (`100` req / `100,000` tok/day). |
| **Privacy, Pairing Isolation & Emergency Stop** | **Live verified** | Live `401`/`403` isolation tests, `trackingEnabled: false` default, sensitive exclusions, Emergency Stop marker & endpoint blocks verified on `127.0.0.1:47821`. |
| **Interactive VS Code / Premiere Pro / Voice / Orb UI** | **Partially live-tested** | Orb state API verified (`200/200`); foreground tracking stays OFF by default until you explicitly enable it in **Progress → Productivity → Privacy & Settings**. |

---

## 3. Recoverable Backup & Integrity Record

Stored strictly outside Git (verified ignored by `.gitignore:39:/.arc-data`):
- `.arc-data/backups/arc-prod-20261228-101514-schema.sql` — `124,435` bytes · SHA-256 `B0C54015E46666B9F6A76018974972C02EC3D728AFEAB86DF1D435FEA6B34418`
- `.arc-data/backups/arc-prod-20261228-101514-data.sql` — `692,995` bytes · `55/55` public `COPY` tables · SHA-256 `3841A74A3A2FAF20BF7854E2D61F3DD6E6986DE81E0CFEAC80B9819DE5F19D04`

---

## 4. Safe Encryption-Key Rotation & Google Calendar Reauthorization Plan (Future ARC 2.0 Deploy)

When you are ready to deploy ARC 2.0 to Vercel (do **not** do this until you choose to cut over):
1. **Pick one shared key:** Copy your **local** `ARC_INTEGRATION_ENCRYPTION_KEY` (already protecting your 2 live GitHub connections) — or generate a brand-new 32-byte key — and save it in **Vercel → Project Settings → Environment Variables** (`Production` + `Preview`).
2. **Ensure Vercel also has:** `SUPABASE_SERVICE_ROLE_KEY` (ARC's `sb_secret_*`), `ARC_AI_DAILY_REQUEST_LIMIT=100`, `ARC_AI_DAILY_TOKEN_LIMIT=100000`, `LEADSENSE_API_URL=https://leadsense-mvp.onrender.com`, and `GOOGLE_REDIRECT_URI=https://<your-vercel-domain>/api/integrations/google/callback` (registered in Google Cloud Console).
3. **Redeploy ARC 2.0** on Vercel so both local and Vercel run with the exact same `ARC_INTEGRATION_ENCRYPTION_KEY`.
4. **Reauthorize Google Calendar once:** Sign into ARC → **Settings → Connected Apps → Reconnect Google**, approve consent (minimum Calendar/Gmail read-only scopes), and click **Sync** in `/calendar`. This re-encrypts your single `integration_connections` row cleanly under the shared key so both local and Vercel decrypt seamlessly.
5. **If you rotate the key later:** Set `ARC_INTEGRATION_PREVIOUS_KEYS='{"1":"<old-key>"}'` and bump `ARC_INTEGRATION_ENCRYPTION_KEY_VERSION=2` so existing rows stay decryptable during rotation (supported natively by `token-crypto.ts`).

---

## 5. Free-Tier Limits & Conservative Daily Budgets

| Service | Configured Limit | Free-Tier Constraint |
|---|---|---|
| **Groq (`openai/gpt-oss-120b`)** | `100` req/day · `100,000` tok/day per user | Free tier rate-limited (`~99` req / `7,640` TPM burst observed); deterministic offline fallback activates automatically on `429` or outage |
| **GitHub API (fine-grained read-only)** | Sync interval `30m` | `5,000` req/hour (`4983` remaining after both repo syncs) |
| **Supabase Free Tier** | Shared ARC project `fyoxskaxvtmcodzhkgdq` | Postgres `17.12`, RLS enforced on all tables |
| **Windows Local Agent** | `localOnly: true`, `trackingEnabled: false` | Local RAM ~`81.6 MB`, CPU `< 1s` idle; zero cloud upload unless explicitly opted in |

---

## 6. Seven-Day Personal Beta Instructions

1. **Daily startup:** Keep ARC running at **`http://127.0.0.1:3000`** (`npm.cmd run start`) and the Windows Local Agent running (`node local-agent/dist/index.js`).
2. **Sign in** at **`http://127.0.0.1:3000/login`** as `ansh207065@gmail.com`.
3. **Inspect live GitHub intelligence:**
   - ARC workspace: `http://127.0.0.1:3000/projects/50b64c31-6d08-437a-9b9e-dfd2a95f7a73`
   - LeadSense workspace: `http://127.0.0.1:3000/projects/1e58c786-2596-4b4a-98bc-944c35c65834` (review the `3` live `failed_build` alerts!).
4. **Test AI & budgets:** Use ARC AI Chat, Project Analyst, Idea Analyst, Productivity Analyst, and Chief of Staff (`Ctrl+Alt+J` / `/chief-of-staff`). Monitor daily usage under **Chief of Staff → AI Usage & Settings**.
5. **Opt in to activity tracking (optional, only when ready):** Open **Progress → Productivity → Privacy & Settings**, double-check excluded apps/categories, keep **`sync_aggregates_only`** ON, and toggle tracking ON. Use VS Code or Premiere Pro briefly, then click **Sync Local Agent**.
6. **Test Emergency Stop & pause:** Use the Emergency Stop control in `/settings/agent` or `/chief-of-staff` whenever you want instant halt of tracking, workflows, voice, and agent endpoints.
7. **After 7 days:** Review friction points, decide whether to add a dedicated read-only endpoint in LeadSense, and execute the §4 key-alignment cutover to re-enable live Google Calendar sync across both local and Vercel.
