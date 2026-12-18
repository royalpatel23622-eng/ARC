# ARC reliability sprint • Windows • 18 December 2026

## Interactive Windows acceptance

All runs used the paired local agent, Windows session 1 and a real unlocked desktop. Freefall brain and MCP were connected in dry-run, without the official Windows client. The approved native adapter executed the actions. Each row represents an uninterrupted run. No service restarted between steps or rounds in a run. Existing windows were reused. These are not ten cold launches.

|Run in chronological order|Complete rounds|Verified actions|Failure|
|---|---:|---:|---|
|90499653 smoke|0/1|3/5|Both Chrome checks|
|67c22897|0/10|31/50|19 Chrome checks|
|a6a6125c|0/10|40/50|All Calculator checks|
|1768d389|10/10|50/50|None. Individual requests took 1,081–4,852 ms|
|d8ed1514 production retest|10/10|50/50|None. Individual requests took 729–4,469 ms|

The last two runs each recorded 50 focused targets, ten exact Notepad readbacks and ten verified switches to Chrome. All runs rejected replay. JSONL in reports/windows contains elapsed milliseconds, phase timestamps relative to adapter start, session, PID, HWND, foreground and per-step evidence. The harness creates a unique empty file before each run. It leaves the ARC-check tabs and unsaved verification sentences available for inspection. It never closes a personal document.

The previous check confused activation, focus and visibility. The foreground handle sometimes belonged to a hosted Calculator child. A corner overlay affected Chrome sampling. Then Windows reported ChatGPT and Chrome as topmost while Calculator owned the foreground and had zero exposed points. With the owner's explicit permission, I removed the topmost flag from only those two windows. ARC never automatically unpins other windows. It checks the executable, session, host and child identity, requests normal activation, tries UI Automation focus if needed, checks the center and at least 20 of 25 surface points, and verifies a transient window capture. If blocked, restore or select the window and move the covering window. The adapter sends no general keyboard shortcuts or mouse clicks. Test input is limited to fixed sentences, an identified scratch tab, expected prior contents and a single visible editor. Each character is targeted at that editor.

## Controller and recovery

The agent reserves execution IDs on disk independently of the rolling 30-entry history. A cancellation waits for local worker shutdown. The Python helper uses a session mutex and a kill-on-close job for its UI Automation process. Startup checks the persisted lock and Freefall tasks. Unidentified remote work and missing task data block reconciliation. Use Desktop Agent → Connect again after resolving the conflicting task. Never delete the ledger to retry an uncertain action.

* Real app tasks cancelled while in flight in 74, 58 and 52 ms. All three reported cancelled, rejected replay and released the session. A new Chrome switch verified.
* Three additional live observation stops returned in 56, 34 and 39 ms. The subsequent observation completed.
* The production restart initially reported recovery in progress at the fixed ten-second check. A later probe confirmed readiness. Two further launcher restarts passed readiness polling, agent and MCP reconnect and idle checks. The final ten rounds followed both restarts.
* In an isolated agent process with a temporary state directory and MCP disabled, Emergency Stop blocked observation and persisted across a real process restart. The production emergency state was never reset. Stale-lock, missing-task, cancellation-race and replay-eviction tests also use fixtures.

## Voice acceptance remains open

With the owner's participation, three bounded physical microphone sessions ran through Windows speech, the real paired local agent, app-specific confirmation, desktop verification and local audio playback. This harness dispatches only Open Chrome and uses a pre-generated Kokoro reply on verified success. It does not exercise login or the entire chat UI. The app itself uses the ordinary chat preview and action decision endpoints for typed and voice requests.

|Session|Verified Chrome cycles|Speech stopped during playback|Observed issues|
|---|---:|---:|---|
|Original|0|0|Two wakes, two missed commands|
|Constrained command grammar and cue|1|0|Missed or low-confidence speech, including after valid wakes|
|Combined wake and command supported|3|0|Missed commands and a stop detected after playback|

Four verified cycles across sessions fall short of ten. The stop recognizer fired outside playback. No actual user interruption during playback was verified. The test closed the microphone. Separately, three programmatic AbortController stops paused playing HTML audio in muted real Chrome. That test used the actual playback module with intercepted responses containing locally generated WAV data. Seven Windows synthetic grammar checks passed. Windows PowerShell disallowed running the test script as a file. The installed PowerShell 7 ran it under its ordinary policy. No execution policy was changed.

For normal use open /arc, enable ARC arise and keep the tab active. Try “ARC arise open Chrome”, wait for review, then “ARC confirm open Chrome” within 30 seconds. Alternatively say “ARC arise”, wait for the cue, then say “Open Chrome”. Only exact named launches of Chrome, Notepad and Calculator from wake mode accept an app-specific spoken confirmation. Use “ARC dictate” for free text. “ARC stop” requests cancellation. Use the on-screen Stop or Emergency Stop control if speech is missed. A missed 12-second heartbeat releases the mic. Recognition is local, but commands sent into chat may use the configured AI provider.

The initial Sherpa 2 runtime skipped Hindi words. ARC now uses the pinned 1.12.39 runtime with explicit Kokoro language selection, local WAV generation in an isolated child and chunked browser playback. A fixed Chrome response took 12,439 ms cold and 11 ms from the new in-memory cache. General chat is never memoized. A cold response can still be slow. The Windows local voice is the fallback.

