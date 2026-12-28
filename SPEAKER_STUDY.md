# Speaker recognition investigation

Kestrel detects activation and transcribes speech. Its recording track distinguishes microphone from remote audio, which cannot establish who spoke. `src/voice_worker.py` runs transcription. `src/perch-meetings.js` assigns editable track labels. There is no enrolled identity model. [VERIFY] False accepts, misses and wake latency remain unmeasured on consenting speakers.

## Decision

Keep enrollment off and collect no samples by default. Evaluate a local embedding model only as an optional filter for accidental wake-ups. The [SpeechBrain ECAPA model card](https://huggingface.co/speechbrain/spkrec-ecapa-voxceleb) describes speaker verification and labels English. It doesn't establish suitability for Kestrel's Hindi, English or mixed-language wake phrases. [NIST SP 800-63B-4 §3.2.3](https://pages.nist.gov/800-63-4/sp800-63b.html#biometrics) excludes voice comparison from biometric authentication. Treat this as conservative design guidance. A similarity score must never authorize a send or browser close, create a yes, or mark a remote caller as the user.

## Enrollment and deletion experiment

1. Explicitly opt in on the device. Explain what the filter can and cannot prevent. Capture multiple prompted phrases across two sessions with distinct noise levels. Show the active input, allow immediate cancel and discard all audio after embedding. Use separate people and recording sessions to tune and evaluate a threshold.
2. Store a versioned local template with an OS-protected per-enrollment key. Disable enrollment if a protected key store is unavailable. Exclude templates, recordings and embeddings from logs, sync, backups, meeting notes and MCP. Test cancel, crash recovery and upgrade with an isolated profile.
3. On removal, stop scoring, discard buffers, remove the key and template, restart and verify the owner is no longer recognized. Obtain separate consent for any evaluation recordings. Never use a meeting or the system loopback track as enrollment.
4. Compare push-to-talk, wake-only and wake plus filtering. Use English, Hindi, mixed speech, short replies, other speakers, recorded playback, speakerphone, room noise and headset changes. Report misses and false accepts separately by language and condition. Keep playback separate from unrelated speakers. Record sample sizes and latency. A synthetic voice is insufficient.
5. Run `node test/score-speakers.js scores.json 0.8` with an independently selected threshold. Example input format `[{"language":"hi","condition":"headset","kind":"owner","score":0.91}]`. The numeric example only illustrates the file structure. Never label a missing denominator as zero error. The evaluator has no command or approval interface.

No voiceprints, third-party weights or evaluation audio were collected in this review. A live pilot requires consenting participants, a locally available model, and evidence from all three speech groups.
