# ARC Guard & System Security (`ARC_SECURITY.md`)

## 1. Mandatory Non-Bypassable Enforcement (`src/guard/`)
ARC Guard sits outside the LLM and Freefall execution engines:
- **Risk Classification (`src/guard/risk-classifier.ts`):**
  - `L0`: Screen observation / internal read-only checks.
  - `L1`: Tab switches, scroll, research synthesis, local analytics.
  - `L2`: Opening desktop apps / navigating URLs (`allowedDirectories` / session scope).
  - `L3`: File edits, form fills, calendar mutations, Freefall `run_task`/`act`.
  - `L4`: Outgoing emails, WhatsApp/Instagram messages, published posts, data deletion.
  - `L5`: Payments, purchases, financial transfers, credential/password/OTP access (**never autonomous**).
- **Policy Limits (`src/guard/policy-engine.ts`):**
  - Directory allowlist validation (`isPathWithinAllowedDirectories`).
  - Secret & credential scanning (`containsSecretOrCredential`) preventing leakage of API keys, `sb_secret_`, `gsk_`, `sk-`, `Bearer`, or private keys.
  - Untrusted external prompt-injection sanitization (`sanitizeUntrustedExternalText`).
  - Step count (`max_actions_per_task`), timeout (`task_timeout_seconds`), and immediate `emergency_stop` lock.
- **Cryptographic Approval Binding (`src/guard/approval-manager.ts`):**
  - Canonical SHA-256 `payload_hash` generated at preview/proposal time.
  - Time-limited `expires_at` enforcement.
  - Single-use transition (`approved -> executed`) rejecting tampered payloads, expired approvals, or duplicate replays.

## 2. Authentication & Database Isolation
- All Next.js API routes require `requireApiAuth()` (`src/lib/auth/session.ts`).
- New tables in `supabase/migrations/0008_arc_os_core.sql` enforce `auth.uid() = user_id` RLS, composite ownership FKs, explicit `REVOKE ALL` from `anon`/`authenticated`/`public`, and least-privilege grants.
- No passwords, API keys, or OAuth tokens are ever stored in `arc_memories` or returned in API responses.
