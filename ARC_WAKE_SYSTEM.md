# ARC Wake Word System (`ARC_WAKE_SYSTEM.md`)

## 1. Supported Phrases
- **Wake Phrases:** `"ARC arise"`, `"Wake up ARC"`, `"ARC wake up"`
- **Sleep Phrases:** `"ARC sleep"`, `"Go to sleep ARC"`, `"Stand by ARC"`, `"ARC go to sleep"`

## 2. Engine Evaluation & Architecture (`src/perception/wake-word/`, `local-agent/src/wake-word-manager.ts`)
- **`openWakeWord` (Preferred Offline Engine, Apache-2.0):** Runs locally via Python (`local-agent/python/wake_worker.py`) + ONNX Runtime (`16kHz` mono PCM). Requires trained `.onnx` model files for custom phrases `"ARC arise"` / `"Wake up ARC"`.
- **Picovoice Porcupine (Optional):** Proprietary `.ppn` keyword models + `PICOVOICE_ACCESS_KEY`.
- **Global Hotkey Fallback (`CommandOrControl+Shift+A`):** Always-available offline trigger when custom `.onnx`/`.ppn` models are not yet trained or microphone standby is off.

## 3. Host Activation Verification Status (Windows 11)
- **System Python (`3.15.2`):** PyPI currently provides no `onnxruntime` wheel for Python `3.15` (`ERROR: No matching distribution found for onnxruntime`), so `openwakeword` cannot run on the default system Python 3.15 interpreter without a separate Python `3.10–3.12` venv.
- **Custom `"ARC arise"` Model:** No custom `.onnx` or `.ppn` model file is present in the repository yet, and real microphone wake-word detection has **not** been claimed or verified on live mic hardware.
- **Verified Working Wake Path:** `CommandOrControl+Shift+A` global hotkey + Electron tray click + `/api/wake` (`wake`, `sleep`, `test_phrase`) synced to `local-agent` (`127.0.0.1:47821`) are verified live.

## 4. Privacy Invariants
- Standby wake detection is **disabled by default** (`wake_enabled: false`).
- `assertWakePrivacyInvariants()` enforces `cloudAudioStreamingAllowed === false` and `persistRawAudio === false`.
- Automatically pauses wake listening when the Windows workstation session is locked (`session_locked`).

For the pinned runtime, pretrained Hey Jarvis fallback and live acceptance procedure, see [Test and train a wake phrase](docs/TRAIN_WAKE_WORD.md). The phrase tester in Settings only matches typed text.

Browser dictation in ARC chat, Calendar and Agent requires the browser-specific cloud speech opt-in under AI Privacy. Audio may go to the browser provider, including Google. Standby ONNX audio stays local. Selecting Groq transcription for a wake command is a separate choice.
