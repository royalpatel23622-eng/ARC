# ARC 2.0 — Deployment & Setup Guide

> **Note:** No production database changes, commits, pushes, or deployments are executed automatically. Follow these steps when you are ready to promote ARC 2.0.

## 1. Apply Additive Supabase Migrations (In Order)
Run `supabase/migrations/0001_initial_schema.sql` through `0017_chief_of_staff.sql` via the Supabase SQL Editor or `supabase db push`.

New ARC 2.0 migrations (all strictly additive & RLS-audited):
- `0013_project_workspace_config.sql` — optional per-project template, enabled sections, objectives, repo URL
- `0014_project_integrations.sql` — server-only encrypted `project_integration_connections` + owner-RLS `project_integration_events`
- `0015_idea_incubator.sql` — owner-RLS `startup_ideas`
- `0016_productivity_activity.sql` — owner-RLS `activity_events` & `activity_tracking_settings` (default disabled, local-only)
- `0017_chief_of_staff.sql` — owner-RLS `intelligence_insights`, `workflow_runs`, `chief_of_staff_settings`

## 2. Environment Variables
### Required Core
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` (or `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`)
- `ARC_ALLOWED_EMAIL`

### Optional Zero-Cost AI & Integrations
- `GROQ_API_KEY` — fast cloud LLM routing (free tier)
- `OLLAMA_BASE_URL` — local/private LLM endpoint (`http://127.0.0.1:11434`)
- `ARC_INTEGRATION_ENCRYPTION_KEY` — 32-byte hex or base64 key for encrypting per-project GitHub/infra tokens
- `LEADSENSE_API_URL` / `LEADSENSE_API_TOKEN` — optional read-only LeadSense backend
- `ARC_LOCAL_AGENT_TOKEN` — shared bearer secret pairing Next.js with `local-agent`
- `NEXT_PUBLIC_VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` / `ARC_CRON_SECRET` — Web Push & scheduled briefings

## 3. Windows Local Agent (Optional Desktop Companion)
```powershell
cd local-agent
npm.cmd install
npm.cmd run build
node dist/index.js
```
Activity tracking remains **OFF** and **local-only** until you explicitly enable it in **Progress → Activity & Privacy**.

## 4. Verification Before Deploying
```powershell
npm.cmd run typecheck
npm.cmd --prefix local-agent run typecheck
npm.cmd --prefix local-agent run build
npm.cmd run lint
npm.cmd test
npm.cmd run build
```

## 5. Keyboard Shortcuts
- `Ctrl+K` / `Cmd+K`: Command Palette & Universal Search
- `Alt+N`: Quick Capture
- `Ctrl+Alt+Y`: Content Studio (Startup Diaries)
- `Ctrl+Alt+I`: Idea Incubator
- `Ctrl+Alt+F`: Focus Mode
- `Ctrl+Alt+J`: Chief of Staff / Intelligence Inbox
- `Ctrl+Alt+B`: Daily Briefing
