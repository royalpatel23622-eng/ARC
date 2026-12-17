# ARC Skill Development Guide (`SKILL_DEVELOPMENT.md`)

## 1. Standardized Contract (`src/core/contracts.ts`, `src/skills/registry.ts`)
Every skill implements `ArcSkill`:
- `id`, `name`, `description`, `version`
- `defaultRiskLevel` (`L0`–`L5`) & `requiredPermissions` (`ArcPermission[]`)
- `inputSchema` & `outputSchema` (Zod runtime validation)
- `tools` (`ArcTool[]`) & `execute(input, ctx)` returning `ArcSkillResult` with structured `evidence[]` and optional `pendingApproval`.

## 2. Built-In Core Skills (`src/skills/core-skills.ts`)
1. `developer` — Authorized workspace inspection (`allowedDirectories`-enforced).
2. `research` — Multi-provider synthesis + prompt-injection sanitization.
3. `business` — LeadSense API + authorized local repo diagnostics + approval-gated outreach drafting.
4. `communication` — Email draft gating + Universal Messaging Orchestrator (WhatsApp & Instagram).
5. `productivity` — Deterministic command engine + calendar/task/study planning.
6. `computer` — Freefall MCP observation/control via Windows Local Agent + L3 Guard approval.
7. `document` — Verified Knowledge Vault report persistence with read-back check.
8. `analytics` — Live calculation over tasks, projects, syllabus chapters, and transactions.
