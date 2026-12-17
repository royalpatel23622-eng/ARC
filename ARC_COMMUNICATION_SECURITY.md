# ARC Communication Security (`ARC_COMMUNICATION_SECURITY.md`)

## 1. Outbound Messaging Safeguards
- **Mandatory L4 Risk Tier:** All WhatsApp, Instagram, and Email send actions are classified `L4` (`requiresApproval: true`). Wake words alone never authorize sending an external message.
- **Payload Hash Binding:** Every `MessagePreview` generates a canonical SHA-256 `payload_hash` stored in `agent_approvals`. Editing the message body invalidates the previous approval and forces a fresh confirmation of the updated text.
- **Recipient Verification:** `resolveMessagingRecipient()` never guesses across multiple matching contacts and exposes only candidate names/handles needed to resolve ambiguity.
- **Idempotency & Replay Prevention:** `messaging_history.idempotency_key` and `agent_approvals.status = 'executed'` guarantee retries/timeouts never duplicate sends.
- **No Unconsented Inbox Scraping:** ARC does not automatically collect or sync WhatsApp/Instagram message history.
- **Credentials & PII Protection:** Meta tokens live strictly in server environment variables (`WHATSAPP_CLOUD_API_TOKEN`, `INSTAGRAM_ACCESS_TOKEN`) and are never logged, stored in `arc_memories`, or returned to browser clients.
