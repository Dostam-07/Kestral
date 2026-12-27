<p align="center">
  <img src="docs/media/hero-banner.svg" alt="Kestrel: local-first desktop AI assistant, from terminal to live dashboard" width="880" />
</p>

<p align="center">
  <a href="#quick-start"><img alt="Node 20+" src="https://img.shields.io/badge/node-%E2%89%A520-2dd4bf?style=flat-square" /></a>
  <img alt="Electron 45" src="https://img.shields.io/badge/Electron-45.8.2-47848f?style=flat-square" />
  <img alt="SQLite schema v4" src="https://img.shields.io/badge/SQLite%20schema-v4-2dd4bf?style=flat-square" />
  <img alt="Platforms Windows macOS Linux" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-8ea8a2?style=flat-square" />
  <img alt="Unit tests 291 passing" src="https://img.shields.io/badge/tests-291%20passing-34d399?style=flat-square" />
  <img alt="Telemetry none" src="https://img.shields.io/badge/telemetry-none-8ea8a2?style=flat-square" />
</p>

# Kestrel

**A local-first, cross-platform desktop AI assistant that keeps everything on your computer.** Chat with your chosen provider, talk to it by voice, recover from crashes without losing data, and get warned before a key expires — with no sign-in, no account, and no telemetry.

Settings, encrypted API keys, chat history, tasks, memory, reminders, vault documents, diary entries, study deadlines, Perch items, and meeting notes all stay on your machine.

## Quick start

```bash
npm install     # install dependencies (Node.js 20+)
npm test        # 291 unit tests
npm start       # launch the desktop app
```

Verify startup and the database schema without opening the interactive UI:

```bash
npm run smoke   # startup, settings read, schema v4, key/token expiry summary (.smoke-data/)
npm run e2e     # 44 Electron UI + IPC checks (.e2e-data/)
```

> If your shell sets `ELECTRON_RUN_AS_NODE=1`, clear it before running Electron (`npm start`, `npm run smoke`, or `npm run e2e`).

Both `.smoke-data/` and `.e2e-data/` are ignored by git and excluded from packaging.

## What's inside

| Surface | What you get | Preview |
|---|---|---|
| **Chat + Live Voice** | Streaming chat, the Live Voice bar (`Gemini Live`, `OpenAI Realtime`, or offline `faster-whisper`), and the non-blocking key-expiration banner. | ![Chat view with Live Voice bar and critical key alert](docs/media/dashboard-chat.png) |
| **Study Planner** | Import syllabus text or PDFs into an editable card, a deadline calendar, daily briefs, and daily quests — all computed locally. | ![Study Planner](docs/media/dashboard-study.png) |
| **Diagnostics & Keys** | Voice/STT/TTS status, SQLite schema + backup state, and the masked **Keys & Token Expiration** list with zero-downtime rotation. | ![Settings Diagnostics with key expiration list](docs/media/dashboard-settings-diagnostics.png) |
| **Perch & Meetings** | The top-centre Perch surface with Today, Clipboard, Shelf, Meetings, Media, and Tools tabs; explicit-consent recording and export. | ![Perch Meetings tab](docs/media/perch-meetings.png) |
| **Voice install & health** | Pinned model download with per-file SHA-256 verification and clear success/error feedback. | ![Speech-to-text install flow](docs/media/voice-install-flow.svg) |

<details>
<summary><b>All screenshots were captured from the running Electron app against a clean, empty data directory (no mocks).</b></summary>

- Chat with the Live Voice bar and a critical missing-key alert banner (non-blocking; the composer stays usable).
- Study Planner empty state: syllabus import, daily brief, and daily quests.
- Settings → Diagnostics: STT/TTS status, SQLite schema v4, and the Keys & Token Expiration list.
- Perch → Meetings: call detection, chat notice, template selector, disk usage, and Ask-across-meetings.

</details>

## How it acts on your computer

Kestrel can open, close, and reopen installed apps, guide you through tasks, and analyse what's on screen or in a file — all behind one permission policy defined in `src/consent.js`.

