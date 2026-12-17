# ARC — Personal AI Operating System Architecture

## 1. Dual Identity Architecture

ARC separates **INTELLIGENCE** (cloud or local reasoning, memory, planning, safety, orchestration) from **OPERATOR** (Windows local execution, screen observation, desktop/browser actuation, file & skill execution):

```text
+-------------------------------------------------------------------------+
|                           ARC WEB / DESKTOP UI                          |
|  Command Center (/) | Live Agent (/agent) | Tasks (/tasks)              |
|  Approvals (/approvals) | Memory (/memory) | Messaging (/messaging)     |
|  Settings (/settings/models, /settings/agent) | Floating Desktop Orb    |
+------------------------------------+------------------------------------+
                                     | Authenticated API + SSE Event Stream
+------------------------------------v------------------------------------+
|                      ARC CORE (src/core/orchestrator.ts)                |
|  - Deterministic Task State Machine (10 states, validated transitions)  |
|  - Execution Context + Planning/Execution separation                    |
|  - EventBus (persisted to agent_events + streamed to UI/Companion)      |
|  - Controlled Opt-In Automation (schedules, retries, expirations)       |
+----+--------------------+----------------------+-------------------+----+
     |                    |                      |                   |
     v                    v                      v                   v
+---------+        +-------------+        +-------------+     +-----------+
| ARC     |        | ARC MODEL   |        | ARC         |     | ARC SKILL |
| GUARD   |        | ROUTER      |        | LONG-TERM   |     | REGISTRY  |
| (L0-L5) |        | Multi-LLM   |        | MEMORY      |     | 8+ Skills |
+----+----+        +-------------+        +-------------+     +-----+-----+
     |                                                              |
     | Enforced before ANY tool / desktop / messaging actuator       |
     v                                                              v
+-------------------------------------------------------------------------+
|              WINDOWS LOCAL AGENT (local-agent/ · 127.0.0.1)             |
|  - Short-lived pairing token + Origin/Host DNS-rebinding defense        |
|  - Independent Local Policy Enforcer + Directory Allowlist + Esc Stop   |
|  - WakeWordService (openWakeWord/Porcupine + Hotkey fallback)           |
|  - Electron Floating Orb Companion (9 states, tray, multi-monitor)      |
|  - Freefall MCP Client (stdio default / LocalHTTP fallback)             |
+-------------------------------------------------------------------------+
```

---

## 2. Core Subsystem Specifications

### Workstream 2: ARC Core (`src/core/`)
- **Standardized Contracts (`contracts.ts`):** Strict TypeScript + Zod runtime validation for `ArcTask`, `ArcTaskStatus`, `ArcExecutionContext`, `ArcExecutionResult`, `ArcSkill`, `ArcSkillResult`, `ArcTool`, `ArcPermission`, `ArcApproval`, `ArcAgentEvent`, `ArcModelRequest`, `ArcModelResponse`.
- **Task State Machine (`task-state-machine.ts`):** Deterministic transition matrix across:
  `created -> planning -> awaiting_approval -> approved -> executing -> verifying -> completed | failed | cancelled | interrupted` (with valid direct `planning -> executing` only when Guard clears `L0`/`L1` low-risk read-only actions, and `interrupted -> planning | executing | cancelled`).
- **Event-Driven Architecture (`event-bus.ts`):** Emits typed `ArcAgentEvent` entries persisted via `ArcRepository` (`agent_events`) and streamed to clients via `/api/agent/events`.

### Workstream 3: Model Router & Registry (`src/models/`)
- **Supported Providers:** `openai`, `anthropic`, `gemini`, `groq`, `ollama`, `openai_compatible`.
- **Intelligent Routing (`router.ts`):** Selects model candidates using task complexity (`simple` -> fast model, `reasoning` -> reasoning model, `coding` -> coding model, `vision` -> vision-capable model), `privacyMode` (`local_only` -> Ollama/local endpoint), latency preference, cost constraints, and live provider credential availability.
- **Reliability:** Per-request timeout (`AbortSignal.timeout`), retry with backoff, automatic fallback chain, structured JSON validation, and usage/cost logging. Secrets are never hardcoded or returned to browsers/LLMs.

### Workstream 4: Long-Term Memory (`src/memory/`)
- **5 Categories:** `profile`, `preferences`, `project`, `episodic`, `knowledge`.
- **Features:** Provenance (`sourceType`, `sourceId`, `createdBy`), confidence score (`0..1`), timestamps + retention TTL/policy (`permanent`, `session`, `90d`, `30d`), correction & deletion APIs, and local TF-IDF/cosine semantic-keyword hybrid ranking that works 100% offline in Local Private Mode and in Supabase (`arc_memories`).
- **Privacy Guard:** Rejects persistence of passwords, private keys, bearer tokens, credit card numbers, or raw screen frames.

