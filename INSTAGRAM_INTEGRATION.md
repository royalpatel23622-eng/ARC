# Instagram Integration (`INSTAGRAM_INTEGRATION.md`)

## 1. Official Meta Instagram Messaging API (`src/skills/communication/providers/instagram/instagram-adapter.ts`)
- **Eligibility:** **Instagram Business** or **Instagram Creator** (Professional) accounts only, configured via Meta App Review with `instagram_business_basic` and `instagram_business_manage_messages` (`INSTAGRAM_ACCESS_TOKEN`, `INSTAGRAM_IG_USER_ID`).
- **24-Hour Messaging Rule:** Meta prohibits initiating cold DMs via the official Messaging API. Recipients must have an Instagram Scoped User ID (`instagram_user_id` / IGSID) from an active user-initiated conversation within the 24-hour window (or 7-day ad/Human Agent window).
- **Endpoint:** `POST https://graph.instagram.com/<META_GRAPH_API_VERSION>/<INSTAGRAM_IG_USER_ID>/messages`.

## 2. Personal Account Option & Honest Failure Handling
- When Official Graph API credentials are absent, ARC checks whether the Windows Local Agent + Freefall desktop engine is connected (`desktop_controlled`) and executes only with explicit `L4` confirmation.
- If neither path is available or a recipient lacks an eligible IGSID, ARC explains the exact technical or Meta policy limitation instead of simulating delivery.
