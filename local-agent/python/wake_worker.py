"""Local offline wake-word worker using openWakeWord (Apache-2.0) on Windows.
Never streams standby audio to external cloud endpoints or saves raw WAV frames.
Usage: python wake_worker.py <model1.onnx> [<model2.onnx> ...]
"""

import json
import sys

def emit(payload):
    print(json.dumps(payload), flush=True)

def main():
    model_paths = sys.argv[1:]
    if not model_paths:
        emit({"type": "error", "error": "No .onnx wake-word model paths provided."})
        sys.exit(1)

    try:
        from openwakeword.model import Model
        import sounddevice as sd
        import numpy as np
    except ImportError as exc:
        emit({
            "type": "error",
            "error": f"Missing local openWakeWord dependency ({exc}). Install: pip install openwakeword sounddevice numpy"
        })
        sys.exit(1)

    model = Model(wakeword_models=model_paths, inference_framework="onnx")
    emit({"type": "ready", "models": model_paths})

    def audio_callback(indata, frames, time_info, status):
        pcm = np.frombuffer(indata, dtype=np.int16)
        preds = model.predict(pcm)
        for name, score in preds.items():
            if float(score) >= 0.6:
                emit({"type": "wake", "phrase": name, "confidence": round(float(score), 3)})

    with sd.RawInputStream(samplerate=16000, blocksize=1280, dtype="int16", channels=1, callback=audio_callback):
        while True:
            sd.sleep(500)

if __name__ == "__main__":
    main()
