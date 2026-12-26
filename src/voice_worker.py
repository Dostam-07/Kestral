"""Resident local speech-to-text worker (JSON lines over stdin/stdout).

Keeps the faster-whisper model warm in memory across requests so push-to-talk
repeats run in a fraction of a second instead of reloading the model each time.
Uses local_files_only=True and never accesses the network.

Protocol:
  Request  (stdin):  {"id": 1, "cmd": "transcribe", "wav": "...", "language": "en"}
                     {"id": 2, "cmd": "ping"}
                     {"id": 3, "cmd": "quit"}
  Response (stdout): {"id": 1, "ok": true, "text": "...", "language": "en", ...}
"""
import json
import sys
import time
import wave


def emit(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()


def main():
    if len(sys.argv) < 2:
        emit({"ready": False, "error": "usage: voice_worker.py <model> [threads]"})
        sys.exit(1)
    model_name = sys.argv[1]
    threads = int(sys.argv[2]) if len(sys.argv) > 2 and sys.argv[2].isdigit() else 0

    try:
        import numpy as np
        from faster_whisper import WhisperModel
    except Exception as exc:  # noqa: BLE001
        emit({"ready": False, "error": "faster-whisper or numpy is not installed: %s" % exc})
        sys.exit(1)

    t0 = time.time()
    try:
        model = WhisperModel(model_name, device="cpu", compute_type="int8", local_files_only=True, cpu_threads=threads)
    except Exception as exc:  # noqa: BLE001
        emit({"ready": False, "error": "%s: %s" % (type(exc).__name__, exc)})
        sys.exit(1)
    load_ms = int((time.time() - t0) * 1000)
    emit({"ready": True, "model": model_name, "loadMs": load_ms})

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception as exc:  # noqa: BLE001
            emit({"id": None, "ok": False, "error": "invalid json: %s" % exc})
            continue
        rid = req.get("id")
        cmd = req.get("cmd")
        if cmd == "quit":
            emit({"id": rid, "ok": True, "bye": True})
            break
        if cmd == "ping":
            emit({"id": rid, "ok": True, "pong": True})
            continue
        if cmd != "transcribe":
            emit({"id": rid, "ok": False, "error": "unknown cmd: %s" % cmd})
            continue
        wav_path = req.get("wav") or ""
        language = req.get("language") or None
        try:
            with wave.open(wav_path, "rb") as w:
                if w.getframerate() != 16000 or w.getnchannels() != 1 or w.getsampwidth() != 2:
                    emit({"id": rid, "ok": False, "error": "audio must be 16 kHz mono 16-bit PCM"})
                    continue
                frames = w.readframes(w.getnframes())
            if len(frames) < 3200:
                emit({"id": rid, "ok": False, "error": "recording is too short"})
                continue
            audio = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
            t1 = time.time()
            segments, info = model.transcribe(
                audio,
                language=language,
                beam_size=1,
                vad_filter=True,
                condition_on_previous_text=False,
                no_speech_threshold=0.6,
            )
            text = " ".join(seg.text.strip() for seg in segments).strip()
            transcribe_ms = int((time.time() - t1) * 1000)
            emit({
                "id": rid,
                "ok": True,
                "text": text,
                "language": getattr(info, "language", language or ""),
                "languageProbability": round(float(getattr(info, "language_probability", 0) or 0), 3),
                "duration": round(float(getattr(info, "duration", 0) or 0), 2),
                "loadMs": 0,
                "transcribeMs": transcribe_ms,
            })
        except Exception as exc:  # noqa: BLE001
            emit({"id": rid, "ok": False, "error": "%s: %s" % (type(exc).__name__, exc)})


if __name__ == "__main__":
    main()
