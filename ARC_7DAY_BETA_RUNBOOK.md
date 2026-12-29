# ARC 2.0 — 7-Day Local Personal Beta Runbook & Cutover Plan

**Start Date:** 2026-12-28 (IST)  
**Production Safety:** Existing Vercel production deployment and `Leadsense_mvp` database remain **100% unchanged** during this 7-day beta. Feature development is **frozen** (bug fixes only). Zero paid services enabled.

---

## 1. One-Command Launch, Stop & Health Monitoring

- **Double-click shortcut:** [START-ARC-BETA.cmd](file:///c:/Users/sd207/OneDrive/Desktop/ARC/START-ARC-BETA.cmd) (launches both services idempotently, verifies health, opens `http://127.0.0.1:3000`).
- **PowerShell commands:**
  ```powershell
  # Start ARC (3000) + Windows Local Agent (47821) + health check
  powershell -ExecutionPolicy Bypass -File scripts\start-arc-beta.ps1 -OpenBrowser

  # Rebuild + restart after a bug fix
  powershell -ExecutionPolicy Bypass -File scripts\start-arc-beta.ps1 -Rebuild -OpenBrowser

  # Check runtime latency, RAM, AI budget usage & error log size (logs to .arc-data\logs\beta-monitor.log)
  powershell -ExecutionPolicy Bypass -File scripts\check-arc-beta-health.ps1

  # Stop both beta processes cleanly
  powershell -ExecutionPolicy Bypass -File scripts\stop-arc-beta.ps1
  ```
- **Optional Desktop Shortcut (one-liner):**
  ```powershell
  $ws = New-Object -ComObject WScript.Shell; $sc = $ws.CreateShortcut("$env:USERPROFILE\Desktop\ARC 2.0 Beta.lnk"); $sc.TargetPath = "C:\Users\sd207\OneDrive\Desktop\ARC\START-ARC-BETA.cmd"; $sc.WorkingDirectory = "C:\Users\sd207\OneDrive\Desktop\ARC"; $sc.Save()
  ```
- **Logs & PIDs** (strictly gitignored under `.arc-data/`): `arc-server.out.log`, `arc-server.err.log`, `local-agent.out.log`, `local-agent.err.log`, `beta-monitor.log`, `beta-pids.json`.

---

## 2. Simple Daily Testing Checklist (Days 1–7)

Run `check-arc-beta-health.ps1` once each evening and log any friction/bugs under §3.

| Day | Focus Area | Concrete Checks | Pass Criteria |
|---|---|---|---|
| **Day 1** | Core Stability & Auth | Launch via `START-ARC-BETA.cmd`; sign in as `ansh207065@gmail.com`; test Today dashboard, navigation tabs, theme switch, logout & sign-in again | Zero console/5xx errors; logout handles cleanly; `ARC` + `Agent` `< 150 MB` RAM combined |
| **Day 2** | Study Lab & Focus Dock | Run Focus/Pomodoro session (start → pause → resume → complete & log); verify Study To-Do expand/collapse, Calendar events, and Daily Goal counter | Accurate timestamp recovery across reload; zero duplicate session logs |
| **Day 3** | Tasks, Projects & GitHub | Open `/projects/50b64c31-6d08-437a-9b9e-dfd2a95f7a73` (`ARC`) and `/projects/1e58c786-2596-4b4a-98bc-944c35c65834` (`LeadSense`); inspect commits, Actions runs, and the `3` `failed_build` alerts; create 1 linked task & complete it | Alerts link cleanly without duplicates; project health updates explainably |
| **Day 4** | AI Analysts & Budgets | Use ARC AI Chat (streaming + normal), Project Analyst, Idea Analyst, Productivity Analyst, Briefings Ask; check **Chief of Staff → AI Usage & Settings** | Responses stay grounded; daily usage stays well under `100` req / `100,000` tok; zero paid fallback calls |
| **Day 5** | Idea Incubator & Content | Quick Capture 1 startup idea → score & add 1 experiment → preview project conversion (cancel or convert only if real); test Content Studio pipeline & keyboard shortcut `Ctrl+Alt+Y` | Zero orphan records; `startup_ideas` persists across server restart |
| **Day 6** | Productivity, Orb & Voice *(Opt-In)* | Open **Progress → Productivity → Privacy & Settings**; confirm sensitive apps excluded & **`sync_aggregates_only` ON**; opt in briefly during VS Code / Premiere Pro → click **Sync Local Agent**; test Orb + pause/resume | Measured durations only (no sync-interval inflation); re-sync skips duplicates; sensitive apps never captured |
| **Day 7** | Chief of Staff, Privacy & Emergency Stop | Review Intelligence Inbox & Daily Plan (**Apply Plan (Approve)**); trigger **Emergency Stop** → restart both services → confirm workflows/tracking/voice stay halted → reset Emergency Stop; run `check-arc-beta-health.ps1` | Emergency Stop persists across restart; 7-day `beta-monitor.log` shows zero crashes or memory leaks |

---

## 3. Beta Bug Log (Fill During Days 1–7)

| Date | Route / Feature | Severity | Repro Steps | Fix Verified? |
|---|---|---|---|---|
| _YYYY-MM-DD_ | _e.g. `/study`_ | _Low / Med / High_ | _..._ | _Yes / No_ |

> **Freeze rule:** Fix bugs, data-accuracy issues, or security defects only. Defer new feature ideas until after the 7-day beta passes.

---

## 4. Secure Google Calendar Encryption-Key Alignment & Reauthorization Plan

Because your deployed Vercel app and local ARC share Supabase project `fyoxskaxvtmcodzhkgdq`, they must share the **same** `ARC_INTEGRATION_ENCRYPTION_KEY` before Google Calendar OAuth is re-run:

1. **Pre-cutover backup:** Run `supabase db dump` (schema + data) to `.arc-data/backups/` right before touching Vercel env vars.
2. **Adopt one canonical key (zero-loss rotation):**
   - Choose your local 32-byte base64 `ARC_INTEGRATION_ENCRYPTION_KEY` (already protecting your 2 live GitHub connections).
   - Add it to **Vercel → Project Settings → Environment Variables** (`Production` + `Preview`), alongside `ARC_INTEGRATION_ENCRYPTION_KEY_VERSION=1`.
   - *(Note: if you ever rotate away from that key later, set `ARC_INTEGRATION_PREVIOUS_KEYS='{"1":"<old-key>"}'` and bump `ARC_INTEGRATION_ENCRYPTION_KEY_VERSION=2` — supported natively by [token-crypto.ts](file:///c:/Users/sd207/OneDrive/Desktop/ARC/src/lib/integrations/token-crypto.ts).)*
3. **Register production callback URI:** Verify `GOOGLE_REDIRECT_URI=https://<your-vercel-domain>/api/integrations/google/callback` is saved on Vercel and listed under **Google Cloud Console → Authorized redirect URIs**.
4. **Deploy Preview first (§6), then Production:** Only after preview passes.
5. **Reauthorize Google ONCE:** Sign in → **Settings → Connected Apps → Reconnect Google**, grant Calendar/Gmail read-only scopes, and click **Sync** on `/calendar`. Both Vercel and local ARC will immediately share the newly encrypted `integration_connections` row seamlessly.
6. **Verify rollback readiness:** If decryption fails, restore `integration_connections` from the pre-cutover backup or re-connect cleanly.

---

## 5. Secure Architecture: Accessing Windows Local Agent from Deployed ARC

**Hard rule: NEVER port-forward `127.0.0.1:47821` directly to the public internet.**

Recommended **zero-cost** options (pick one after the 7-day beta):

| Option | How It Works | Cost | Security Profile |
|---|---|---|---|
| **Option A — Local-Only (Recommended for Beta)** | Web dashboard runs on Vercel for mobile/study/tasks/GitHub; Local Agent stays strictly on `127.0.0.1:47821` for desktop tasks/tracking/orb when using local ARC | `$0` | Highest security — zero inbound attack surface |
| **Option B — Cloudflare Tunnel + Zero Trust Access** | Run `cloudflared` outbound-only tunnel on laptop forwarding to `http://127.0.0.1:47821`, gated behind Cloudflare Access **Service Token** (`CF-Access-Client-Id` / `CF-Access-Client-Secret`) + TLS | `$0` (free tier) | Strong — no open router ports; two layers of auth (CF Access + ARC pairing token + `X-ARC-User-Id` + `X-ARC-Device-Id`) |
| **Option C — Tailscale Private Mesh** | Laptop joins private tailnet (no public Funnel!); remote server calls only via encrypted WireGuard IP with ACL restricting port `47821` | `$0` (personal tier) | Strongest for self-hosted ARC; note Vercel serverless cannot join a private tailnet directly |

**Required safeguards if enabling Option B:**
- Keep `ARC_LOCAL_AGENT_TOKEN` (32+ bytes), `ARC_LOCAL_AGENT_OWNER_ID`, `ARC_LOCAL_AGENT_DEVICE_ID`, and `ARC_ALLOWED_ORIGINS=https://<your-vercel-domain>` strictly enforced.
- Keep `Emergency Stop` reachable locally even if internet drops.
- Keep activity tracking `localOnly: true` / `sync_aggregates_only: true` by default; never upload keystrokes, clipboard, or screenshots.

---

## 6. Isolated Preview Deployment, Production Env Checklist, Backup & Rollback

### A. Isolated Vercel Preview (Before Replacing Production)
1. Push your beta-verified branch to a **non-production branch** (e.g., `arc-v2-beta`) — do **NOT** push to `master` until ready.
2. Vercel automatically creates an **isolated Preview URL** (`https://arc-...vercel.app`) without affecting the live production alias.
3. Verify Preview with **read-only checks first** (`/api/health`, login, GitHub repo views, Chief of Staff, AI budgets). *Do NOT reconnect Google Calendar from Preview until §4 key alignment is planned.*

### B. Required Production Env Var Names (Values Entered Only in Vercel UI)
- **Database & Auth:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ARC_ALLOWED_EMAIL`, `NEXT_PUBLIC_APP_URL`
- **Encryption & Security:** `ARC_INTEGRATION_ENCRYPTION_KEY`, `ARC_INTEGRATION_ENCRYPTION_KEY_VERSION` (`1`), `CRON_SECRET`
- **AI & Budgets (Free Tier):** `GROQ_API_KEY`, `ARC_AI_MODEL` (`openai/gpt-oss-120b`), `ARC_AI_BASE_URL` (`https://api.groq.com/openai/v1`), `ARC_AI_DAILY_REQUEST_LIMIT` (`100`), `ARC_AI_DAILY_TOKEN_LIMIT` (`100000`)
- **Integrations:** `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `LEADSENSE_API_URL` (`https://leadsense-mvp.onrender.com`), optional `GITHUB_TOKEN` (per-project encrypted PATs already stored in Supabase)
- **Local Agent (only if using Tunnel Option B):** `ARC_LOCAL_AGENT_TOKEN`, `ARC_LOCAL_AGENT_OWNER_ID`, `ARC_LOCAL_AGENT_DEVICE_ID`
- **Leave UNSET (zero paid services):** `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`

### C. Pre-Deploy Backup & 3-Minute Rollback Procedure
1. **Backup:** Run `npx supabase db dump --remote -f .arc-data/backups/pre-v2-schema.sql` and `--data-only --use-copy -f .arc-data/backups/pre-v2-data.sql` before any production cutover.
2. **Record current Vercel Production Deployment ID** from **Vercel → Deployments** (keep rollback pointer handy).
3. **Instant rollback (code):** Vercel → **Deployments → previous healthy deployment → Promote to Production / Instant Rollback** (~15 seconds, zero DB loss since migrations `0013`–`0017` are strictly additive).
4. **DB rollback (only if ever corrupted):** Restore from `.arc-data/backups/pre-v2-*.sql` into a fresh staging branch first, verify row counts, then restore.

---

## 7. Post-Beta Production Gate (Do NOT Deploy Until All Pass)

After Day 7 passes with zero unresolved High/Critical bugs:
1. Run full suite: `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd test`, `npm.cmd run build`, `npm.cmd --prefix local-agent run typecheck`, `npm.cmd --prefix local-agent run build`.
2. Review `.arc-data/logs/beta-monitor.log` (latency, RAM stability, AI usage, zero unhandled crashes).
3. Re-run `scripts/verify-rls-boundaries.sql` against ARC Supabase.
4. **Request explicit user approval** before merging to `master`, updating Vercel env vars, or promoting to production.