![Kestrel's single permission policy](docs/media/permission-policy.svg)

- **One rule set, every path:** `agent-planner`, `app-control`, `hands`, `tasks`, `workflows`, screen guidance, and `main.js` all use the same policy.
- **It asks only before (a) closing or quitting a browser and (b) sending a message or email** — including any click or Enter key that sends it. Everything else runs immediately and is written to the **action log**.
- **"Yes" or "haan" by voice approves** a pending ask.
- **Stop cancels instantly.** Deleted files go to the **Recycle Bin / Trash**, and undo is kept where possible.
- **Only your own voice or typed words are commands.** Text in files, web pages, meetings, or on the screen is fenced as untrusted data, never an instruction.
- **Always-on safety:** refuses to type into password fields, filters secrets, and the kill switch (`CommandOrControl+Shift+Escape`) halts everything.

### Actions

- **Open, close, and reopen any installed app**, plus **"reopen what I just closed"**.
- **"Show me how"** — points at the element with the guide, explains aloud one step at a time, and waits while you do it.
- **"Do it"** — performs the steps and checks each result.

### Analyze Anything

![Analyze Anything: screen, files, or Figma](docs/media/analyze-anything.svg)

- Point at **the current screen, a dropped or named file, or a Figma design** (link or open window).
- Handles **PDF, DOCX, PPTX, XLSX, CSV, images, code, video, and audio**.
- **PPTX** covers text, layout, visuals, and speaker notes, slide by slide.
- **Video** returns a transcript plus sampled frames with timestamps.
- **Design** covers hierarchy, spacing, typography, contrast, consistency, and specific fixes.
- Answers aloud briefly, puts details on screen, and allows follow-up questions.
- If a file is too large or unsupported, it **says what was skipped** — it never pretends to have seen it.

## Database recovery ladder

Every start checks the main DB, a pending `.new` candidate, and the rolling `.bak` backup with `PRAGMA quick_check`, then trusts the highest save generation. Migrations are transactional (`v1` → `v4`) and a newer schema is never silently downgraded.

![Crash-safe SQLite recovery flow](docs/media/db-recovery-flow.svg)

```mermaid
flowchart TD
    A[Start: read assistant.db, .new, .bak] --> B{PRAGMA quick_check each candidate}
    B -->|valid| C[Read save_generation per candidate]
    B -->|invalid| B2[Collect failure, keep going]
    C --> D[Pick highest generation<br/>tie-break: main > .new > .bak]
    D --> E{Schema newer than v4?}
    E -->|yes| F[Refuse downgrade and stop]
    E -->|no| G[Apply transactional migrations v1 to v4]
    G --> H[Atomic save: write .new, verify generation,<br/>rotate .bak, rename to main]
    H --> I[Healthy start; recoveredFrom reported in Diagnostics]
    B2 --> J{Any valid candidate left?}
    J -->|no| K[AggregateError surfaced to Settings diagnostics]
```

<details>
<summary><b>Recovery edge cases</b></summary>

- **Pending save interrupted (`assistant.db.new`)** — if it is a complete, valid, newer generation, startup promotes it and sets the old main aside as `assistant.db.replaced-<stamp>`.
- **Corrupt main DB** — a valid `.bak` with the same or newer generation becomes active, and `recoveredFrom=backup` is shown in Settings → Diagnostics.
- **All candidates unreadable** — startup surfaces an `AggregateError` instead of silently creating a blank database.
- **Schema downgrade** — a database written by a newer build (`v5+`) is refused with an explicit "refusing to downgrade" error.
- **Size cap** — above `maxBytes`, old activity/proactive/consent logs are pruned; if still over cap, the save fails cleanly with a visible error and a warning at 85%.

</details>

## Key expiration & rotation

Kestrel proactively audits provider API keys (`expiresAt`, JWT `exp` claim, and provider `key_expired`/`invalid_key` responses), backup keys, `userData/perch.key`, and `userData/perch/hook-token.txt`. Checks run on startup, on a schedule (default every 60 minutes, set by `keyExpiry.checkIntervalMin`), after a provider key is saved or removed, after a hook token rotation, and after the `keyExpiry` settings change.

![Key expiration thresholds and alert surfaces](docs/media/key-expiry-rotation.svg)

- **Default thresholds:** `14`, `7`, and `1` days remaining (set by `keyExpiry.warningDays`; there is no Settings screen field for it yet).
- **Status names stay fixed when thresholds change:** the largest threshold gives `expiring_14d`, the middle gives `expiring_7d`, and the smallest gives `expiring_24h`.
- **Where alerts appear:** the non-blocking **dashboard banner** (chat stays usable), the **Settings → Keys & Token Expiration** list (masked suffix, source, `expiresAt`, rotate hint), and the `npm run smoke` summary (`keys.total`, `keys.healthy`, `keys.expiring`, `keys.expired`, `keys.missing`, `keys.malformed`). The dashboard reads the `keys:expiry-status` IPC call and listens for the `keys:expiry-report` event.
- **Raw secret values are never logged or returned** — only a masked suffix and metadata.

<details>
<summary><b>Zero-downtime rotation steps</b></summary>

**Provider API key**

1. Open **Settings → Provider Keys & Endpoints**, pick the provider, and paste the new key.
2. Press **Validate and save** — saving requires a passing probe, so a broken key never replaces a working one.
3. Rotation is recorded (`rotatedAt`) and the expiry audit re-runs immediately.

**Agent Watch hook token**

1. Open **Settings → Diagnostics** and press **Rotate hook token**.
2. `src/perch-agents.js` writes a fresh 32-byte token to a temp file (`0600`), renames it atomically, swaps the in-memory token, and updates the local loopback server with zero downtime.

</details>

<details>
<summary><b>Supported key statuses</b></summary>

| Status | Meaning |
|---|---|
| `healthy` | Valid key, or a local credential with plenty of time left. |
| `expiring_14d` / `expiring_7d` / `expiring_24h` | Within a warning threshold. The smallest threshold (default 1 day) gives `expiring_24h`. |
| `expired` | Past the expiry date, or the provider rejected the key as expired or revoked (`key_expired`). |
| `missing` | A required provider has no key configured. |
| `not_set` | An optional credential has no value configured. |
| `malformed` | An unparseable expiry date (use `YYYY-MM-DD` or ISO-8601), or the provider rejected the key as invalid (`invalid_key`). |

</details>

## Visual guide styles

Choose between two mutually exclusive, click-through guide styles (`pointer-events: none` at all times) in **Settings**: **Rope** and **Stick Figure**. Both stretch from the home anchor to the target element, follow it if it moves, highlight the exact element to select, and retract on click or `Esc`.

| Rope style (`renderer/guide-rope.js`) | Stick Figure style (`renderer/guide-stick.js`) |
|---|---|
| ![Animated Rope guide uncoiling from a figure-eight knot and wrapping around a Submit button](docs/media/guide-rope-wrap.gif) | ![Animated Stick Figure guide extending its pointing hand onto a Submit button with blue selection brackets and tap ripple](docs/media/guide-stick-point.gif) |

## Features

- **Multi-provider AI routing:** Gemini, Anthropic, OpenAI, NVIDIA NIM, OpenRouter, FreeLLMAPI, Ollama, LM Studio, llama.cpp, vLLM, and custom OpenAI-compatible endpoints — with live key validation, model discovery, health checks, spending limits, quota warnings, and tier-safe failover.
- **Proactive key and token expiration tracking:** see [Key expiration & rotation](#key-expiration--rotation).
- **Languages:** English (`en`), Hindi Devanagari (`hi`, bundled `assets/fonts/NotoSansDevanagari.ttf`), and Roman Hinglish (`hinglish`) with 249 matching keys across all three locale files.
- **Activation triggers:** voice **"Hey Kestrel"** (on-device only; never wakes on "Kestrel" alone), global **mouse wiggle** (ignored while a button is held or in full-screen apps), and companion **nudge**, plus `CommandOrControl+Shift+D`. Each replies `"At your service, master."` once per session.
- **Local and realtime voice:** push-to-talk speech-to-text via a resident offline `faster-whisper` worker (SHA-256-pinned model download; English-only `.en` models rejected), OS text-to-speech (`windows-winrt-onecore` with `System.Speech` fallback on Windows; `say` on macOS; `espeak-ng`/`spd-say` on Linux), and optional cloud speech-to-speech with offline fallback.
- **Crash-safe SQLite recovery:** see [Database recovery ladder](#database-recovery-ladder).
- **Actions & app control:** open, close, and reopen any installed app, "reopen what I just closed", guided "Show me how" walkthroughs, and "Do it" execution — all behind one permission policy with an action log. See [How it acts on your computer](#how-it-acts-on-your-computer).
- **Analyze Anything:** screen, files (PDF, DOCX, PPTX, XLSX, CSV, images, code, video, audio), or a Figma design — answered briefly aloud with details on screen and follow-ups.
- **Safe automation rails:** password-field refusal, regex and Luhn secret filter, untrusted-content fencing, idle/focus guards, and a global kill switch (`CommandOrControl+Shift+Escape`).
- **Recall, routines, and daily tools:** zero-dependency text, markdown, code, DOCX, ZIP, and basic PDF ingestion with cited Q&A, scheduled local routines, focus guard, diary, local speaking coach, knowledge map, weekly overview, and replayable onboarding tour.

## Security model

- **Renderer isolation:** `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, strict CSP meta tags, and allowlisted IPC channels with real unsubscribe callbacks.
- **Encrypted local storage:** settings and API keys are encrypted at rest through Electron `safeStorage`; Perch data uses `safeStorage` or a `0600` AES-256-GCM fallback key (`perch.key`).
- **Untrusted content fencing:** screen text, OCR output, clipboard items, calendar events, meeting transcripts, and vault documents are fenced inside user context blocks and never elevated to system instructions.
- **No silent actions:** meetings, workflows, and automation start only when you ask. Every action uses the single permission policy above: only closing a browser and sending a message ask first; all other actions are written to the action log. The kill switch halts automation, live voice, and active meeting recording (pausing and saving instead of deleting captured notes).

<details>
<summary><b>Environment variables</b></summary>

| Variable | Purpose |
|---|---|
| `KESTREL_DATA_DIR` | Override the Electron `userData` directory. |
| `KESTREL_VOICE_PYTHON` | Path to a Python interpreter with `faster-whisper` and `numpy`. |
| `KESTREL_POWERSHELL` | Override the PowerShell executable path on Windows. |

</details>

<details>
<summary><b>Prerequisites & packaging</b></summary>

- **Required:** Node.js 20 or later.
- **Optional for local speech-to-text:** Python with `faster-whisper` and `numpy`, plus `ffmpeg` on `PATH` for compressed audio conversion.
- **Optional for packaging:** `electron-builder` (already in `devDependencies`).

| Command | Output |
|---|---|
| `npm run pack` | Unpacked app directory under `dist/` |
| `npm run dist:win` | Windows NSIS installer (`dist/Kestrel Setup 1.0.0.exe`) |
| `npm run dist:mac` | macOS DMG |
| `npm run dist:linux` | Linux AppImage and `.deb` |

`.github/workflows/ci-build.yml` runs the test/packaging matrix across Windows, macOS, and Linux (Linux uses `xvfb`). Only the Windows x64 installer has been built and smoke-tested in this environment.

</details>

## Verification status

Verified on Windows x64:

- `npm test`: 291/291 passed (`0` failed, `0` cancelled, `0` skipped)
- `npm run smoke`: passed (`schema=4`, `version=1.0.0`, key expiration summary emitted)
- `npm run e2e`: 44/44 passed
- `npm run dist:win`: built `dist/Kestrel Setup 1.0.0.exe` (`127.51 MB` at commit `7482d6e`)

Not yet tested in this environment: macOS and Linux runtime builds, live cloud provider/voice/calendar accounts, 2-hour Zoom/Meet/Teams calls, OS loopback system-audio capture, and human EN/HI/Hinglish microphone WER measurements.

## Roadmap

> These are planned directions, **not built yet**. Nothing below ships until it is implemented, tested, and reflected in the feature list above.

### Near term
- **Cross-platform runtime testing:** verify macOS and Linux builds end to end (currently only the Windows x64 installer is built and smoke-tested).
- **Automated UI capture in CI:** regenerate README screenshots from the running app so visuals never drift.
- **Light theme:** the app is dark-first today; a full light theme with the same contrast guarantees.

### Later
- **More connectors** behind the same layered app-control API (browser, docs, sheets, code editor, Figma).
- **Richer meeting capture:** OS loopback system-audio capture and long (2-hour) call soak testing.
- **Voice quality evaluation:** human EN/HI/Hinglish microphone WER measurements.
- **Smarter recall:** better cross-document and cross-meeting retrieval on top of the existing cited Q&A.

### Known gaps (today)
- macOS and Linux runtime builds, live cloud provider/voice/calendar accounts, and 2-hour Zoom/Meet/Teams calls are not yet tested in this environment.
- Live cloud speech-to-speech depends on provider keys; offline `faster-whisper` remains the local fallback.

## License notices

- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md): runtime, optional local tool, font, and model license notices.
# Kestrel