### Workstream 5 & Feature 1: Windows Local Agent & Floating Companion (`local-agent/`)
- **Loopback Binding:** Strictly `127.0.0.1` (`ARC_LOCAL_AGENT_PORT`, default `47821`).
- **Security:** Cryptographic pairing secret (`POST /pair`), short-lived HMAC-signed bearer tokens, strict `Host` & `Origin` validation rejecting external browser origins and DNS rebinding.
- **Wake & Presence (`src/perception/`, `src/presence/`, `local-agent/src/wake-word-manager.ts`):**
  - Supports `"ARC arise"`, `"Wake up ARC"`, `"ARC wake up"` and sleep phrases `"ARC sleep"`, `"Go to sleep ARC"`, `"Stand by ARC"`.
  - Pluggable `WakeWordProvider`: `openwakeword` (local ONNX via Python worker — requires `.onnx` model files for custom phrases), `porcupine` (`.ppn` + AccessKey), and `hotkey` fallback (`Ctrl+Shift+A`). Zero standby cloud audio streaming; auto-pauses when Windows workstation is locked.
  - **Floating Orb Companion (`local-agent/companion/`):** Frameless, transparent, always-on-top Electron overlay implementing the dark-center glowing orange-left / cyan-right ring across all 9 states (`sleeping`, `waking`, `listening`, `thinking`, `executing`, `awaiting_approval`, `success`, `error`, `muted`), Escape dismissal, tray controls, multi-monitor positioning, and DPI scaling.

### Workstream 6: Freefall MCP Integration (`src/integrations/freefall/`)
- Implements `FreefallClient`, `FreefallTransport` (`StdioFreefallTransport`, `HttpFreefallTransport`, `MockFreefallTransport`), `FreefallToolAdapter`, `FreefallTaskMonitor`, and `FreefallConnectionManager`.
- Speaks exact JSON-RPC MCP tool contracts matching `walidboulanouar/freefall` v0.2.0 (`freefall_observe`, `freefall_run_task`, `freefall_task_status`, `freefall_tasks`, `freefall_act`, `freefall_point`, `freefall_decide`, `freefall_stop`, `freefall_set_mode`).
- Explicitly surfaces Windows preview limitations and installation availability without faking desktop capabilities.

### Workstream 7: ARC Guard (`src/guard/`)
- **Risk Taxonomy:**
  - `L0`: Observe screen / read internal status
  - `L1`: Scroll, switch tabs, inspect local read-only state
  - `L2`: Open applications, navigate URLs
  - `L3`: Edit files (inside allowlisted directories), fill forms, modify calendar/tasks
  - `L4`: Send emails, publish posts, send WhatsApp/Instagram messages, delete user data
  - `L5`: Payments, purchases, financial transfers, credential access (never autonomous)
- **Non-Bypassable Gate:** `GuardEngine.authorizeExecution()` validates risk level, directory scopes, rate/step caps, untrusted-input sanitization, emergency stop lock (`agent_preferences.emergency_stop`), and bound `ArcApproval` cryptographic payload hash before any actuator executes.

### Workstream 9 & Feature 2: Skills, Messaging & LeadSense (`src/skills/`, `src/integrations/leadsense/`)
- **8 Registered Skills:** `developer`, `research`, `business`, `communication`, `productivity`, `computer`, `document`, `analytics`.
- **Universal Messaging (`src/skills/communication/`):** `ArcMessagingSkill`, `MessagingRegistry`, `MessagingOrchestrator`, `ContactResolver`, `MessageComposer`, `MessagingApprovalManager`, `WhatsAppAdapter` (Official Meta Cloud API + Guard-approved desktop fallback plan), `InstagramAdapter` (Official Meta Instagram Messaging API + Guard-approved desktop fallback plan).
- **Mandatory Messaging Pipeline:** Intent parse -> recipient resolution (ask on ambiguity) -> exact preview -> explicit confirmation (`L4` Guard check) -> idempotent dispatch -> verified platform outcome -> history audit.
- **LeadSense Adapter:** Connects to LeadSense-MVP REST endpoints (`/api/health`, `/api/opportunities/*`, `/api/sales/*`, `/api/prospects`, `/api/website-intelligence/analyze`, `/api/tasks`) plus local repository audit tools; drafts outreach without ever auto-sending.

---

## 3. Database Evolution (`supabase/migrations/0008_arc_os_core.sql`)

Adds 7 user-owned tables with strict RLS (`auth.uid() = user_id`), explicit `REVOKE ALL FROM anon, authenticated, public`, least-privilege `authenticated` DML grants, and `service_role` grants:
- `agent_tasks`, `agent_events`, `agent_approvals`, `agent_devices`, `agent_preferences`, `arc_memories`, `arc_skill_registry`, plus `messaging_accounts` & `messaging_history` (or stored cleanly under normalized tables). All tables are mirrored in `ArcRepository` & `LocalRepository` for full offline Local Private Mode parity.
