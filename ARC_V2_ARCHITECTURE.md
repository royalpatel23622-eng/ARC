# ARC 2.0 — System Architecture

## Overview
ARC 2.0 is a unified Founder Operating System built incrementally on **Next.js 16.5.1 (Turbopack, Cache Components, Partial Prefetching)**, **React 19.3.1**, **TypeScript 5**, **Tailwind 4.3.3**, **Supabase (Postgres + RLS)** with dual **LocalRepository** crash-safe JSON storage, and an optional **Windows Local Agent** (`local-agent/`).

```
┌──────────────────────────────────────────────────────────────────────┐
│                         ARC Web UI (Next.js App Router)              │
│  Today (/) · Study (/study) · Calendar (/calendar) · Plan (/plan)   │
│  Briefings · Content Studio · Ideas (/ideas) · Projects (/projects) │
│  Progress (/progress) · Chief of Staff (/chief-of-staff) · Settings │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ Authenticated Route Handlers (requireApiAuth)
┌───────────────────────────────▼──────────────────────────────────────┐
│                        ARC Core & Intelligence Layer                 │
│  Orchestrator · Event Bus · Guard (L0–L5) · Model Router (Groq/Ollama)│
│  Unified Context Engine (15 sources, token-budgeted, sanitized)      │
│  Proactive Event Intelligence · Daily Planner · Workflow Engine      │
│  Project Intelligence · Idea Incubator · Productivity Intelligence   │
└──────────────┬───────────────────────────────────────┬───────────────┘
               │ ArcRepository                         │ Loopback HTTP + Bearer
┌──────────────▼──────────────────┐     ┌──────────────▼───────────────┐
│  Supabase Postgres (RLS 0001–17)│     │  Windows Local Agent         │
│  OR LocalRepository (.bak safe) │     │  (127.0.0.1:47821)           │
└─────────────────────────────────┘     │  Win32 Probe (opt-in off)    │
                                        │  Freefall / Wake / Speech    │
                                        └──────────────────────────────┘
```

## Key Architectural Principles
1. **Dual-Repository Parity**: Every user-owned table (`0001`–`0017`) is registered identically in `repository.ts`, `local-repository.ts`, and `supabase-repository.ts`.
2. **Zero Hardcoded Projects**: Templates, health calculation, analytics, productivity attribution, workflows, and contextual routines operate dynamically on arbitrary custom projects.
3. **Explicit `null` vs `0` Semantics**: Unconfigured/unavailable external connectors (LeadSense, GitHub, Vercel, Render, Supabase) strictly return `null` / `unconfigured` / `unavailable`, never fabricated zeroes.
4. **Zero-Cost Default Operation**: Deterministic engines cover planning, evaluation, reporting, insights, and Q&A offline. External LLM routing uses configured free/local providers (Groq / Ollama).
5. **Privacy & Guard First**: Local activity tracking defaults to **disabled** and **local-only**. External text and memory snippets pass through prompt-injection sanitization and secret redaction. Sensitive external actions remain gated behind ARC Guard approval records.
