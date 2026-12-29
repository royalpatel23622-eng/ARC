# ARC 2.0 — Feature Reference (Phases 1–6)

## Phase 1 — Founder Command Center
- Reusable `FounderCommandPanel`, `ProjectHealthBadge`, and `LeadSenseStatusCard`
- Executive Home (`/`) Founder Pulse + upgraded Business Desk (`/business`)
- Deterministic Next-Task Prioritization with rationale & override

## Phase 2 — Project Intelligence Engine
- 6 configurable workspace templates (`saas_startup`, `software_dev`, `content_creation`, `research`, `personal`, `custom`)
- Explainable 6-state Project Health (`needs_attention`, `at_risk`, `no_alerts`, `insufficient_data`, `on_hold`, `completed`)
- Dedicated 14-section `/projects/[id]` workspace (Overview, Roadmap, Engineering, Tasks, Milestones, Analytics, Business Metrics, Finance, Documents, Decisions, Activity, AI Analyst, Integrations, Settings)
- Backward-compatible pagination across `/api/{projects,tasks,notes,contacts,notifications}`

## Phase 3 — Live Project & Business Intelligence
- AES-256-GCM encrypted per-project integration store (`project_integration_connections`)
- Multi-repo read-only GitHub connector (commits, contributors, PR-excluded issues, PRs, branches, releases, Actions runs, ETag `304`, rate limits)
- Authenticated GitHub webhook route (`/api/webhooks/github/[projectId]`) with HMAC-SHA256 `timingSafeEqual` + duplicate delivery rejection
- Optional Vercel, Render, and Supabase health connectors + extended LeadSense adapter
- Evidence-backed weekly project report (`/api/projects/[id]/report`)

## Phase 4 — Intelligent Idea Incubator
- Full lifecycle (`captured → research → validation → evaluation → ready_to_build → converted` + `parked`, `rejected`, `archived`)
- `/ideas` Command Center (List, Kanban Pipeline, Radar Comparison) + `/ideas/[id]` workspace
- 10-factor configurable-weight heuristic evaluation engine + Founder Workload Intelligence advisory
- Idempotent idea-to-project conversion with preview modal
- Universal capture: Quick Capture, `Ctrl+Alt+I`, Command Palette, `"save an idea ..."` AI command, Search, Daily Briefings

## Phase 5 — Intelligent Productivity & Activity Tracking
- Opt-in Windows Local Agent tracker (`local-agent/src/activity-tracker.ts`) using native Win32 APIs (`GetForegroundWindow`, `GetWindowThreadProcessId`, `GetLastInputInfo`, `LogonUI`) — zero screenshots, keystrokes, clipboard, or passwords
- Conservative automatic project detection rules with confidence levels & manual override
- Priority-ordered interval overlap deduplication (`manual > focus_session > study_session > local_agent`) keeping calendar-scheduled & idle time strictly separate
- **Activity & Privacy** tab inside `/progress` (KPIs, Recharts charts, 30-day heatmap, filtered timeline, grounded analyst, CSV report, Privacy & Tracking Settings)
- Project-wise productivity widget inside `/projects/[id]` Analytics tab + `Ctrl+Alt+F` Focus Mode shortcut

## Phase 6 — Proactive AI Chief of Staff (`/chief-of-staff`)
- Unified Context Engine spanning all 15 ARC modules with token budgeting, freshness tags, trust levels, and prompt-injection sanitization
- Proactive Event Intelligence covering 17 event categories with persistent deduplication, urgency ranking, cooldowns, expiration, and disabled-type suppression
- Intelligence Inbox with Accept, Create Linked Task, Snooze, Resolve, Dismiss, and Disable Similar actions
- Capacity-bounded Daily Plan preview preserving fixed Google Calendar commitments (requires explicit approval before rescheduling)
- Automated weekly/monthly Founder Intelligence Reports (JSON, CSV, Markdown) with explicit data sources & missing information
- Guarded visual Workflow Automation Engine (opt-in, dry-run preview, idempotency keys, overlap & recursion-loop guards, bounded retries, Emergency Stop enforcement)
- Dynamic Contextual Work Routines (`Start <Project> work`, `Start study session`, `Prepare Startup Diaries`)
- Cross-entity ARC Memory relationship links + AI Usage Dashboard + shortcuts (`Ctrl+Alt+J` Chief of Staff, `Ctrl+Alt+B` Daily Briefing)
