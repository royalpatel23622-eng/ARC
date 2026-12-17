# ARC Universal Messaging System (`ARC_MESSAGING_SYSTEM.md`)

## 1. Architecture (`src/skills/communication/`)
- **Components:** `MessagingRegistry`, `MessagingOrchestrator`, `ContactResolver`, `MessageComposer`, `MessagingApprovalManager` (delegated to ARC Guard), `WhatsAppAdapter`, `InstagramAdapter`.
- **Authorized Contact Resolution (`contact-resolver.ts`):** Matches verified mappings in `contact_aliases` and `contacts`; refuses to guess on multiple/ambiguous matches (`ambiguous_recipient`) or missing contacts (`not_found`).

## 2. Mandatory 13-Step Execution Pipeline
1. Receive command -> 2. Identify platform -> 3. Resolve recipient -> 4. Compose `MessageDraft` -> 5. Validate recipient & content -> 6. Build exact `MessagePreview` -> 7. Persist `awaiting_approval` in `agent_approvals` & `messaging_history` -> 8. Wait for explicit confirmation (or Edit -> fresh confirmation) -> 9. Verify `L4` ARC Guard hash & idempotency key -> 10. Dispatch via platform adapter -> 11. Receive response -> 12. Update verified status (`sent` / `failed` — never claiming `delivered`/`read` without platform evidence) -> 13. Report factual outcome.

## 3. Anti-Spam & Safety Rules
- Zero bulk DM sending or automated cold outreach (including LeadSense drafts).
- Duplicate sends blocked by `idempotency_key` + single-use Guard approval consumption.
- Manage connections, aliases, previews, and history at `/messaging`.
