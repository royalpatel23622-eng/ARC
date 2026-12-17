# ARC Voice Interaction (`ARC_VOICE_INTERACTION.md`)

## 1. Voice Session Lifecycle (`src/perception/voice-session/session-manager.ts`)
1. **Standby:** Microphone monitoring only active when explicitly enabled; unrelated speech is ignored.
2. **Wake (`"ARC arise"`):** Orb wakes (`waking` -> `listening`), greets `"I'm awake. What should I do?"`, and opens the active follow-up window (`standbyTimeoutMs`, configurable `10s–300s`).
3. **Follow-Up Commands:** Users can issue consecutive instructions without repeating the wake phrase during the active window.
4. **Action Confirmation:** Consequential tasks (`L2–L5`) enter `awaiting_approval` and speak confirmation prompts; messages/deletions require explicit approval.
5. **Sleep (`"ARC sleep"` / `"Go to sleep ARC"` / `"Stand by ARC"`):** Immediately stops active command capture and returns the overlay to standby.

## 2. TTS Cleaning & Continuous Safety
- Reuses `cleanTextForSpeech()` (`src/lib/ai/speech-cleaner.ts`) and `VoiceInactivityController` (`src/lib/ai/voice-workflow.ts`) so markdown symbols, raw JSON, and internal IDs are never spoken aloud.
