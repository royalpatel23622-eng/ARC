# ARC — Your Personal Command System

ARC is a private, single-user personal operating system and installable Progressive Web App (PWA) designed mobile-first for the Samsung Galaxy S24 as well as tablet and desktop browsers.

## Features Implemented

### P0 Core Modules
- **Private Single-User Authentication**:
  - **Supabase Auth mode**: Email/password sign-in restricted by `ARC_ALLOWED_EMAIL`, public signups disabled, Row Level Security (`0001_initial_schema.sql`) enforced on every table, and Next.js 16 `proxy.ts` + server-side `requireApiAuth()` guards.
  - **Local Private Mode**: Automatically active when Supabase env vars are omitted in local development, using server-side `.arc-data/arc-store.json` persistence and HMAC-SHA256 `HttpOnly` cookie auth.
- **Home / Command Center (`/`)**: Greeting & current date, Top 3 priorities, today's task list, upcoming deadlines, study target & actual time, project progress summaries, follow-ups & recent contacts, recent notes, daily quote, daily progress calculation, and customizable/reorderable dashboard widgets.
- **Study Center (`/study`)**:
  - Custom & optional JEE Main / JEE Advanced exam countdowns with editable exam dates.
  - Subjects, chapters, and topics with optional PCM presets, status tracking, confidence ratings, and notes.
  - Focus & Pomodoro timer with start/pause/resume/complete/abandon and break reminders (unfinished sessions are excluded from completed study time).
  - Spaced-repetition revision scheduler (configurable intervals, default `1, 3, 7, 14, 30`).
  - Practice questions & Mistake Book with error categorization, retest tracking, and recurring pattern breakdown.
  - Mock test analytics with Recharts score progression, calculated accuracy (when attempted data exists), and weak topics.
  - Flashcards with active recall flip & 7-day study bar chart reports.
- **Plan & Execution (`/plan`)**:
  - Central task manager (priorities, due/start dates, subtasks, recurring tasks, duplicate prevention, daily/week/overdue/calendar/done views, links to projects/goals/subjects).
  - Unlimited project workspaces with list & Kanban views, milestones, decisions log, risks/blockers, document links, and real calculated progress.
  - Goals with linked milestones and tasks.
- **Global Quick Capture**: Accessible on every screen (including offline capture queue with automatic sync on reconnect).
- **Network CRM (`/network`)**: Contact profiles, interaction logging, follow-up reminders, filters, and episode links without duplicating guest data.
- **Knowledge Vault (`/vault`)**: Markdown notes across 11 record types, folders, tags, pinning, and links to projects, contacts, goals, and subjects.

### P1 Modules
- **Content Studio (`/content`)**: Full Startup Diaries pipeline (`Idea → Research → Outreach → Confirmed → Scheduled → Recorded → Editing → Ready → Published`), CRM guest linking, shoot checklist, interview notes, YouTube/shorts notes, manual metrics, and content calendar.
- **Personal Development (`/personal`)**: Non-guilt habit consistency tracker, daily journal, weekly review, and monthly review.
- **Personal & Project Finance (`/finance`)**: Income, expenses, savings transfers, monthly budgets, savings goals, business vs personal tagging, project-wise spending, and Recharts expense breakdown (INR default, configurable currency).
- **Quote Library (`/quotes`)**: Verified starter collection + custom quotes with editable attribution, categories, and favorites.
- **ARC AI Assistant (`/arc`)**: Server-side Groq/OpenAI-compatible provider adapter, grounded retrieval across permitted records, privacy category controls in Settings, explicit confirmation cards before mutating records, and a clear setup state when `GROQ_API_KEY` is absent (no simulated AI responses).
- **Universal Search (`/search`)**, **Settings & JSON/CSV Export & Import (`/settings`)**, and **Installable PWA** (`manifest.webmanifest`, `sw.js`, icons).

## Environment Setup

Copy `.env.example` to `.env.local`:

```bash
cp .env.example .env.local
```

Variables in `.env.example`:
- `NEXT_PUBLIC_SUPABASE_URL` — Your Supabase project URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` or `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` — Your Supabase public anon/publishable key
- `SUPABASE_SERVICE_ROLE_KEY` — Optional server-only service role key
- `ARC_ALLOWED_EMAIL` — Your personal email address (enforces single-user access)
- `ARC_LOCAL_PASSWORD` — Optional passphrase override for Local Private Mode
- `ARC_SESSION_SECRET` — Optional HMAC secret for Local Private Mode session cookies
- `GROQ_API_KEY` — Server-side API key for ARC AI Assistant
- `ARC_AI_BASE_URL` — Defaults to `https://api.groq.com/openai/v1`
- `ARC_AI_MODEL` — Defaults to `openai/gpt-oss-120b`
- `NEXT_PUBLIC_VAPID_PUBLIC_KEY` — Public VAPID key for Web Push browser subscriptions
- `VAPID_PRIVATE_KEY` — Server-only private VAPID key (never expose to client)
- `VAPID_SUBJECT` — `mailto:you@example.com` or `https://your-domain` VAPID contact URI
- `ARC_CRON_SECRET` — Server-only secret (minimum 24 characters) authenticating `/api/cron/briefings`