Hindi and Hinglish are experimental. Whisper Tiny and Base with Hindi selected failed to transcribe the four short synthetic app phrases exactly. Base also missed a longer Hindi request. Neither clear Hindi pronunciation nor real mixed-language recognition was verified. The Hindi audio path still relies on Windows speech returning an audio segment. Use English for desktop operations. Do not rely on voice as the only way to stop an action.

## Local vision

The previous 46,069 ms observation used another screen. Repeating the same single-sentence foreground/layout prompt at 896 × 560 took 51,526 ms, of which 51,214 ms was inference. Ollama reported qwen3.5:4b, 3.1 GB, 4096 context, 100% CPU. The machine has Intel graphics. There is no verified GPU speedup.

With one live Freefall frame held in memory and the same prompt, model and resizing pipeline, the local results were as follows.

|Pass|Dimensions|Bytes|Total ms|Inference ms|Keywords detected|
|---|---|---:|---:|---:|---|
|First|896 × 560|66,340|40,938|40,573|chat, sidebar|
|Reduced|672 × 420|42,006|26,962|26,678|chat, dark|
|Repeated original|896 × 560|66,340|5,745|5,436|chat, sidebar|

The final pass reused an identical image with a warm runtime. Reuse effects and model loading were not isolated. Keyword overlap is not an accuracy score. Leave ARC_VISION_MAX_EDGE at 896 unless deliberately benchmarking. Verified native window actions and Chrome reads use OS or DOM evidence, avoiding Qwen entirely. The benchmark sent screenshots only to loopback and retained no picture or screen text in these reports.

## Chrome and communication

The real approved agent command “Open Chrome and search Wikipedia for Ada Lovelace” opened a new isolated headless Chrome, visited Wikipedia Main Page, followed the search to the correct article without fallback, checked heading and paragraph relevance and captured a 1280 × 720 frame. Independent direct navigation verified MDN's HTML documentation and Wikipedia's Moon article. Example.com failed twice at 12 and 18 seconds, and curl timed out resolving its name. Navigation is restricted to approved HTTPS destinations. It uses a fresh context with scripts, downloads and service workers disabled. No logged-in profile, form submission or arbitrary browsing. Network failure remains a failed action.

Official WhatsApp and Instagram adapters retain the existing preview, approval and one-time consumption checks. They reject redirects and require a provider message ID. The existing database status sent means submitted. The result now separates submissionAccepted from deliveryConfirmed and leaves verified false without a receipt. No real message was sent. Provider access, account eligibility and delivery are unverified. The integration tests use fixtures.

## Engineering checks

* Root and local-agent typechecks, local-agent TypeScript build, root ESLint and production Next build passed. Next generated 80 pages. The existing ESLint configuration excludes local-agent.
* First Vitest run had 160/161 passing. A hanging fixture kept reporting a running task and returned an empty object for the task list after stop. The stricter controller waited for proof. The fixture now models a stopped task and a separate test checks the invalid-list failure. Rerun passed 162/162 across 32 files. These include mocks and local fixtures. Vite warns about future native config loading for vitest.config.ts.
* Voice models live under the ignored .arc-data/voice directory. Reinstall with PowerShell 7 scripts/install-voice.ps1. The hashes pin the two tested archives. The earlier partial full-size archive is unused. Keep the local data directory private.

* A later production rebuild failed when Turbopack tried reading an ONNX file while it was being unpacked. After extraction and the first exclusions the build passed, but the proxy trace still included 642 private runtime paths. Separating the cookie name from the storage module removed that import. The clean build completed and all 91 Next trace manifests were checked. Zero referenced .arc-data. Nothing was published.
* The final opt-in chat integration test used fixture authentication and temporary storage with the actual paired agent. Denying Notepad dispatched nothing. Concurrent Calculator confirmations returned 200 and 409 with one dispatch, and a further replay returned 409. The rebuilt agent then verified both Wikipedia search and MDN navigation without fallback. Final health showed an idle controller, zero remote tasks, connected MCP, mic off and wake off.

## Reproduction

Run from the ARC root. The live commands manipulate the interactive desktop. The microphone command additionally requires an active human participant. Do not run these simultaneously. The desktop acceptance creates a separate scratch tab. Test reports go into .arc-data.

```powershell
npm.cmd --prefix local-agent run typecheck
npm.cmd --prefix local-agent run build
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test -- --maxWorkers=2
# Build while the web server is stopped
npm.cmd run build
node scripts/test-emergency.mjs
# Use an idle, running ARC session for the commands below
node --env-file=.env.local scripts/windows-acceptance.mjs --live
node --env-file=.env.local scripts/live-session.mjs --live --cancel
node --env-file=.env.local scripts/live-session.mjs --live --browser
node --env-file=.env.local scripts/test-playback.mjs --live
node --env-file=.env.local scripts/live-voice.mjs --live --microphone
```

The browser script retains the example.com probe so DNS failures stay visible. The final direct MDN visit was tested separately. For normal use start ARC with npm.cmd run arc when no launcher is running.

Implementation references include [Windows foreground activation](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setforegroundwindow), [Sherpa Node examples](https://github.com/k2-fsa/sherpa-onnx/tree/master/nodejs-addon-examples), [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) and the runtime's [language selection code](https://github.com/k2-fsa/sherpa-onnx/blob/v1.12.39/sherpa-onnx/csrc/offline-tts-kokoro-impl.h).

