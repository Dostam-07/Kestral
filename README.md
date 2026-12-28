<img src="assets/icons/128x128.png" alt="" width="62" align="left" />

# Kestrel

A desktop assistant for English, Hindi and Hinglish. Ask where a button is, have Kestrel point to it, then decide whether to click it yourself or say **“click it.”** Everyday commands work without an account or API key.

[Choose your guide](#choose-your-guide) · [Quick start](#quick-start) · [Screen controls](#work-on-your-screen) · [Voice](#talk-to-kestrel) · [Feature and OS results](VERIFICATION.md)

![Kestrel Assistant with a command box, file attachment, screen and voice controls](docs/media/home.png)

## Choose your guide

Kestrel starts with **Rope**. On first launch, select **Rope** or **Person** to watch the guide point to a sample Share button. Choose **Next** to save it. **Skip** keeps your last saved choice. The preview stays inside Kestrel and never clicks anything.

<img src="docs/media/guides.gif" alt="The onboarding preview switches between a person pointing at Share and a rope wrapping around Share" width="580" />

Already set up? Open **Settings → Guide** to switch instantly, or choose **Replay tour**. The floating companion follows the selected guide. **Perch → Tools → Emblem** also offers the original Kestrel icon and a moon.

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
2. Try **circle Share**, **underline Save** or **note on Save: Keep a copy**. Hover over the marked target and select **×** beside it. You can also use **Clear marks** or say **clear marks**.
3. To change the guide colours, ask **change the background to blue**, **make the text white**, **background ka rang green karo** or **reset overlay colors**. Names, hex values and Hinglish colour commands work. The choice is saved.
4. If Kestrel finds several matches, choose a number. To act, turn off Guide only, name the control again and say **click it**. Kestrel checks the recent target again before acting. A changed or expired target needs a fresh request.

<br clear="right" />

**Read screen** uses local text recognition where available. **Ask screen** can use a vision model for unfamiliar layouts or questions. Local control relies on accessible names and visible text. Some apps expose neither.

On Windows, supported named buttons can be activated through UI Automation without moving your pointer. Kestrel checks the foreground window and button again first. **Settings → Guide → Desktop pointer** offers **Automatic** and **Independent**. Independent draws Kestrel’s own visible pointer, binds accessible controls in the active window and refuses unsupported mouse actions instead of moving your pointer. Other desktop actions can move the mouse. **Settings → Guide → Action speed** changes click and keyboard timing. **Perch → Tools → Guide animation** changes the pointer animation separately.

Say **stop**, **bas** or **ruk jao** to interrupt work and keep using the desktop. The task’s **Stop** button also cancels it. Press **Escape** twice quickly while the companion or Dashboard is focused, or choose **Stop Current Task** in the tray, to cancel the active task without locking desktop actions. **Stop all** locks Kestrel’s desktop actions until you click **Unlock desktop actions** in the companion or **Unlock actions** in the Dashboard. Unlocking allows new actions and leaves canceled tasks stopped. If you move the mouse or type during a protected desktop action, Kestrel pauses before the next step and resumes after you stop. During a single workflow, desktop task or model response, try **instead, list todos** or **iske badle 17 plus 5**. The replacement starts after cancellation. Finish a pending approval separately. You can also change a running plan in place: **change step 3 to wait 1 second**, **skip step 4**, **skip next step** or **स्टेप 4 छोड़ो**. In a model task, **keep the summary, but add a chart** adjusts the remaining work and drops stale tool calls. Only future steps change. Completed steps keep their results, the saved workflow template stays unchanged, and a verification pair cannot be split. Changing a started or missing step is refused.

## Talk to Kestrel

- Open **Settings → Voice**. For local recognition, use a Python environment with `faster-whisper` and `numpy`, then choose **Install speech model**. The initial download needs internet. FFmpeg on PATH enables compressed audio conversion.
- Try **Hey Kestrel**, mouse wiggle or nudge with hands-free activation enabled. Use **Ctrl + Shift + Space** for push-to-talk or **Ctrl + D** inside the focused companion to switch voice input. Use Command in place of Ctrl on Mac. Settings shows the registered voice shortcuts.
- After a wake, follow-up voice commands run without the wake phrase again. Turn on **Settings → Voice → Hands-free activation → Continuous voice** to keep listening with no silence timeout until you say **goodbye**, mute the microphone or stop the task. You can also redirect a running task by voice, for example **change step 2 to wait 1 second** or **skip next step**.
- Choose a system voice and language. Recognition, pronunciation, wake accuracy and echo handling vary by microphone and installed language packs.
- Live Voice can use **Gemini Live**, **OpenAI Realtime** or offline **local Whisper**, chosen in **Settings → Voice**. Turn on **Share screen frames with Live Voice** to send periodic screen frames to the connected cloud provider for visual questions. This is off by default and follows the current screen scope and exclusions. Gemini Live receives image media chunks; OpenAI Realtime receives `input_image` items, so use a model that supports image input such as `gpt-realtime`. Live cloud behaviour and physical timing remain untested without credentials.
- Use the waveform button in the companion to mute hands-free listening. Live voice has a separate mute control.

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

**Settings → Privacy & Models → Custom instructions** saves reply preferences and preferred apps for actions, such as “Use metric units.” or “Use Apple Mail for email.” Regular chats, action planners and Live Voice include these preferences in the model request. Private chats and isolated drafts omit them. Preferences cannot grant permission to act or bypass confirmation.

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
| `npm run gallery -- --publish-media` | Regenerate the two screenshots and three GIFs in this README |
| `npm run pack` | Unpacked app under `dist/` |
| `npm run dist:win`, `npm run dist:mac`, `npm run dist:linux` | Build on the corresponding host |

The examples above were captured from Windows Electron renderers using sample input and an isolated profile. The GIFs condense typing and pauses. They show actual local responses and saved task state. No microphone recording or cloud provider was used for the examples.

Optional overrides include `KESTREL_DATA_DIR`, `KESTREL_VOICE_PYTHON` and `KESTREL_POWERSHELL`. See the [product map](UNDERSTANDING.md), [feature comparisons](PRIORITIES.md), [bug log](BUGS.md), [test results and limitations](VERIFICATION.md) and [third-party notices](THIRD_PARTY_NOTICES.md). Current desktop checks ran on Windows. macOS and Linux require native verification.
