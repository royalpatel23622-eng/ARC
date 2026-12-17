# ARC Long-Term Memory Architecture (`MEMORY_ARCHITECTURE.md`)

## 1. Memory Categories (`src/memory/`)
1. `profile` — Identity, background, timezone, exam/career milestones.
2. `preferences` — Working style, communication formatting, model/voice preferences.
3. `project` — Ongoing projects (e.g., LeadSense, ARC, JEE prep) and architectural context.
4. `episodic` — Verified task completion summaries and outcomes.
5. `knowledge` — Reusable domain notes, guides, and facts.

## 2. Retrieval, Provenance & Privacy
- **Storage:** Persisted in `arc_memories` (Supabase PostgreSQL with RLS `auth.uid() = user_id`) and mirrored in `LocalRepository` (`.arc-data/arc-store.json`) for 100% offline Local Private Mode.
- **Hybrid Ranking:** `searchMemories()` ranks active memories offline using TF-IDF keyword overlap, title weighting, confidence (`0..1`), recency decay, and pin boost.
- **Retention Policies:** `permanent`, `90d`, `30d`, `session` (24h). Expired memories are excluded and purgeable.
- **Sensitive Input Protection:** `assertSafeMemoryContent()` rejects raw API keys, Bearer tokens, private keys, password/OTP fields, and raw base64 screen images.
- **Management UI:** View, search, pin, edit, and delete memories at `/memory` (`/api/memory`).
