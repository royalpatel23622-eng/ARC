# ARC — Implementation Plan

## Execution Sequence

- **Stage A — Foundation & Contracts (Workstreams 1–2):**
  1. Complete `ARC_AUDIT.md`, `ARC_ARCHITECTURE.md`, and `ARC_IMPLEMENTATION_PLAN.md`.
  2. Create `supabase/migrations/0008_arc_os_core.sql` and extend `src/lib/types.ts` + `src/lib/db/{repository,local-repository,supabase-repository}.ts`.
  3. Implement `src/core/` (`contracts.ts`, `task-state-machine.ts`, `event-bus.ts`, `orchestrator.ts`, `automation.ts`).
- **Stage B — Security, Intelligence & Memory (Workstreams 3, 4, 7):**
  4. Implement `src/guard/` (`risk-classifier.ts`, `policy-engine.ts`, `approval-manager.ts`, `guard-engine.ts`).
  5. Implement `src/models/` (`types.ts`, `registry.ts`, `adapters.ts`, `router.ts`, `config-store.ts`) + keep `src/lib/ai/provider.ts` compatible.
  6. Implement `src/memory/` (`types.ts`, `memory-service.ts`).
- **Stage C — Skills, Communication & Business Integrations (Workstream 9 + Feature 2):**
  7. Implement `src/integrations/freefall/`, `src/integrations/leadsense/`, and `src/integrations/local-agent/`.
  8. Implement `src/skills/` (`registry.ts` + all 8 core skills) and `src/skills/communication/` (Universal Messaging Orchestrator, Contact Resolver, Composer, Approval Manager, WhatsAppAdapter, InstagramAdapter).
- **Stage D — Perception, Presence, Windows Local Agent & Companion (Workstreams 5, 6, 8 + Feature 1):**
  9. Implement `src/perception/` and `src/presence/` (9 orb states, wake/sleep session logic).
  10. Build `local-agent/` (Node + TypeScript loopback server, pairing/auth, local policy enforcer, Freefall MCP process manager, `openWakeWord`/Porcupine/hotkey `WakeWordService`, Electron floating orb companion with orange/amber-left & cyan/blue-right glowing ring + `public/arc/arc-orb-reference.webp`).
- **Stage E — Backend APIs, UI Screens, Tests & Documentation (Workstreams 8, 10 + Features 5–7):**
  11. Implement API routes (`/api/agent/*`, `/api/models/*`, `/api/memory/*`, `/api/approvals/*`, `/api/skills/*`, `/api/messaging/*`, `/api/wake/*`, `/api/leadsense/*`).
  12. Build/enhance UI screens (`/agent`, `/tasks`, `/approvals`, `/memory`, `/messaging`, `/settings/models`, `/settings/agent`, `/`, `/arc`, `/settings`).
  13. Add automated tests under `tests/{unit,integration,security,e2e}/` and run typecheck, lint, Vitest, build, and `local-agent` tests.
  14. Write all required documentation (`ARC_SECURITY.md`, `FREEFALL_INTEGRATION.md`, `MODEL_PROVIDERS.md`, `MEMORY_ARCHITECTURE.md`, `SKILL_DEVELOPMENT.md`, `WINDOWS_LOCAL_AGENT.md`, `ARC_WAKE_SYSTEM.md`, `ARC_FLOATING_OVERLAY.md`, `ARC_VOICE_INTERACTION.md`, `ARC_MESSAGING_SYSTEM.md`, `WHATSAPP_INTEGRATION.md`, `INSTAGRAM_INTEGRATION.md`, `ARC_COMMUNICATION_SECURITY.md`, `ARC_TEST_REPORT.md`).
