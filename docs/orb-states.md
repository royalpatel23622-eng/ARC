# Orb visibility

The local agent publishes state changes. The Electron companion shows every state except sleeping.

| Current state | Event | Next state |
| --- | --- | --- |
| Sleeping or idle | Wake, hotkey, tray click, or microphone activation | Waking or listening |
| Listening | Speech missed | Listening with a retry message |
| Listening | Command captured | Thinking |
| Thinking | Approval needed or work begins | Awaiting approval or executing |
| Executing | Background microphone or browser status | Executing |
| Executing | Operation finishes | Success or error with a message |
| Success or error | Four seconds pass | Sleeping |
| Success or error | A new operation starts | Executing, with the old timer cancelled |

Speaking, paused and muted are visible voice states. An explicit dismissal hides the companion. Stopping an operation goes through the desktop stop handler.
