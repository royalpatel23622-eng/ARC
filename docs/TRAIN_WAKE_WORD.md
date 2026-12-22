# Test and train a wake phrase

Install 64-bit Python 3.11 with the Windows Python launcher. From the repository root run:

```powershell
.\scripts\setup-wake.ps1
npm run wake:doctor
```

The setup downloads openWakeWord 0.6.0 and its pretrained Hey Jarvis model into the ignored virtual environment. Doctor opens the default microphone briefly and discards the samples. Start the rebuilt Windows agent and companion. Select openWakeWord in Settings → Agent, enable standby and save. Wait for microphone readiness. Say “Hey Jarvis” several times, then try unrelated speech and silence. Check that the orb wakes only on the intended phrase. Ctrl+Shift+A and the tray remain available.

## ARC arise

Use the [upstream automatic training notebook](https://github.com/dscripka/openWakeWord/blob/main/notebooks/automatic_model_training.ipynb). Choose “arc arise” as the target text, generate positive examples, train against negative speech and background noise, and export the ONNX model. Review the notebook's data destinations before supplying personal audio. Keep held-out owner recordings and similar-sounding negatives for local evaluation. Set ARC_WAKE_MODEL_PATH to the absolute ONNX path in the agent environment. Restart the agent, rerun doctor in that environment, save the wake settings, and repeat the listening and false-trigger tests in the owner's room. No custom model or live microphone result ships with ARC.

The pretrained models have separate license terms. See the [upstream project](https://github.com/dscripka/openWakeWord#license).
