<p align="center">
  <img src="docs/media/hero-banner.svg" alt="Kestrel — local-first desktop voice assistant that runs without an API key" width="880" />
</p>

<p align="center">
  <a href="#quick-start"><img alt="Node 20+" src="https://img.shields.io/badge/node-%E2%89%A520-2dd4bf?style=flat-square" /></a>
  <img alt="Electron 45" src="https://img.shields.io/badge/Electron-45.8.2-47848f?style=flat-square" />
  <img alt="SQLite schema v4" src="https://img.shields.io/badge/SQLite%20schema-v4-2dd4bf?style=flat-square" />
  <img alt="Platforms Windows macOS Linux" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-8ea8a2?style=flat-square" />
  <img alt="Telemetry none" src="https://img.shields.io/badge/telemetry-none-8ea8a2?style=flat-square" />
</p>

# Kestrel

Talk to your computer in English, Hindi or Hinglish — “Hey Kestrel, what's due tonight?”, “कल सुबह 9 बजे याद दिलाना”, “point at Save”, “start my work day”. Kestrel answers aloud, shows the details on screen, opens and navigates your apps, reads your screen, takes meeting notes, keeps reminders and clipboard history, and analyses files and designs.

**Kestrel works without an account and without an API key.** Time, maths, reminders, tasks, app controls and saved routines use fixed rules and the OS. Local speech recognition, wake detection, OCR and speech playback depend on installed models and voices. Open conversation, summaries, writing and design feedback require a language model. You can use a configured local model such as Ollama.

**Local** answers bypass language models. Weather, exchange rates and search still need internet access. **AI** answers use a language model, including when it runs locally.

No sign-in, no telemetry. Data stays on your computer unless you connect a cloud model or an online lookup.

See the [P0–P4 reference comparison](PRIORITIES.md), the [product and data flow](UNDERSTANDING.md), the [full feature and test matrix](VERIFICATION.md) and the [bug log](BUGS.md). Drag the thin top strip sideways or click it to open Perch.

### Try it in Perch

- In **Today**, plan a recurring task or set a travel alert. In **Meetings**, search by attendee, folder or transcript text. A transcript hit opens the matching line. Notes backups contain plaintext. Restore creates separate copies.
- In **Tools → Dictation preferences**, try the word pair `namaste = नमस्ते` and the native style. In **Teach a shortcut**, enter one example per line, such as `open Notepad`, `wait 1200`, `left notepad`. Use “preview work day” and “shortcut work day” with your chosen alias. Layout steps require one restored Windows app.
- **Guidance and undo** enables guide-only mode. Say “show numbers”, “point at four” or “watch for Ready”. The watch only reports a matching accessibility label. Say “stop” to cancel. “Undo reschedule” restores the last unchanged task schedule.
- **Privacy, models and cost** controls screen access and private model chat. Check the model route before sharing data. Window-only capture is available on Windows. F13–F15 pad bindings, mirror, wave-to-pause and ambient noise are optional.
- **Share with an MCP client** creates a 15-minute read-only snapshot. Copy the configuration only into a trusted local client with Node.js. Keep it private. Stop sharing to revoke further reads.

Use a separate profile for testing. See [Windows reproduction and limitations](VERIFICATION.md) before installing.

## Quick start

```bash
npm install     # install dependencies (Node.js 20+)
npm test        # run Node tests
npm start       # launch the desktop app
```

Verify startup and the database schema without opening the interactive UI:

```bash
npm run smoke   # startup, settings read, schema v4, key/token expiry summary (.smoke-data/)
npm run e2e     # Electron UI + IPC checks (.e2e-data/)
```

> If your shell sets `ELECTRON_RUN_AS_NODE=1`, clear it before running Electron (`npm start`, `npm run smoke`, or `npm run e2e`).

Both `.smoke-data/` and `.e2e-data/` are ignored by git and excluded from packaging.

## What works without an API key

Three kinds of work happen in Kestrel, and only the last one needs an AI key:

