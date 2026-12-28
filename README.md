# Kestrel

A desktop assistant for English, Hindi and Hinglish. Ask where a button is, have Kestrel point to it, then decide whether to click it yourself or say **“click it.”** Everyday commands work without an account or API key.

[Quick start](#quick-start) · [Screen controls](#work-on-your-screen) · [Voice](#talk-to-kestrel) · [Feature and OS results](VERIFICATION.md)

![Kestrel Assistant with a command box, file attachment, screen and voice controls](docs/media/home.png)

## Quick start

Use Node.js 22 and npm. Run these commands from the repository root.

```sh
npm ci
npm start
```

If your shell sets `ELECTRON_RUN_AS_NODE`, unset it before launching. The first install needs internet. Typed local commands are available immediately. Start with **12 km in miles**, **add todo Review the launch checklist** or **aaj ka plan batao**.

![Kestrel converts a distance, saves a to-do and lists it, all with local answer badges](docs/media/assistant.gif)

## Work on your screen

<img align="right" alt="Kestrel answering a unit conversion in the floating companion" src="docs/media/companion.png" width="320" />

Press **Ctrl + Enter** on Windows or Linux, or **⌘ + Return** on Mac, to toggle the companion from another app. Change the binding in **Settings → Guide**. Closing the dashboard leaves Kestrel in the tray.

1. Turn on **Guide only** to point without clicking.
2. Try **circle Share**, **underline Save** or **note on Save: Keep a copy**. Use **Clear marks** or say **clear marks**.
3. If Kestrel finds several matches, choose a number. To act, turn off Guide only, name the control again and say **click it**. Kestrel checks the recent target again before acting. A changed or expired target needs a fresh request.

<br clear="right" />

**Read screen** uses local text recognition where available. **Ask screen** can use a vision model for unfamiliar layouts or questions. Local control relies on accessible names and visible text. Some apps expose neither. Desktop actions can move your actual pointer and depend on focus, OS permissions and display scaling.

**Stop all**, **stop**, **bas** or **ruk jao** interrupts ongoing work. During a saved workflow, try **instead, list todos** or **iske badle 17 plus 5**. Kestrel stops the remaining steps before routing the new request. Completed edits stay in place.

## Talk to Kestrel

- Open **Settings → Voice**. For local recognition, use a Python environment with `faster-whisper` and `numpy`, then choose **Install speech model**. The initial download needs internet. FFmpeg on PATH enables compressed audio conversion.
- Try **Hey Kestrel**, mouse wiggle or nudge with hands-free activation enabled. Use **Ctrl + Shift + Space** for push-to-talk or **Ctrl + D** inside the focused companion to switch voice input. Use Command in place of Ctrl on Mac. Settings shows the registered voice shortcuts.
- Choose a system voice and language. Recognition, pronunciation, wake accuracy and echo handling vary by microphone and installed language packs.

## Plan your day in Perch

Open the thin strip at the top of the screen or choose **Open Perch**. Select **Plan today**, add a task and project, start a focus session or mark the task complete. **Wrap up** counts completed and outstanding work.

![Perch schedules Prepare the team demo for today, marks it complete and shows one completed task](docs/media/today.gif)

**Meetings** stores recordings, timed notes and transcripts locally. Obtain participants’ permission before recording. **Clipboard** history is opt-in. **Shelf** keeps files and links handy. **Tools** includes a teleprompter, screen utilities and guide animation speed.

## What works without an API key?

| Tier | Examples | Offline |
| --- | --- | --- |
| T0 · Rules and OS | Time, arithmetic, units, reminders, to-dos, focus, saved workflows, app and window controls, clipboard, file shelf, teleprompter, recording | Yes, for local steps |
| T0 · Internet services | Search, weather, currency, calendar refresh and meeting links | No. Results depend on the service |
| T1 · On-device recognition and speech | Wake detection, dictation, local transcription, OCR and spoken replies | Yes, after installing the needed models and voices |
| T2 · Language or vision model | Open questions, unfamiliar tasks, writing, summaries, file analysis and design critique | Only with a suitable local model |

The **local** badge means the deterministic or recognition path answered. A local command may still access an internet service. **AI** identifies model-generated answers, including those from a local LLM. A connector may separately require an account.

### Models and privacy

Use **Settings → Connections** to configure a local or hosted provider and **Validate and save** to test it. **Settings → Privacy & Models → Local only** restricts model routing. It does not turn off internet services. Cloud requests can include text, files, screen captures or audio. Check scope and exclusions before sharing a screen.

Kestrel asks for confirmation before closing a browser or sending a message or email, including a recognized send click or Enter. Reply **yes**, **haan** or **no** beside the companion. Other supported actions run immediately. OS permission dialogs, recording consent and access to protected content are separate. Content from screens, files, web pages and meeting transcripts is treated as data. Custom controls can be difficult to identify. Supervise actions involving sensitive information.

Provider keys use Electron secure storage where available. Clipboard and meeting data have separate protection. Local databases, backups, exports and diagnostic logs can contain readable personal data. Keep profiles out of Git.

## Development

| Command | Purpose |
| --- | --- |
| `npm test` | Node regression suite |
| `npm run smoke` | Startup, storage and key status in a test profile |
| `npm run e2e` | Electron UI and IPC checks |
| `npm run gallery` | Exercise the actual UI and capture examples under `.e2e-data/preview` with FFmpeg |
| `npm run gallery -- --publish-media` | Regenerate the two screenshots and two GIFs in this README |
| `npm run pack` | Unpacked app under `dist/` |
| `npm run dist:win`, `npm run dist:mac`, `npm run dist:linux` | Build on the corresponding host |

The examples above were captured from Windows Electron renderers using sample input and an isolated profile. The GIFs condense typing and pauses. They show actual local responses and saved task state. No microphone recording or cloud provider was used for the examples.

Optional overrides include `KESTREL_DATA_DIR`, `KESTREL_VOICE_PYTHON` and `KESTREL_POWERSHELL`. See the [product map](UNDERSTANDING.md), [feature comparisons](PRIORITIES.md), [bug log](BUGS.md), [test results and limitations](VERIFICATION.md) and [third-party notices](THIRD_PARTY_NOTICES.md). Current desktop checks ran on Windows. macOS and Linux require native verification.
