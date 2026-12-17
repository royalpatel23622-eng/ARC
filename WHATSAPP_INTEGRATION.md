# WhatsApp Integration (`WHATSAPP_INTEGRATION.md`)

## 1. Official WhatsApp Business Cloud API (`src/skills/communication/providers/whatsapp/whatsapp-adapter.ts`)
- **Requirements:** Meta Business Portfolio, Meta Developer App, WhatsApp Business Account (WABA), registered phone number, System User Token (`WHATSAPP_CLOUD_API_TOKEN`), and `WHATSAPP_PHONE_NUMBER_ID`.
- **Policy Compliance:** Free-form text replies operate within the 24-hour customer-service window; business-initiated messages require Meta-approved templates.
- **Endpoint:** `POST https://graph.facebook.com/<META_GRAPH_API_VERSION>/<WHATSAPP_PHONE_NUMBER_ID>/messages`.

## 2. Personal Account Controlled Desktop Option
- Official Cloud API is strictly for eligible business accounts, not consumer personal accounts.
- When Cloud API variables are unset, `WhatsAppAdapter` falls back only to **user-authorized, Guard-approved desktop control** via Windows Local Agent + Freefall driving the already-logged-in WhatsApp Desktop/Web window (`desktop_controlled`).
- ARC **never** uses reverse-engineered private WhatsApp APIs, unofficial QR session extraction, or cookie scraping. If neither Official Cloud API nor Windows Local Agent + Freefall is active, ARC returns `deliveryMode: "unavailable"` honestly.
