# Freefall MCP Integration (`FREEFALL_INTEGRATION.md`)

## 1. Inspected Upstream Contract & Configuration
- **Repository:** `https://github.com/walidboulanouar/freefall`
- **Pinned Version:** `0.2.0` (`FREEFALL_COMPAT_VERSION`)
- **Transport:** `freefall mcp` over `stdio` (managed cleanly by `local-agent/src/freefall-manager.ts`) alongside loopback Brain server (`127.0.0.1:8765`, `FREEFALL_BRAIN_HOST` / `FREEFALL_BRAIN_PORT`).
- **Centralized Config:** `src/integrations/freefall/config.ts` and `local-agent/src/freefall-config.ts` resolve `%LOCALAPPDATA%\ARC-Freefall\PFiles64\Freefall` automatically, enforce loopback URLs for `FREEFALL_BRAIN_HOST` & `OLLAMA_BASE_URL`, default `ARC_FREEFALL_DEFAULT_MODE=dry-run`, and configure separate timeouts (`ARC_OLLAMA_VISION_TIMEOUT_MS=150000`, `ARC_FREEFALL_TASK_TIMEOUT_MS=180000`).

## 2. Strict Model & Privacy Separation
- **ARC Conversational & General Intelligence:** Uses cloud/configured reasoning (`GROQ_API_KEY` / `openai/gpt-oss-120b`).
- **Freefall Desktop Screen Vision:** Uses **strictly local loopback Ollama** (`OLLAMA_BASE_URL=http://127.0.0.1:11434`, `OLLAMA_MODEL=qwen3.5:4b`, `FREEFALL_PROVIDER=ollama:qwen3.5:4b`, `FREEFALL_DECIDER=local`).
- Screenshots (`freefall_observe`) are validated in memory (`validateAndInspectJpegBase64`), never persisted permanently on disk by default, scrubbed from diagnostic logs, and **never sent to Groq or external cloud providers** (`assertLocalVisionEndpoint`).

## 3. Verified MCP Tools & Corrected Schema Behavior
1. `freefall_observe()` — returns JSON metadata (`seq` + `frame_seq`, `mode`, `label`, `tasks`) + base64 JPEG screen frame.
2. `freefall_run_task(text, mode?, provider?, decider?)` — supervised by `FreefallTaskRunner` (`local-agent/src/freefall-task-runner.ts`), preventing concurrent duplicate runs and polling `freefall_task_status` cleanly.
3. `freefall_task_status(task_id)` — Freefall `0.2.0` returns `{ task_id, title, state, notes, origin }` (`state`: `active | queued | done | stopped`, failures in `notes`).
4. `freefall_tasks()` — list active/recent session tasks.
5. `freefall_act(lines)` — execute validated command lines.
6. `freefall_point(instruction)` — single pointer action (requires `FREEFALL_POINTER`).
7. `freefall_decide(questions)` — predicate/choice/score decision queries.
8. `freefall_stop()` — immediate emergency abort & cancellation.
9. `freefall_set_mode(mode)` — update active mode (`dry-run` default; switching to `drive` requires explicit `confirmDrive: true`).

## 4. Windows 11 Observed Host Behavior & Limitations
- **Bundled Python Runtime:** `%LOCALAPPDATA%\ARC-Freefall\PFiles64\Freefall\brain\python\python.exe` (Python `3.12.16`, `freefall 0.2.0`, `mcp 1.30.0`, `mss 10.2.0`, `pywin32 312`, `pillow 13.0.0`).
- **CPU-Only Ollama Latency Note:** When `qwen3.5:4b` runs CPU-only on Ollama (`size_vram: 0`), full-screen vision inference commonly takes ~45–65s per frame even with `think: false`; ARC configures `ARC_OLLAMA_VISION_TIMEOUT_MS=150000` by default to prevent premature 60s HTTP read timeouts.
- **User-Input Yielding (`computer.input.nack`):** Moving the physical mouse or typing while `freefall-windows.exe` is executing a task interrupts Freefall cleanly (`state: stopped`), which ARC surfaces accurately as `Interrupted`.
- **Interactive Desktop Session Required:** Live screen capture (`freefall_observe` via `GetCursorPos` / `BitBlt` or `freefall-windows.exe`) requires an unlocked interactive Windows user desktop session. Non-interactive/headless terminals return explicit diagnostic errors rather than fabricating results.
- **UI & Control Panel:** Use `/agent` → **Desktop Agent Control Panel** (`src/components/agent/DesktopAgentControlPanel.tsx`) or `/api/agent/desktop` to Connect, Disconnect, Test Connection, Describe My Screen, inspect mode/diagnostics, or Stop Active Task.
