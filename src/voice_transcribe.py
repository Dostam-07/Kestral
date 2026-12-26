"""Local speech-to-text helper for Kestrel.

Uses the installed `faster-whisper` Python package (MIT) with a locally cached
Whisper model (MIT, converted by Systran). It never downloads anything:
HF_HUB_OFFLINE=1 is set by the caller and local_files_only=True is passed.

Usage: python voice_transcribe.py <16k-mono-s16le.wav> <model> [language] [threads]
Prints one JSON object on stdout: {ok, text, language, duration, loadMs, transcribeMs}
or {ok: false, error}.
"""
import json
import sys
import time
import wave


def fail(message):
    print(json.dumps({"ok": False, "error": str(message)}))
    sys.exit(1)


def main():
    if len(sys.argv) < 3:
        fail("usage: voice_transcribe.py <wav> <model> [language] [threads]")
    wav_path, model_name = sys.argv[1], sys.argv[2]
    language = sys.argv[3] if len(sys.argv) > 3 and sys.argv[3] else None
    threads = int(sys.argv[4]) if len(sys.argv) > 4 and sys.argv[4].isdigit() else 0

    try:
        with wave.open(wav_path, "rb") as w:
            if w.getframerate() != 16000 or w.getnchannels() != 1 or w.getsampwidth() != 2:
                fail("audio must be 16 kHz mono 16-bit PCM")
            frames = w.readframes(w.getnframes())
    except Exception as exc:  # noqa: BLE001
        fail("cannot read wav: %s" % exc)

    if len(frames) < 3200:  # under 0.1 s
        fail("recording is too short")

    try:
        import numpy as np
        from faster_whisper import WhisperModel
    except Exception as exc:  # noqa: BLE001
        fail("faster-whisper or numpy is not installed: %s" % exc)

    audio = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0

    try:
        t0 = time.time()
        model = WhisperModel(model_name, device="cpu", compute_type="int8", local_files_only=True, cpu_threads=threads)
        load_ms = int((time.time() - t0) * 1000)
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
    except Exception as exc:  # noqa: BLE001
        fail("%s: %s" % (type(exc).__name__, exc))

    print(json.dumps({
        "ok": True,
        "text": text,
        "language": getattr(info, "language", language or ""),
        "languageProbability": round(float(getattr(info, "language_probability", 0) or 0), 3),
        "duration": round(float(getattr(info, "duration", 0) or 0), 2),
        "loadMs": load_ms,
        "transcribeMs": transcribe_ms,
    }))


if __name__ == "__main__":
    main()
