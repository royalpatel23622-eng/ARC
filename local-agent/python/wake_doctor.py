import os
import sys
from pathlib import Path

def main():
    ok = (3, 10) <= sys.version_info[:2] <= (3, 12)
    print("Python", sys.version.split()[0], "(ARC uses a Python 3.11 virtual environment)")
    if not ok:
        print("Install Python 3.11 and run scripts/setup-wake.ps1.")
        return 1
    try:
        import numpy
        import onnxruntime
        import sounddevice as sd
        import openwakeword
    except ImportError as exc:
        print("Missing wake dependency:", exc.name, "- run scripts/setup-wake.ps1.")
        return 1
    fallback = Path(openwakeword.__file__).parent / "resources/models/hey_jarvis_v0.1.onnx"
    model = Path(os.environ.get("ARC_WAKE_MODEL_PATH") or fallback)
    try:
        openwakeword.Model(wakeword_models=[str(model)], inference_framework="onnx")
    except Exception:
        print("Model load failed. Run scripts/setup-wake.ps1 or correct ARC_WAKE_MODEL_PATH.")
        ok = False
    try:
        with sd.RawInputStream(samplerate=16000, channels=1, dtype="int16") as stream:
            stream.read(1280)
        print("Microphone delivered a frame. Spoken detection requires a live phrase test.")
    except Exception:
        print("Allow desktop microphone access in Windows Settings and select a working default input.")
        ok = False
    return 0 if ok else 1

if __name__ == "__main__":
    sys.exit(main())