- **Runs locally, no key at all.** Fixed rules plus your operating system: instant, private, works offline.
- **Runs locally with an on-device speech or OCR model.** Still no API key. Voice needs a one-time speech model download; reading the screen uses the operating system's OCR.
- **Needs an AI key (or a local LLM).** Open conversation, writing, summaries, design judgement, and planning unfamiliar goals.

| Feature | Needs an AI key? | Works offline? | Notes |
| --- | --- | --- | --- |
| Drop a file on the companion / Perch, “analyze this file” | Text extraction: no. Summary: **yes** | Yes | Follow-ups by voice work on the last analysed file |
| Time and date — “what time is it”, “today's date” | No | Yes | Instant, exact |
| Maths and unit conversion — “17 plus 5”, “5 km in m” | No | Yes | |
| Timers and alarms — “set a 5 minute timer”, “५ मिनट का टाइमर लगाओ” | No | Yes | Saved in the local database, survive a restart |
| Reminders — recurring, snooze, complete, Hindi date words | No | Yes | “कल सुबह 9 बजे याद दिलाना” asks which “kal” you mean and remembers your answer |
| To-dos — add, list, complete | No | Yes | |
| Saved workflows and routines — “start my work day” | No | Yes | Open, type, copy, wait steps run locally. A step that asks the AI needs a key |
| Open, switch, close and reopen apps | No | Yes | Finds installed apps by name in English, Hindi or fuzzy spelling (`Notepad++`, `संगीत`) |
| “Reopen what I just closed” | No | Yes | |
| Search files and folders; open files, folders and URLs | No | Yes (websites need internet) | Common folders and folders you index |
| Browser tabs, back, scroll, keyboard shortcuts, typed text | No | Yes | |
| Volume, mute, brightness, media playback | No | Yes | |
| Clipboard history, file shelf, teleprompter, focus timer | No | Yes | Clipboard history is encrypted on disk |
| Read text on screen and copy it, or search the screen for a label | No (on-device OCR) | Yes | Reads what is visible with the operating system's OCR |
| Find a button by name, point at it, click it | No | Yes | Accessibility labels first, OCR second. Two matches are numbered on screen so you can say “second” |
| Rope and Stick guide overlays | No | Yes | Click-through, follows the target, retracts on click or `Esc` |
| Calendar events and meeting join links | No | Feeds need internet | Reads the `.ics` feed you connect |
| Meeting recording, transcript, notes and export | No (on-device speech) | Yes | Cloud transcription and summaries are optional |
| Wake word “Hey Kestrel”, mouse wiggle, companion nudge | No (on-device speech) | Yes | Push-to-talk and clicking always work; the speech model downloads once |
| “bas”, “stop”, “ruk jao” interrupt the current answer | No | Yes | Does not turn off hands-free or latch the panic stop |
| Web search with sources and news headlines | No | No — needs internet | Shows where each result came from |
| Weather — “weather in Delhi” | No | No — needs internet | Open-Meteo, named in the reply |
| Currency — “10 USD to INR” | No | No — needs internet | Frankfurter, named in the reply |
| Chat, writing, translation, summaries, meeting minutes | **Yes** — or a local LLM | Depends on the model | Gemini, OpenAI, Anthropic, Ollama, LM Studio and others |
| Analyse a file, a design or a Figma page | **Yes** — or a local LLM | Depends on the model | Text and media are still extracted locally first |
| Open-ended screen reasoning and multi-step plans | **Yes** — or a local LLM | Depends on the model | “Click Share” works without a key; working out an unfamiliar goal needs a model |
| Cloud speech-to-speech (Gemini Live, OpenAI Realtime) | **Yes** | Yes | Local speech recognition is the offline fallback |

> **Offline in one line:** local speech needs a one-time model download, then works with the network off. A local LLM (Ollama, LM Studio, llama.cpp, vLLM) also works offline once installed. Weather, currency, web search, news and calendar feeds need the internet.

When no key is configured and a request really needs a model, Kestrel says so plainly instead of failing silently — and the rest of the app keeps working.

