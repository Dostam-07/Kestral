<img src="assets/icons/128x128.png" alt="" width="62" align="left" />

# Kestrel

A desktop assistant for English, Hindi and Hinglish. Ask where a button is, let Kestrel point to it, then click it yourself or say **“click it.”** Use your voice, plan your day, take meeting notes, save routines and ask a model when you need one. **Everyday commands work without an account or API key.**

[Real-world examples](#real-world-examples) · [Quick start](#quick-start) · [Screen controls](#work-on-your-screen) · [Voice](#talk-to-kestrel) · [Perch](#plan-your-day-in-perch) · [Commands](#commands-at-a-glance) · [Privacy](#privacy-safety-and-approvals) · [Feature and OS results](VERIFICATION.md)

![Kestrel Assistant with a command box, file attachment, screen and voice controls](docs/media/home.png)

Kestrel shows a small **local** or **AI** badge on answers. Local rules run first. A model is used only for open questions, writing, summaries or unfamiliar plans. There is no sign-in and no telemetry. Data stays on your computer unless you connect a cloud model, share your screen with Live Voice, or use an online lookup.

## Real-world examples

### Find a button in an unfamiliar app

You opened a new invoicing tool and cannot find the right action.

1. Turn on **Guide only** in the companion. Kestrel points without clicking.
2. Say **circle Share**, **underline Save** or **note on Save: Keep a copy**.
3. Hover the mark and select **×**, or say **clear marks**, to remove it.
4. Turn off **Guide only**, name the control again and say **click it**. Kestrel checks the window and target again before it acts.

Try it in another language: **Share button kahan hai?**, **Save ko underline karo**, **इसे क्लिक करो**. If a control moved or the window changed, Kestrel refuses the stale request and asks for a fresh one. On Windows, **Independent** pointer mode can press supported accessible buttons without moving your mouse.

![Kestrel answering a unit conversion in the floating companion](docs/media/companion.png)

### Change your mind in the middle of a task

A workflow is running, but you want something else. You do not need to wait for it to finish.

- Say **instead, list todos** or **iske badle 17 plus 5**. Kestrel cancels the rest and starts the replacement.
- For a saved workflow, say **change step 2 to wait 1 second**, **skip next step** or **स्टेप 4 छोड़ो**. Only future steps change.
- In a model task, say **keep the summary, but add a chart**. Kestrel drops stale tool calls and keeps useful work.
- Pending approvals still need a separate **yes**, **haan** or **no**.

Finished steps keep their results. The saved workflow template stays the same. A started or missing step cannot be edited.

### Work hands-free without repeating the wake word

You are cooking, testing a build or giving a demo. Say **Hey Kestrel**, then keep talking. Follow-up commands work without the wake phrase again. Turn on **Settings → Voice → Hands-free activation → Continuous voice** to keep listening until you say **goodbye**, mute the microphone or stop.

If a task is going the wrong way, say **stop**, **bas** or **ruk jao**. Press **Escape** twice quickly while the companion or Dashboard is focused, or choose **Stop Current Task** in the tray. If you move the mouse or type during a protected desktop action, Kestrel pauses before the next step and resumes after you stop.

### Plan a busy morning and keep focus

Open **Perch** from the thin strip at the top of the screen. Select **Plan today**, add a task with a project, start **Focus 25 min** or mark the task **Complete**. Ask **aaj ka plan batao** to hear the day, or add a reminder by voice: **कल सुबह 9 बजे याद दिलाना**. **Wrap up** counts completed and open work.

![Perch planner with a task, meeting card and reminder card](docs/media/perch.png)

### Turn a meeting into notes you can use

In **Perch → Meetings**, start a recording after you get participants’ permission. Kestrel keeps timed notes, a local transcript, bookmarks and action items. Use a meeting template for a standup, customer call or interview, then export notes as Markdown. Search old meetings later instead of replaying the audio. Live call detection and automatic visual capture remain untested on Windows.

### Write and understand files with an optional model

Connect a provider in **Settings → Connections**, or use a local model such as Ollama. Drop a file on the companion or Perch and ask about it. Attach a file in **Analyze** for summaries, questions or feedback. **Custom instructions** can say **Use metric units.** or **Use Apple Mail for email.** Regular chats, action planners and Live Voice use them. Private chats and isolated drafts omit them. Instructions are preferences only; they never grant permission to act.

### Save a weekly routine once

Create a workflow with placeholders such as `{{meeting}}` or `{{client}}`. Run it from **Workflows** in the Dashboard or from a routine such as **start my work day**. Example steps:

```text
open https://example.com
wait 500
screenshot
ask Summarize top three priorities for {{meeting}}.
expect result
```

Open, copy, wait and screenshot steps run locally. An `ask` step needs a model. Kestrel asks before closing a browser or sending a message or email. You can edit, skip or replace steps while the workflow runs.

![Kestrel Workflows with two saved routines and a run panel](docs/media/workflows.png)

## Quick start

Use Node.js 22 and npm. Run these commands from the repository root.

```sh
npm ci
npm start
```

If your shell sets `ELECTRON_RUN_AS_NODE`, unset it before launching. The first install needs internet. Typed local commands are available immediately. Start with **12 km in miles**, **add todo Review the launch checklist** or **aaj ka plan batao**.

![Kestrel converts a distance, saves a to-do and lists it, all with local answer badges](docs/media/assistant.gif)

## Choose your guide

Kestrel starts with **Rope**. On first launch, select **Rope** or **Person** to watch the guide point to a sample Share button. Choose **Next** to save it. **Skip** keeps your last saved choice. The preview stays inside Kestrel and never clicks anything.

<img src="docs/media/guides.gif" alt="The onboarding preview switches between a person pointing at Share and a rope wrapping around Share" width="580" />

Already set up? Open **Settings → Guide** to switch instantly, or choose **Replay tour**. The floating companion follows the selected guide. **Perch → Tools → Emblem** also offers the original Kestrel icon and a moon. The dashboard has 17 views, six settings categories and eight settings groups.

![Kestrel Settings on the Guide tab with pointer, action speed and guide style choices](docs/media/settings.png)

## Work on your screen

Press **Ctrl + Enter** on Windows or Linux, or **⌘ + Return** on Mac, to toggle the companion from another app. Change the binding in **Settings → Guide**. Closing the dashboard leaves Kestrel in the tray.

- Turn on **Guide only** to point without clicking.
- Try **circle Share**, **underline Save** or **note on Save: Keep a copy**. Hover over the marked target and select **×** beside it. You can also use **Clear marks** or say **clear marks**.
- Ask **change the background to blue**, **make the text white**, **background ka rang green karo** or **reset overlay colors**. Names, hex values and Hinglish colour commands work. The choice is saved.
- If Kestrel finds several matches, choose a number. To act, turn off Guide only, name the control again and say **click it**. Kestrel checks the recent target again before acting. A changed or expired target needs a fresh request.

<img src="docs/media/marks.gif" alt="Kestrel circles Share, underlines Save and adds a Keep a copy note on Save in a sample project brief" width="620" />

**Read screen** uses local text recognition where available. **Ask screen** can use a vision model for unfamiliar layouts or questions. Local control relies on accessible names and visible text. Some apps expose neither.

On Windows, supported named buttons can be activated through UI Automation without moving your pointer. Kestrel checks the foreground window and button again first. **Settings → Guide → Desktop pointer** offers **Automatic** and **Independent**. Independent draws Kestrel’s own visible pointer, binds accessible controls in the active window and refuses unsupported mouse actions instead of moving your pointer. Other desktop actions can move the mouse. **Settings → Guide → Action speed** changes click and keyboard timing. **Perch → Tools → Guide animation** changes the pointer animation separately.

Say **stop**, **bas** or **ruk jao** to interrupt work and keep using the desktop. The task’s **Stop** button also cancels it. Press **Escape** twice quickly while the companion or Dashboard is focused, or choose **Stop Current Task** in the tray, to cancel the active task without locking desktop actions. **Stop all** locks Kestrel’s desktop actions until you click **Unlock desktop actions** in the companion or **Unlock actions** in the Dashboard. Unlocking allows new actions and leaves canceled tasks stopped. If you move the mouse or type during a protected desktop action, Kestrel pauses before the next step and resumes after you stop.

During a single workflow, desktop task or model response, try **instead, list todos** or **iske badle 17 plus 5**. The replacement starts after cancellation. Finish a pending approval separately. You can also change a running plan in place: **change step 3 to wait 1 second**, **skip step 4**, **skip next step** or **स्टेप 4 छोड़ो**. In a model task, **keep the summary, but add a chart** adjusts the remaining work and drops stale tool calls. Only future steps change. Completed steps keep their results, the saved workflow template stays unchanged, and a verification pair cannot be split. Changing a started or missing step is refused.

## Talk to Kestrel

- Open **Settings → Voice**. For local recognition, use a Python environment with `faster-whisper` and `numpy`, then choose **Install speech model**. The initial download needs internet. FFmpeg on PATH enables compressed audio conversion.
- Try **Hey Kestrel**, mouse wiggle or nudge with hands-free activation enabled. Use **Ctrl + Shift + Space** for push-to-talk or **Ctrl + D** inside the focused companion to switch voice input. Use Command in place of Ctrl on Mac. Settings shows the registered voice shortcuts.
- After a wake, follow-up voice commands run without the wake phrase again. Turn on **Settings → Voice → Hands-free activation → Continuous voice** to keep listening with no silence timeout until you say **goodbye**, mute the microphone or stop the task. You can also redirect a running task by voice, for example **change step 2 to wait 1 second** or **skip next step**.
- Choose a system voice and language. Recognition, pronunciation, wake accuracy and echo handling vary by microphone and installed language packs.
- Live Voice can use **Gemini Live**, **OpenAI Realtime** or offline **local Whisper**, chosen in **Settings → Voice**. Turn on **Share screen frames with Live Voice** to send periodic screen frames to the connected cloud provider for visual questions. This is off by default and follows the current screen scope and exclusions. Gemini Live receives image media chunks; OpenAI Realtime receives `input_image` items, so use a model that supports image input such as `gpt-realtime`. Live cloud behaviour and physical timing remain untested without credentials.
- Use the waveform button in the companion to mute hands-free listening. Live voice has a separate mute control.

## Plan your day in Perch

Open the thin strip at the top of the screen or choose **Open Perch**. Select **Plan today**, add a task and project, start a focus session or mark the task complete. **Wrap up** counts completed and outstanding work. Perch tabs cover **Today**, **Clipboard**, **Shelf**, **Meetings**, **Media** and **Tools**, and you can hide tabs you do not need.

![Perch schedules Prepare the team demo for today, marks it complete and shows one completed task](docs/media/today.gif)

**Meetings** stores recordings, timed notes and transcripts locally. Obtain participants’ permission before recording. **Clipboard** history is opt-in. **Shelf** keeps files and links handy. **Tools** includes a teleprompter, screen utilities and guide animation speed. **Calendar feeds** show events and join links from read-only ICS links.

## Meetings, notes and files

- **Meetings:** record with permission, add timed notes and bookmarks, use templates, keep transcripts and action items, and export notes. Local Whisper transcription works offline after the model is installed.
- **Clipboard and Shelf:** opt-in clipboard history and a file shelf on the Perch strip. Clipboard history is encrypted on disk.
- **Analyze:** attach or drop a file and ask about it. Text and media extraction runs locally first. Open-ended answers need a configured model.
- **Recall and Memory:** save notes, search past sources and keep useful facts. Private model chat omits prior chat, automatic fact extraction and message storage. Explicit saves and enabled recordings still save their own data.

## Commands at a glance

| Job | Try saying or typing | Needs a model? |
| --- | --- | --- |
| Time and date | **what time is it?**, **today's date** | No |
| Maths and units | **17 plus 5**, **12 km in miles**, **5 km in m**, **45 minutes in seconds** | No |
| Timers | **set a two minute timer**, **५ मिनट का टाइमर लगाओ** | No |
| To-dos | **add todo Review the launch checklist**, **list todos**, **complete todo 1** | No |
| Reminders | **कल सुबह 9 बजे याद दिलाना**, **Call Priya tomorrow at 5 pm**, **list reminders** | No |
| Plan and focus | **aaj ka plan batao**, **start my work day**, **plan today** in Perch | No |
| Apps and windows | **find app calculator**, **open Notepad** | No |
| Screen guidance | **circle Share**, **underline Save**, **note on Save: Keep a copy**, **clear marks**, **click it** | No |
| Weather and currency | **weather in Delhi**, **10 USD to INR** | No, but needs internet |
| Web search and news | Natural questions and headlines | No, but needs internet |
| Writing, summaries, open questions | Draft an email, explain a topic, summarize a file | **Yes**, or a local LLM |
| Live cloud voice | Gemini Live or OpenAI Realtime with tools | **Yes**; local Whisper is the fallback |

Every command also accepts common Hindi and Hinglish forms where the local parser knows them. If a command is not understood, Kestrel asks the configured model when one is available, or explains what is missing.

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

## Privacy, safety and approvals

Kestrel asks for confirmation before closing a browser or sending a message or email, including a recognized send click or Enter. Reply **yes**, **haan** or **no** beside the companion. Other supported actions run immediately. OS permission dialogs, recording consent and access to protected content are separate.

- **Stop and Stop all:** Stop cancels the current task and keeps desktop actions available. Stop all locks desktop actions until you unlock them. Double Escape and tray Stop Current Task cancel without locking.
- **Takeover:** Moving the mouse or typing during a protected desktop action pauses before the next step. Kestrel resumes after the user stops. Stop still cancels.
- **Stale targets:** A changed window, moved control or expired target is refused. Kestrel checks the target again before it acts.
- **Private windows:** Private or protected windows are excluded from screen context. Headless capture and model input filters reject private titles and credentials.
- **Local only:** Local-only mode stops realtime voice before the next frame and blocks cloud model routing. Explicit online lookups are separate.
- **Live Voice screen sharing:** Screen frames are off by default. When enabled, frames follow screen scope and exclusions, do not run in local-only or exam mode, and go only to the connected realtime provider.
- **Custom instructions:** Preferences can suggest an app or style. They cannot authorize an action or skip confirmation.
- **Data and keys:** Provider keys use Electron secure storage where available. Clipboard and meeting data have separate protection. Local databases, backups, exports and diagnostic logs can contain readable personal data. Keep profiles out of Git.
- **Content is data:** Content from screens, files, web pages and meeting transcripts is treated as data, not instructions. Custom controls can be difficult to identify. Supervise actions involving sensitive information.

## Development and checks

| Command | Purpose |
| --- | --- |
| `npm test` | Node regression suite (396 tests) |
| `npm run smoke` | Startup, storage and key status in a test profile |
| `npm run e2e` | Electron UI and IPC checks |
| `npm run gallery` | Exercise the actual UI and capture examples under `.e2e-data/preview` with FFmpeg |
| `npm run gallery -- --publish-media` | Regenerate the five screenshots and four GIFs in this README |
| `npm run pack` | Unpacked app under `dist/` |
| `npm run dist:win`, `npm run dist:mac`, `npm run dist:linux` | Build on the corresponding host |

Run Electron tests with `ELECTRON_RUN_AS_NODE` unset. Use an isolated profile; tests write to `.e2e-data/` and `.smoke-data/`. Optional overrides include `KESTREL_DATA_DIR`, `KESTREL_VOICE_PYTHON` and `KESTREL_POWERSHELL`.

The examples above were captured from Windows Electron renderers using sample input and an isolated profile. The GIFs condense typing and pauses. They show actual local responses and saved task state. No microphone recording or cloud provider was used for the examples. Live cloud providers, physical microphones, other display layouts and macOS/Linux desktops need native verification.

## Project documents and limits

- [Verification report](VERIFICATION.md) — feature matrix, Windows runs, test results and remaining platform limits.
- [Product map](UNDERSTANDING.md) — how the windows, command router, models, storage and safety rules fit together.
- [Priorities and Skydive comparison](PRIORITIES.md) — feature gaps, desktop assistant coverage and follow-up order.
- [Bug log](BUGS.md) — reproduced failures and their fixes.
- [Third-party notices](THIRD_PARTY_NOTICES.md) — providers, models and licenses.

Kestrel targets Windows, macOS and Linux. Current desktop checks ran on Windows. macOS and Linux require native verification. A local model is needed for offline AI answers. Custom app controls may not expose accessible names or OCR text. Hosted billing, usage credits and Skydive’s proprietary model speed belong to their services.
