# Windows Local Agent (`WINDOWS_LOCAL_AGENT.md`)

## 1. Architecture (`local-agent/`)
- Runs natively on Windows 11 under Node.js (`>=24`) without administrator privileges.
- Strictly binds to `127.0.0.1` (default port `47821`, `ARC_LOCAL_AGENT_PORT`).
- **No unrestricted shell endpoint:** Every execution request is validated by `LocalPolicyEnforcer` (`local-agent/src/policy-enforcer.ts`), rejecting arbitrary commands, out-of-scope paths, or requests lacking a bound `approvalId`.
- **Network Security:** Validates `Host` (`127.0.0.1:<port>` / `localhost:<port>`) against DNS rebinding, enforces `Origin` allowlists, and requires `Authorization: Bearer <token>` (supporting `ARC_LOCAL_AGENT_TOKEN` or short-lived HMAC-signed tokens).
- **Supervised Freefall & Local Vision (`freefall-manager.ts`, `vision-pipeline.ts`, `freefall-task-runner.ts`):**
  - Resolves `%LOCALAPPDATA%\ARC-Freefall\PFiles64\Freefall` automatically.
  - Prevents duplicate Brain (`127.0.0.1:8765`) or MCP spawns and recovers from unexpected MCP crashes with bounded backoff (up to 3 retries).
  - Routes screen JPEG analysis strictly to loopback Ollama (`127.0.0.1:11434`, `qwen3.5:4b`).
  - Defaults Freefall to `dry-run` and refuses silent `drive` transitions without explicit confirmation.

## 2. Running Locally on Windows
```powershell
cd local-agent
npm.cmd install
npm.cmd run build
node dist/index.js
```
To launch the frameless transparent **Electron** Floating Orb companion (paired via `ARC_LOCAL_AGENT_TOKEN` on `127.0.0.1:47821`):
```powershell
cd local-agent
$env:ARC_LOCAL_AGENT_TOKEN = "your-secret"
$env:ARC_COMPANION_SHOW_ON_START = "1"
npm.cmd run companion
```

## 3. Verified Host Endpoints (`127.0.0.1:47821`)
- `GET /health` — Loopback health/status probe (`200`, Host/Origin DNS-rebinding guarded -> `403` for disallowed hosts/origins).
- `GET /desktop/health` & `GET /desktop/tasks` — Authenticated Freefall runtime, Ollama model, brain/client readiness, and scrubbed desktop task history.
- `POST /desktop/connect`, `POST /desktop/disconnect`, `POST /desktop/test` — Explicit Freefall Brain + MCP lifecycle management and live self-test checks.
- `POST /desktop/describe` — Captures current frame (`freefall_observe`), validates JPEG bytes in-memory, and runs strictly local Ollama `qwen3.5:4b` vision description.
- `POST /desktop/mode` & `POST /desktop/stop` — Safe mode switching (blocking unconfirmed `drive`) and active task cancellation.
- `GET /overlay/state` & `POST /overlay/state` — Authenticated bearer state read/update across all 9 states (`sleeping`, `waking`, `listening`, `thinking`, `executing`, `awaiting_approval`, `success`, `error`, `muted`).
- `GET /overlay/events` — Authenticated Server-Sent Events stream driving the Electron Floating Orb in real time.
- `POST /companion/command` — Command intake from the Floating Orb panel (`sleep` / `stand by` returns the orb to standby).
- `POST /wake/configure` & `POST /wake/hotkey` — Configure wake mode or trigger `CommandOrControl+Shift+A` wake transition.
- `POST /execute/freefall` — Guard-approved dispatch requiring bound `approvalId` (`freefall.observe`, `freefall.describe`, `freefall.set_mode`, `freefall.stop`, `freefall.run_task`, `messaging.*`).
- `POST /emergency-stop` & `POST /emergency-stop/reset` — Stops active automation/Freefall MCP and sets lock state.