## What's new

- **Number the foreground window** with “show numbers”, “नंबर दिखाओ” or “numbers dikhao”. Say “click 3” to act, just “three” to point, or “hide numbers”. Choices expire after 30 seconds. If the layout changes, show the numbers again.
- **Dictate literally** with “type karo”, “टाइप करो”, “dictate” or “type” followed by the words. To dictate without a prefix, focus a field, press Ctrl+Alt+Shift+D on Windows, speak, then press the shortcut again. Check Voice settings for the active shortcuts. Check the target field before starting.
- **Prompt locally** from Perch → Tools. Focus the script and use Space to pause, Home to restart or the up and down arrows to adjust speed. “Pause in silence” measures sound levels on this device. It can pick up background noise.

- **Local-first routing.** Every request is matched by fixed local rules first: known commands, utilities (time, maths, timers, reminders, to-dos), apps, files, clipboard and screen actions. Unmatched requests can use a model. A separately connected cloud realtime session streams audio while active.
- **Local or AI on every answer.** Chat and the floating companion show which one answered.
- **Speak or type in English, Hindi or Hinglish**, including “haan” / “nahi” (or “yes” / “no”) to approve or refuse a pending action, and “bas”, “stop” or “ruk jao” to interrupt.
- **One permission rule.** Kestrel asks only before closing a browser or sending a message or email. A request change or draft change cancels the send. Everything else runs at once and is written to the action log.
- **Pointing that survives real screens.** It finds button labels through accessibility first and OCR second, numbers identical buttons so you can pick one, and rechecks the window after you choose.
- **Meetings keep recording** while earlier segments are still being transcribed, and notes can be exported.
- **Keyless first start.** A fresh install with no keys shows no false “service outage” warning, and Gemini keys are validated before they are saved.
- **Reminders and clipboard choices continue after a restart**, and the per-app “visible” choice for Perch is remembered.
- **The AI can now act, not just talk.** With a model configured, Kestrel hands it a set of tools (`open_app`, `open_url`, `search_web`, `look_at_screen`, `click_text`, `type_text`, `get_time`, `create_reminder`, `get_clipboard`, `take_screenshot`). A request like “open Chrome, search for flights and open the first result” runs step by step: each tool call goes through the same permission policy and verification as a typed command, and the model sees the result before deciding the next step. Works with OpenAI-compatible, Anthropic and Gemini models (with a JSON fallback for models that don't support native tools) and in live voice sessions.
- **Drop a file anywhere on the companion or Perch** to analyse it, or say “analyze this file” (or “is file ko analyze karo”) to analyse the file you have selected in File Explorer or just dropped. Follow-up questions work by voice.
- **Smarter reminders.** “Set a reminder for 3 January at 4pm” works, the saved task keeps only the task (“call Priya”, not the time words), a bare “5 baje” picks the next sensible hour (17:00 rather than 05:00), and every confirmation states the weekday, date and time aloud.
- **Everyday grammar.** Fillers (“yaar”, “na”, “please”), Hinglish word order (“time kya hua hai”, “awaaz kam karo”), percentages (“15% of 2400”), small speech-recognition slips and casual screen questions (“what's on it”, “dekho ye kya hai”, “why is this button greyed out”) are all understood locally.
- **Voice defaults.** Live speech-to-speech is on by default and falls back to local Whisper automatically. The local speech model is chosen for your hardware (tiny, base or small) so Hindi and Hinglish recognition is better out of the box.
- **Analysis says what it read.** Every sheet of a workbook is read, long recordings are transcribed in chunks, and the reply lists the coverage when a file is too big to read completely.
- **Browser detection covers any installed browser.** Closing a browser you installed later (Comet, Arc, a Chromium build) still asks for permission, because Kestrel reads the browsers registered with your operating system.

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

- **Open, close, and reopen a discovered app**, plus **"reopen what I just closed"**.
- **"Show me how"** — points at the element with the guide, explains aloud one step at a time, and waits while you do it.
- **Direct steps** — say “click Share” or name an action. Walkthrough text is never executed.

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

- **Local-first command router:** fixed local rules run first; the AI is only asked when nothing local fits. No local feature waits on a key, and a failing key or an exhausted quota never breaks them.
- **AI tool calling with a real execution loop:** the model can act on the desktop step by step, through the same executor, permission policy and verification as typed commands.
- **“Local” and “AI” badges** on every chat and companion answer, so you always know whether your machine or a model replied.
- **Multi-provider AI routing:** Gemini, Anthropic, OpenAI, NVIDIA NIM, OpenRouter, FreeLLMAPI, Ollama, LM Studio, llama.cpp, vLLM, and custom OpenAI-compatible endpoints — with live key validation, model discovery, health checks, spending limits, quota warnings, and tier-safe failover.
- **Proactive key and token expiration tracking:** see [Key expiration & rotation](#key-expiration--rotation).
- **Languages:** English (`en`), Hindi Devanagari (`hi`, bundled `assets/fonts/NotoSansDevanagari.ttf`), and Roman Hinglish (`hinglish`) with 249 matching keys across all three locale files.
- **Activation triggers:** voice **"Hey Kestrel"** (on-device only; also recognizes configured greetings and start-addressed variants), global **mouse wiggle** (ignored while a button is held or in full-screen apps), and companion **nudge**, plus `CommandOrControl+Shift+D`. Each replies `"At your service, master."` once per session.
- **Local and realtime voice:** push-to-talk speech-to-text via a resident offline `faster-whisper` worker (SHA-256-pinned model download; English-only `.en` models rejected), OS text-to-speech (`windows-winrt-onecore` with `System.Speech` fallback on Windows; `say` on macOS; `espeak-ng`/`spd-say` on Linux), and optional cloud speech-to-speech with offline fallback.
- **Crash-safe SQLite recovery:** see [Database recovery ladder](#database-recovery-ladder).
- **Actions & app control:** open, close, and reopen a discovered app, "reopen what I just closed", guided "Show me how" walkthroughs, and directly requested actions — all behind one permission policy with an action log. See [How it acts on your computer](#how-it-acts-on-your-computer).
- **Analyze Anything:** screen, files (PDF, DOCX, PPTX, XLSX, CSV, images, code, video, audio), or a Figma design — answered briefly aloud with details on screen and follow-ups.
- **Safe automation rails:** password-field refusal, regex and Luhn secret filter, untrusted-content fencing, idle/focus guards, and a global kill switch (`CommandOrControl+Shift+Escape`).
- **Recall, routines, and daily tools:** zero-dependency text, markdown, code, DOCX, ZIP, and basic PDF ingestion with cited Q&A, scheduled local routines, focus guard, diary, local speaking coach, knowledge map, weekly overview, and replayable onboarding tour.

## Security model

- **Renderer isolation:** `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, strict CSP meta tags, and allowlisted IPC channels with real unsubscribe callbacks.
- **Encrypted local storage:** key protection uses Electron `safeStorage` when available; Perch data uses `safeStorage` or a `0600` AES-256-GCM fallback key (`perch.key`).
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

`.github/workflows/ci-build.yml` runs the test/packaging matrix across Windows, macOS, and Linux (Linux uses `xvfb`). See the verification matrix for platform coverage.

</details>

## Verification status

- **345 Node tests** and **47 Electron UI + IPC checks** pass on Windows.
- **CI** runs the tests, smoke tests, Electron checks and packaging on Windows, macOS and Linux.
- See [VERIFICATION.md](VERIFICATION.md) for what was actually run on a real desktop, prerequisites, and what is still untested (macOS/Linux runtime, live microphones, real email/chat delivery, live cloud accounts).

## Roadmap

> These are planned directions, **not built yet**. Nothing below ships until it is implemented, tested, and reflected in the feature list above.

### Near term
- **Cross-platform runtime testing:** verify macOS and Linux builds end to end.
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