## Supabase Database Setup

1. Create a new Supabase project.
2. Disable public sign-ups in **Authentication → Providers → Email** (turn off "Allow new users to sign up") and create your single private user in **Authentication → Users**.
3. Run the SQL migrations in `supabase/migrations/` in order (`0001_initial_schema.sql` through `0017_chief_of_staff.sql`) in the Supabase SQL Editor (or via Supabase CLI `supabase db push`).
   - `0001_initial_schema.sql` — core domain, study, finance, CRM, notes, quotes, and AI tables with RLS
   - `0002_quotes_categories.sql` — quote category refinement
   - `0003_authenticated_grants.sql` — explicit least-privilege `authenticated` DML grants
   - `0004_google_integrations.sql` — `integration_connections`, encrypted secrets, and atomic OAuth nonces
   - `0005_google_calendar_sync.sql` — Google Calendar mirrors and audit logs
   - `0006_push_and_briefings.sql` — Web Push subscriptions, notification preferences, briefings, and delivery logs
   - `0007_push_rate_limits.sql` — atomic DB rate limiting RPC
   - `0008_arc_os_core.sql` — ARC OS agent tasks, events, approvals, devices, preferences, memories, and skill registry
   - `0009_ai_confirmation_claim.sql` — atomic AI action confirmation claim
   - `0010_server_only_integration_connections.sql` — server-only restriction for integration connections
   - `0011_planner_task_times.sql` — task `start_time`, `end_time`, `plan_id`, `plan_item_key`
   - `0012_fix_integration_grants.sql` — `service_role` grant fix for integration tables
   - `0013_project_workspace_config.sql` — optional per-project `workspace_template`, `enabled_sections`, `objectives`, and `repo_url`
   - `0014_project_integrations.sql` — server-only encrypted `project_integration_connections` and `project_integration_events`
   - `0015_idea_incubator.sql` — owner-RLS `startup_ideas` table with stage/updated indexes
   - `0016_productivity_activity.sql` — optional owner-RLS `activity_events` and `activity_tracking_settings` (tracking disabled by default, local-only mode on by default)
   - `0017_chief_of_staff.sql` — owner-RLS `intelligence_insights`, `workflow_runs`, and `chief_of_staff_settings`
4. Set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (or `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`), and `ARC_ALLOWED_EMAIL` in `.env.local`.

## Phase 3.3 — Web Push & Scheduled Daily Briefings Setup

1. Generate VAPID keys once locally and add them to `.env.local` and Vercel Environment Variables:
   ```bash
   npx web-push generate-vapid-keys
   ```
   Set `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT=mailto:your-email@example.com`.
2. Generate `ARC_CRON_SECRET`:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
3. Run `supabase/migrations/0006_push_and_briefings.sql` and `supabase/migrations/0007_push_rate_limits.sql` in the Supabase SQL Editor.
4. For server-side scheduled Morning (07:00 IST) & Nightly (21:00 IST) push triggers, review and run `supabase/cron_setup.sql` in the Supabase SQL Editor (`pg_cron` + `pg_net` + Supabase Vault calling `/api/cron/briefings`), replacing the placeholder Vercel URL and `ARC_CRON_SECRET`.
5. Open **Settings → Web Push & Daily Briefing Alerts** in ARC (desktop or installed Android Galaxy S24 PWA) and click **Enable Push on This Device**, then click **Send Test Notification**.

## Running Locally

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Windows Local Agent & Freefall Desktop Vision

For local Windows desktop observation and guarded automation (`/agent` Desktop Agent Control Panel):

1. Ensure [Ollama](https://ollama.com) is running locally on `127.0.0.1:11434` with `qwen3.5:4b` pulled (`ollama pull qwen3.5:4b`). Keep `GROQ_API_KEY` for ARC's conversational/text intelligence; screenshots are never routed to cloud models.
2. Set `ARC_LOCAL_AGENT_TOKEN` in `.env.local` (shared by both Next.js and `local-agent`), plus optional Freefall overrides from `.env.example` (`ARC_FREEFALL_DEFAULT_MODE=dry-run`, `ARC_OLLAMA_VISION_TIMEOUT_MS=150000`).
3. Build and run the Windows Local Agent inside your interactive desktop session:
   ```powershell
   cd local-agent
   npm.cmd run build
   node dist/index.js
   ```
4. Open `/agent` and use **Desktop Agent Control Panel** (`Connect`, `Test Connection`, `Describe My Screen`, or `Stop Active Task`). See `FREEFALL_INTEGRATION.md` and `WINDOWS_LOCAL_AGENT.md` for architecture, safety gates, and Windows session requirements.

## Verification Commands

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

## Deploying to Vercel

1. Push this repository to a private GitHub repository.
2. Import the project in Vercel.
3. Add all environment variables from `.env.example` in Vercel Project Settings (keep `GROQ_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY` server-only).
4. Deploy. Vercel builds Next.js 16 App Router cleanly with zero additional microservices.
