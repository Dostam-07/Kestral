# Kestrel verification report

**Windows x64** · Electron 45.8.2 · Kestrel 1.0.0 · schema 4. **396/396 Node tests** passed without skips. **48/48 Electron UI and IPC checks** passed. This release was tested on Windows. The macOS and Linux columns remain UNTESTED for this version. Earlier CI results at 8a54da9 are historical.

The [reference audit and priority list](PRIORITIES.md) records the original comparison and the [desktop update](PRIORITIES.md#desktop-assistant-update). The package contains the runtime through `7e3dff1`.

The unsigned Windows x64 installer at `dist/Kestrel Setup 1.0.0.exe` is 133,828,344 bytes. Its SHA-256 digest is `DB8F51BFC713D8EB92FD12A71368022838D5D787EA48BF974BFFF607BEC6F0E2`. The installer and executable both display the coral Kestrel bird. The packaged `assets/brand/mark.svg` matches the original in `d7402f4` byte for byte. The packaged executable passed startup with a clean profile, upgrade of legacy settings, encrypted restart and handling of corrupt settings without overwriting the original. The NSIS install and uninstall processes remain UNTESTED.

## Desktop update and regression checks

- The Skydive parity pass added overlay colour asks, double-Escape and tray current-task stop, pause on mouse or typing, custom instructions in action planning, and opt-in Live Voice screen frames. The offline companion `--skydive` check changed and reset colours, stopped a running workflow with two Escape presses and confirmed a later task ran. `--continuous` still passed after the changes. Live cloud screen streaming, provider image support and physical takeover timing remain UNTESTED.

- A new profile opened with Rope selected. The first-run test chose Person, used Next and Back, completed the tour, reloaded, replayed and skipped a new preview. Switching back to Rope in Settings updated the companion and Perch. The actual renderer exercised all six settings categories, eight settings groups, voice drawer and shortcut change, conflict and restore. Guide only stayed synchronized between Dashboard, Perch and companion. The [gallery run](test/gallery.electron.js) checked local answers, task creation and completion, and captured five screenshots and four GIFs. The GIFs contain 33 frames of guide selection, 52 of Assistant, 36 of Perch and 22 of screen guidance marks. The marks GIF used the real circle, underline, note and clear commands on a sample document window.
- In a controlled Windows application, “इसे क्लिक करो” invoked the recent Share button once without moving the pointer. Stale and repeated requests were rejected. Clicking × beside an annotation cleared it while the test application retained focus. The test placed a preview at the actual pointer and activated × in the renderer. Physical pointer travel and a second monitor remain UNTESTED.
- An offline workflow stopped before its next step. With Dashboard closed, ordinary stop and the task Stop button left actions available. An emergency stop stayed locked through “bas” until the companion unlock button was clicked. A separate Dashboard unlock check passed. Commands in this test entered through the final-text path.
- With the dashboard closed, the offline speech test used system-generated English audio. Whisper heard “Hey Kistrel” and activated. A nudge and a spoken time question produced a local time answer. The same audio was transcribed into meeting notes. A second process recovered the Hindi reminder, meeting and encrypted transcript. This used a controlled audio input. Physical microphones and ambient noise remain UNTESTED.
- Under load the idle timer stopped an active recognition job. The regression reproduced the failure with two pending requests and passed after the fix. The real Windows TTS and warm Whisper worker round trip took 14.9 seconds. See BUGS 67.
- An inert annotation containing “click Send” caused zero actions. Dismissing a mark or moving a target invalidated “click it”. A fresh Hindi follow-up clicked the fixture’s Share button exactly once. Browser-close denial worked in all four corners, at top center and docked. No message was sent.
- With a temporary authenticated loopback gateway, the revised router selected Qwen 2.5 1.5B for the private reply and isolated draft. Both yielded nonempty text and left chat history unchanged. Revoking the key blocked model chat while local arithmetic still worked. The tests also cover an empty answer and hosted providers behind loopback proxies.

## Follow-up run

Windows x64 · Intel Core i5-1235U · 8 GiB RAM · one display at 150%. Electron 45.8.2, development mode, fresh profile. The measurement started inside the Electron entry point, included application module loading, and ended after a successful renderer status round trip. It excludes launching the OS process. With Dashboard closed and a test audio device, ten one-second samples from Electron process metrics averaged **4.56% CPU and 602.39 MiB summed working set**. Shared pages can count more than once. Startup was **2,817 ms**. For 21 typed arithmetic IPC round trips, median was **0.80 ms**, 95th percentile **2.38 ms**. These exclude speech recognition, audible playback and model latency. A separate Windows window capture and OCR check took **2,968 ms**, including a 300 ms fixture focus wait. One generated 2,638 ms utterance took 5,629 ms to transcribe. These measurements describe individual runs.

- The UI sweep opened all 17 Dashboard views at 100–200% zoom with no reported horizontal overflow. It opened six Perch tabs, found a six-pixel collapsed strip and denied a browser-close request. It detected no unlabeled visible controls under its automated rule. Physical drag and screen-reader use remain UNTESTED.
- A privacy test initially lost focus and printed unrelated window text in a local test log. That output was removed. Repeating the test with the fixture handle rejected mismatches. Protected capture rechecks the window and preferences before releasing results. See BUGS 60.
- A real encrypted settings upgrade failed on its second start. Electron returns an object from [asynchronous decryption](https://www.electronjs.org/docs/latest/api/safe-storage#safestoragedecryptstringasyncencrypted). The store now parses the result field, supports key rotation and keeps a recovery copy on the first edit after a damaged file. See BUGS 61–62.
- Speech, camera and motion tests used controlled inputs. The no-key offline fixture blocked app networking, leaving the host online. Authenticated testing used a temporary bearer key on a loopback gateway with cached Ollama Qwen 2.5 1.5B. The first draft format returned empty content. The final structured draft returned non-empty text. Neither a private chat nor an isolated email draft appended to chat history. Draft quality, physical speech accuracy, live cloud accounts, Gemini and remote realtime remain UNTESTED.

## Runs and evidence

| Run | Setup | Observed |
| --- | --- | --- |
| A, no keys online | Fresh userData, zero configured providers, Dashboard closed | Time, arithmetic, timer, workflow, app discovery, to-do lifecycle and reminder clarification. Live [Open-Meteo](https://open-meteo.com/en/docs) and [Frankfurter](https://frankfurter.dev/) responses included their source. A Windows accessibility test numbered two Save buttons. A separate click on Share changed the fixture title. |
| A, no keys offline | Another clean profile, Chromium default session offline, host resolution disabled in Chromium, Node socket connects blocked in the app. Cached base Whisper. | Local commands ran. Weather and currency produced connection errors. The local speech and meeting paths decoded “What time is it right now?”. Idle wake succeeded with both “Hey, Kestrel” and the observed “Hey, Guest Trill” mishearing. A nudge and follow-up audio produced a time answer. OCR returned Save, Save and Share. A Hindi transcript selected the second accessible result. The LLM and realtime clients stayed unloaded. |
| B, authenticated real model | A temporary loopback endpoint enforced an ephemeral bearer credential in a separate profile and forwarded to cached Ollama Qwen 2.5 1.5B. No remote credentials or model download. | Discovery, inference probe and save succeeded. Dashboard closed. A writing request streamed a real AI response. Arithmetic produced 22 with no inference request both before and after revocation. An intervening conversation request failed authentication. Public search and news helpers returned three results each over the network without a provider key. |
| B, fault fixtures | Electron test server on loopback | Streaming, invalid endpoint, model selection, quota response and local routing with no subsequent inference call. Live Gemini, paid quotas and cloud realtime remain UNTESTED. |
| Restart and build | Real sql.js database closed and reopened. Windows build via npm run dist:win. | History decrypted and a missed repeat fired once. A second Electron process opened the offline voice profile and verified the Hindi reminder, completed meeting and decrypted transcript. The first build lost the last update on abrupt exit. See issue 47 for the fix. The NSIS installer is unsigned. Smoke coverage applies to the unpacked executable only. |

**Scope.** The offline block applied to the app, not the host or every subprocess. No actual browser was quit and no message or email was sent. Speech used Windows synthesis, WAV input and prerecorded test media. A silent test input device kept the real microphone out of the harness. Hearing the response, human EN/HI/Hinglish accuracy, physical wake gestures and acoustic echo suppression remain UNTESTED. Tests used isolated profiles. No personal profile migration was performed. A live online click changed the fixture title. Early repeat tests lost fixture focus and sometimes missed Save. The revised offline fixture verified one direct Share click, rejected a moved selection with no extra click, then verified one fresh numbered Share click. See BUGS.md for repeatability. No macOS or Linux runtime was available.

## Feature matrix

T0 uses rules and the OS. T1 adds local recognition or speech. T2 uses an LLM, even when hosted locally. Voice input or spoken output adds T1 to a T0 command. “Without key” means without a paid inference key. OAuth and Token denote additional account requirements. Offline capability assumes installed dependencies and locally available data. “Local LLM” and “Vision LLM” are conditional on a configured compatible runtime. “Local” on an answer describes routing, not network isolation.

**App** means the named path ran in Electron. **Unit** covers only the explicitly listed module or integration behavior. **Fixture** means controlled test data or a simulated service. UNTESTED is not a pass. One row can include both a verified operation and an untested remainder.

| Feature | Tier | Without key | Offline | Windows | macOS | Linux |
| --- | --- | --- | --- | --- | --- | --- |
| Tray, Dashboard, close-to-background, Beacon quick ask | T0 | Yes | Yes | App · Dashboard destroyed, companion stayed live | UNTESTED | UNTESTED |
| Perch tabs, display choice, position, collapse | T0 | Yes | Yes | App · grip height, move IPC, expand, collapse. Physical drag UNTESTED | UNTESTED | UNTESTED |
| Beacon docking, corner and click-through | T0 | Yes | Yes | Unit · geometry. App · consent hit test | UNTESTED | UNTESTED |
| Global shortcuts, including PTT and panic | T0 | Yes | Yes | App · alternate PTT registered. Panic fallback Ctrl+Alt+Shift+F12 and dictation Ctrl+Alt+Shift+D registered. Physical keys UNTESTED | UNTESTED | UNTESTED |
| Mouse wiggle, nudge, follow-up session | T0 | Yes | Yes | App · nudge IPC and settings. Unit · wiggle. Physical trigger UNTESTED | UNTESTED | UNTESTED |
| Wake phrase and local VAD | T1 | Yes | Yes | App · synthetic “Hey Kestrel” from idle. Live VAD UNTESTED | UNTESTED | UNTESTED |
| Push-to-talk and resident Whisper | T1 | Yes | Yes | App · synthesized English WAV decoded locally. Live microphone UNTESTED | UNTESTED | UNTESTED |
| Hindi and Hinglish speech recognition | T1 | Yes | Yes | UNTESTED · transcript tests only | UNTESTED | UNTESTED |
| System speech and language selection | T1 | Yes | Yes | App · Windows synthesized WAV and reply path. Human listening and Hindi voices UNTESTED | UNTESTED | UNTESTED |
| Voice settings migration, mute and repeat greeting | T0 | Yes | Yes | Unit · paired legacy flags. App · mute, wake and greeting | UNTESTED | UNTESTED |
| Stop, bas, ruk jao, panic and reset | T0 | Yes | Yes | Unit · cancellation and phrases. App · stopped a workflow via final text, then checked ordinary stop, panic, speech lock preservation and manual recovery with Dashboard closed. Acoustic interruption UNTESTED | UNTESTED | UNTESTED |
| Local voice install, pin verification and diagnostics | T0 | Yes | Cached | Unit · downloads and hashes. App · installed model detected | UNTESTED | UNTESTED |
| EN, Hindi and Hinglish UI and command normalization | T0 | Yes | Yes | Unit and App · mixed-script requests. Partial grammar | UNTESTED | UNTESTED |
| Typed and final transcript routing, partial speech, address filtering | T0 | Yes | Yes | App · interim approval ignored, unrelated turn dropped, known request executed | UNTESTED | UNTESTED |
| Answer badges and history | T0 | Yes | Yes | App · local on companion and Dashboard, AI on loopback conversation | UNTESTED | UNTESTED |
| Browser exit approval and denial | T0 | Yes | Yes | App · visible actionable card and voice-tagged refusal. Actual exit UNTESTED | UNTESTED | UNTESTED |
| Send approval, Enter, click and email shortcut | T0 | Yes | Yes | Unit · simulated chat, changing window and mail. Actual delivery UNTESTED | UNTESTED | UNTESTED |
| Spoken approval decisions | T1 | Yes | Yes | Unit · yes, haan, no, nahi. App · transcript. Microphone UNTESTED | UNTESTED | UNTESTED |
| Secret filters, sensitive fields, untrusted content, action log | T0 | Yes | Yes | App · secret blocked, workflow logged. Unit · planner boundaries and hands. Partial coverage | UNTESTED | UNTESTED |
| Time and date | T0 | Yes | Yes | App · time. Unit · date | UNTESTED | UNTESTED |
| Calculator and unit conversions | T0 | Yes | Yes | App · 17 plus 5 and km to m. Unit · expressions, temperature, mass | UNTESTED | UNTESTED |
| Timers and alarms | T0 | Yes | Yes | App · timer. Unit · alarm and scheduling. Sleeping PC wake UNTESTED | UNTESTED | UNTESTED |
| Reminders, recurrence, snooze, completion, restart | T0 | Yes | Yes | App · create, list, Hindi date and subject clarification and restart. Unit · DB reopened, one overdue alert | UNTESTED | UNTESTED |
| To-dos and task lifecycle | T0 | Yes | Yes | App · add, list, complete, create and run steps | UNTESTED | UNTESTED |
| Named saved workflows, cancel, resume and checkpoints | T0 | Yes | Yes | App · work-day wait and copy workflow. Unit · control flow. Ask steps need T2 | UNTESTED | UNTESTED |
| Scheduled routines and morning plan | T0 | Yes | Yes | Unit · scheduling. Long-running execution UNTESTED | UNTESTED | UNTESTED |
| Discover and search installed apps | T0 | Yes | Yes | Partial · async Start Menu retry returns Store apps (177 entries, Calculator). Unit · fuzzy names, Hindi, Notepad++ and UTF-8 listing. Load [VERIFY] | UNTESTED | UNTESTED |
| Open, switch, close and reopen discovered apps | T0 | Yes | Yes | Unit · execution paths. App · cancelled browser close. Live lifecycle UNTESTED | UNTESTED | UNTESTED |
| Search local files, indexed folders and common directories | T0 | Yes | Yes | Unit · indexing. Spoken file search UNTESTED | UNTESTED | UNTESTED |
| Open files, folders, latest files and reveal location | T0 | Yes | Yes | Unit · resolution. Shell launch UNTESTED | UNTESTED | UNTESTED |
| Open website, address or named site | T0 | Yes | Launch only | Unit · parsing. Browser navigation UNTESTED | UNTESTED | UNTESTED |
| Window switching, snapping, minimizing and maximizing | T0 | Yes | Yes | Unit · mapping. Live OS operations UNTESTED | UNTESTED | UNTESTED |
| Tab open, next, previous, close, restore and back | T0 | Yes | Yes | Unit · shortcuts. Live browser UNTESTED | UNTESTED | UNTESTED |
| Scroll, press keys, shortcuts and type literal text | T0 | Yes | Yes | Unit · parsing and guards. App · exact Unicode, punctuation and spacing typed into a focused field | UNTESTED | UNTESTED |
| Volume, mute and brightness | T0 | Yes | Yes | Unit · dispatch. Hardware effect UNTESTED | UNTESTED | UNTESTED |
| Media playback, track controls and now playing | T0 | Yes | Yes | UNTESTED · depends on OS and player | UNTESTED | UNTESTED |
| Battery, CPU, memory, keep awake and lock | T0 | Yes | Yes | UNTESTED · OS dependent | UNTESTED | UNTESTED |
| Focus timer and stopwatch | T0 | Yes | Yes | Unit · pause, resume, elapsed time. End notification UNTESTED | UNTESTED | UNTESTED |
| Focus guard, rules, history and proactive cards | T0 | Yes | Yes | Unit · logic. Desktop intervention UNTESTED | UNTESTED | UNTESTED |
| Screenshot, displays, region picker and color sampling | T0 | Yes | Yes | App · fixture capture. Unit · DPI transforms. Picker UNTESTED | UNTESTED | UNTESTED |
| Screen and region OCR, read and copy visible text | T1 | Yes | Yes | App · Windows OCR returned three labels. Full desktop copy UNTESTED | UNTESTED | UNTESTED |
| Windows, UI Automation, label search, point and click | T0 | Yes | Yes | Partial · actual Share click verified by title. Accessible Save selection passed several times, one later detection miss | UNTESTED | UNTESTED |
| Show numbers, hide, point or click by number | T0 | Yes | Yes | App · 3 visible marks, hide, stale layout refusal and fresh click. Up to 40 controls | UNTESTED | UNTESTED |
| Number words via OCR | T1 | Yes | Yes | Unit · word filtering. App · OCR acquired words. Forced OCR-only map UNTESTED | UNTESTED | UNTESTED |
| Literal dictation shortcut and target binding | T1 | Yes | Yes | App · transcript entered a real text field. Changed title blocked the next attempt. Physical mic hotkey UNTESTED | UNTESTED | UNTESTED |
| Cancel while microphone opens | T0 | Yes | Yes | App · immediate cancel left no recorder active | UNTESTED | UNTESTED |
| Ambiguous labels, numbered marks and follow-up | T0 | Yes | Yes | App · two marks, second chosen via “दूसरा” transcript | UNTESTED | UNTESTED |
| OCR fallback label targeting | T1 | Yes | Yes | App · local OCR boxes. Unit · matching. Forced OCR click UNTESTED | UNTESTED | UNTESTED |
| Rope and stick guides, target tracking and retraction | T0 | Yes | Yes | App · moving fixture, style change, retraction | UNTESTED | UNTESTED |
| Clipboard capture, exclusions, encrypted history, pin, search and pause | T0 | Yes | Yes | App · persisted pause flag. Unit · reopened encrypted records and filters. Continuous capture UNTESTED | UNTESTED | UNTESTED |
| Clipboard voice lookup, copy and paste shortcut | T0 | Yes | Yes | Unit · lookup. Target paste UNTESTED | UNTESTED | UNTESTED |
| File shelf, file references, compression and reveal | T0 | Yes | Yes | Unit · references and missing items. Compression UI UNTESTED | UNTESTED | UNTESTED |
| Teleprompter, scripts and content protection | T0 | Yes | Yes | App · pause, reset, live font, local meter and release on collapse. Unit · script persistence, silence threshold. Real room and capture protection UNTESTED | UNTESTED | UNTESTED |
| Scratchpad, color tool, data export and delete | T0 | Yes | Yes | UNTESTED · destructive controls untouched | UNTESTED | UNTESTED |
| Calendar ICS, events, alerts and timeline | T0 | Yes | Cache only | Unit · parsing and alerts. Loopback calendar. Live feeds UNTESTED | UNTESTED | UNTESTED |
| Join meeting URL | T0 | Yes | No | Unit · link extraction. Live joining UNTESTED | UNTESTED | UNTESTED |
| Meeting recording, pause, off record and local audio | T0 | Yes | Yes | App · start, add WAV, stop. Unit · segment queue. Loopback audio and long calls UNTESTED | UNTESTED | UNTESTED |
| Meeting transcription, local | T1 | Yes | Yes | App · Whisper decoded English offline. Second process recovered final transcript | UNTESTED | UNTESTED |
| Meeting templates, notes, evidence search, speakers and actions | T0 | Yes | Yes | App · templates and no-evidence response. Unit · rule-based extraction, review and reminder creation | UNTESTED | UNTESTED |
| Meeting bookmarks, visual history, call detection and notices | T0 | Yes | Yes | App · controls present. Live call and automatic visual capture UNTESTED | UNTESTED | UNTESTED |
| Meeting export and audio retention | T0 | Yes | Yes | Unit · Markdown and lifecycle. End-to-end PDF and DOCX UNTESTED | UNTESTED | UNTESTED |
| Local agent hook events, authenticated bridge and decisions | T0 | Yes | Yes | App · token rotation. Unit · ingest and timeout. External tool UNTESTED | UNTESTED | UNTESTED |
| Memory, notes, sessions and activity history | T0 | Yes | Yes | App · save note, session stats. Unit · filtering | UNTESTED | UNTESTED |
| Recall ingestion, text search and citations | T0 | Yes | Yes | App · indexed and searched local source | UNTESTED | UNTESTED |
| Multilingual daily brief | T0 | Yes | Yes | App · counts shown in Today. Unit · English, Hindi, Hinglish | UNTESTED | UNTESTED |
| First-run guide, preview, replay, Skip and Settings | T0 | Yes | Yes | App · chose Person, reloaded and changed back to Rope | UNTESTED | UNTESTED |
| Hover × beside an annotation | T0 | Yes | Yes | App · dismissed without moving focus or clicking underlying target. Unit · display edges and offsets | UNTESTED | UNTESTED |
| Accessible button invocation without pointer movement | T0 | Yes | Yes | App · Windows UI Automation invoked Share once after Hindi follow-up in Independent pointer mode with the pointer unchanged (--cursor). Unsupported mouse actions refused. Physical input can be needed elsewhere | UNTESTED | UNTESTED |
| Action speed | T0 | Yes | Yes | App · saved Deliberate. Unit · action delays and cancellation | UNTESTED | UNTESTED |
| Apply custom instructions in model chat | T2 | Local model | Local model | App · saved and cleared preferences. Unit · prompt inclusion and exclusions. Model adherence UNTESTED | UNTESTED | UNTESTED |
| Interrupt one model response with a new command | T2 | Local model | Local model | App · interrupted a local model with arithmetic and got 22. Unit · revised goal kept completed results once and dropped stale proposed calls | UNTESTED | UNTESTED |
| Assistant, navigation and settings | T0 | Yes | Yes | App · 17 views, six categories, eight groups, voice drawer, shortcut collision and recovery | UNTESTED | UNTESTED |
| Guide only and screen mark controls | T0 | Yes | Yes | App · synchronized across three renderers, Clear marks and typed dismissal | UNTESTED | UNTESTED |
| Named annotation and follow-up click via accessible text | T0 | Yes | Yes | App · inert note, moved target rejected, Hindi follow-up activated Share once. OCR fallback belongs to T1 | UNTESTED | UNTESTED |
| Redirect a saved workflow by text | T0 | Yes | Yes | App · English, Hindi and Hinglish replaced a waiting run. No subsequent steps completed | UNTESTED | UNTESTED |
| Edit a running workflow or task in place | T0 | Yes | Yes | App · --revise changed future steps, skipped one and rejected invalid edits. --continuous spoke “change step 2 to wait 1 second” mid-task; checkpoint and template matched expectations | UNTESTED | UNTESTED |
| Continuous voice follow-ups | T0 | Yes | Yes | App · --continuous enabled Continuous voice, ran two commands after one wake without the wake phrase, and returned to listening after replies. --continuous-settings saved the Hands-free checkbox through the UI, applied it to the running controller and restored it after reload; unit tests cover persistence and mid-session toggling | UNTESTED | UNTESTED |
| Overlay colour commands | T0 | Yes | Yes | App · --skydive changed background/text with ask commands, saved them and reset. Unit · English, Hinglish, hex, validation and rejected text | UNTESTED | UNTESTED |
| Double Escape and tray current-task stop | T0 | Yes | Yes | App · --skydive stopped an active workflow with two Escape presses and confirmed a later task could run. Unit · interval, repeat, modifier and typing-target rules. Tray item present. Physical Mac gesture UNTESTED | UNTESTED | UNTESTED |
| Pause protected loops on mouse or typing | T0 | Yes | Yes | Unit · computer-use paused before the next step, waited while active and resumed manually and automatically after idle. App · live pointer/keyboard takeover UNTESTED | UNTESTED | UNTESTED |
| Custom instructions in action planning | T2 | Local model | Local model | App · saved and cleared preferences. Unit · planner/system/realtime wording includes preferences without permission. Action adherence and live provider UNTESTED | UNTESTED | UNTESTED |
| Live Voice screen frames | T2 | Opt-in | Opt-in | Off by default; unit · Gemini media chunks and OpenAI input_image builders, connected send, local-only guard. Live cloud provider and real screen timing UNTESTED | UNTESTED | UNTESTED |
| Diary, draft, overview, knowledge map | T0 | Yes | Yes | App · diary save. Overview and map UI UNTESTED | UNTESTED | UNTESTED |
| Speaking coach transcript metrics and trends | T0 | Yes | Yes | App · local score. Trends UI UNTESTED | UNTESTED | UNTESTED |
| Tour, local feedback outbox, autostart | T0 | Yes | Yes | App · tour status. Autostart and feedback delivery UNTESTED. Outbox stays local | UNTESTED | UNTESTED |
| SQLite recovery, migrations, encryption and diagnostics | T0 | Yes | Yes | App · schema v4. Unit · corruption and restart tests | UNTESTED | UNTESTED |
| Key expiration, masking, model metadata and usage ledger | T0 | Yes | Cached | Unit and App · keyless profile, diagnostics and hook rotation | UNTESTED | UNTESTED |
| Web search and sourced results | T0 | Yes | No | App · DuckDuckGo returned three results. Opening fallback browser UNTESTED | UNTESTED | UNTESTED |
| News headlines, sources and article reading | T0 | Yes | No | App · three live headlines. Article reading UNTESTED | UNTESTED | UNTESTED |
| Weather | T0 | Yes | No | App · live Delhi weather, source Open-Meteo and offline error | UNTESTED | UNTESTED |
| Currency conversion | T0 | Yes | No | App · live USD to INR, source Frankfurter and offline error | UNTESTED | UNTESTED |
| Browser connector, URL validation and local debugging | T0 | Yes | Local tabs | Fixture · browser contract. Live debugging session UNTESTED | UNTESTED | UNTESTED |
| Code editor connector, workspace files, backups and Git | T0 | Yes | Yes | Unit · real workspace operations including backup and restore | UNTESTED | UNTESTED |
| Video connector, probe, trim, concat and transforms | T0 | Yes | Yes | Unit · real FFmpeg transforms and collision refusal. NLE integration UNTESTED | UNTESTED | UNTESTED |
| Docs connector, read and edit | T0 | OAuth | No | Fixture · API contract. Live account UNTESTED | UNTESTED | UNTESTED |
| Sheets connector, ranges, formatting and edits | T0 | OAuth | No | Fixture · API contract. Live account UNTESTED | UNTESTED | UNTESTED |
| Figma connector, metadata, exports and comments | T0 | Token | No | Fixture · REST contract. Live account and plugin bridge UNTESTED | UNTESTED | UNTESTED |
| File, archive, document, code and media extraction | T0 | Yes | Yes | Unit · supported parsers. Partial for scans and complex layouts | UNTESTED | UNTESTED |
| Image or scanned document text extraction | T1 | Yes | Yes | App · OCR fixture. Scanned PDF pipeline UNTESTED | UNTESTED | UNTESTED |
| Chat, writing, translation and unfamiliar requests | T2 | Local LLM | Local LLM | App · real Qwen 2.5 greeting streamed with AI badge. Broader quality UNTESTED | UNTESTED | UNTESTED |
| Specialists, generated task plans and multi-step execution | T2 | Local LLM | Local LLM | Unit · planning boundaries. End-to-end goal execution UNTESTED | UNTESTED | UNTESTED |
| Screen reasoning, walkthroughs, region questions and visual computer use | T2 | Vision LLM | Vision LLM | UNTESTED · requires compatible model. Literal actions tested separately | UNTESTED | UNTESTED |
| File, shelf, code, audio, video and design analysis with follow-ups | T2 | Compatible LLM | Local LLM | UNTESTED · extraction alone cannot judge a design | UNTESTED | UNTESTED |
| Generated summaries, meeting minutes, recall answers and coaching tips | T2 | Local LLM | Local LLM | UNTESTED · depends on model and feature settings | UNTESTED | UNTESTED |
| Cloud realtime conversation and optional cloud meeting services | T2 | No | No | App · keyless live voice fallback. Cloud UNTESTED | UNTESTED | UNTESTED |
| Provider validation, inference probes, discovery, quotas and failover | T2 | Local LLM | Local LLM | App · authenticated Qwen probe and 401. Fixture · 429. Unit · Gemini. Cloud UNTESTED | UNTESTED | UNTESTED |
| Desktop packaging and installer | T0 | Yes | Runtime | App · built unsigned NSIS x64 installer. Packaged smoke exit 0. Install and uninstall UNTESTED | UNTESTED | UNTESTED |

### Additional feature results

| Feature | Tier | Without key | Offline | Windows | macOS | Linux |
| --- | --- | --- | --- | --- | --- | --- |
| Browser-close and send authorization | T0 | Yes | Yes | App · consent rejected at six placements. Changed composer blocked after approval. Live send UNTESTED | UNTESTED | UNTESTED |
| Single dispatch and stop | T0 | Yes | Yes | App · covered Share received no further clicks. Paused workflow stopped. | UNTESTED | UNTESTED |
| Numbered targets and OCR conflicts | T1 | Yes | Yes | App · Hindi selection, expiry, layout change and zero clicks in guide-only mode. Unit · conflicting OCR | UNTESTED | UNTESTED |
| Task projects, schedule, recurrence and linked focus | T0 | Yes | Yes | App · one task ID across surfaces and restart, next occurrence created, one schedule undo | UNTESTED | UNTESTED |
| Bookmarks and screenshot strip | T0 | Yes | Capture only | App · saved web bookmark, refused file URL and rendered captured thumbnail. Second display UNTESTED | UNTESTED | UNTESTED |
| Meeting recovery and library | T0 | Yes | Yes | App · interrupted process, partial transcript, folders, versions, backup, separate restore, evidence jump and deletion. Long call UNTESTED | UNTESTED | UNTESTED |
| Local replacements, app styles and exact phrases | T0 | Yes | Yes | App · “close Chrome” typed literally, native word pair typed, changed input refused. App-specific casing UNTESTED | UNTESTED | UNTESTED |
| Alias, example steps, preview and replay | T0 | Yes | Local apps | App · Hindi alias, preview, repeat, wrong app blocked. Send example rejected | UNTESTED | UNTESTED |
| Window positioning | T0 | Yes | Yes | App · right half placement measured with actual Windows fixture. Restricted to restored main windows | UNTESTED | UNTESTED |
| Guide-only, outline and schedule undo | T0 | Yes | Yes | App · pointing instead of clicking, typing blocked, ordinary utility still worked. Outline pixel alignment UNTESTED | UNTESTED | UNTESTED |
| Screen exclusion, capture off, accessibility watch | T0 | Yes | Yes | App · exclusions blocked, foreground watch detected a label and stopped before subsequent notification | UNTESTED | UNTESTED |
| Window-scoped OCR | T1 | Yes | Yes | App · matched intended window and rejected other HWND. No desktop OCR clicks in window mode | UNTESTED | UNTESTED |
| Private model chat and usage | T2 | Local model | Local model | App · storage count unchanged, usage panel zero requests on clean profile. Actual cloud bill UNTESTED | UNTESTED | UNTESTED |
| Read-only MCP snapshot | T0 | Yes | Yes | App · stdio list and read, tool and URI refusal, revocation. Third-party host UNTESTED | UNTESTED | UNTESTED |
| ICS changes, travel lead and device check | T0 | Yes | Device check only | App · live loopback feed, title change, cancellation, alert timer, test input. OAuth sync unavailable | UNTESTED | UNTESTED |
| Draft-only email | T2 | Local model | Local model | App · actual structured local draft. No email sent | UNTESTED | UNTESTED |
| Speaker evaluation | T1 | Candidate local model | Candidate local model | Unit · evaluator arithmetic only. Enrollment and speaker recognition UNTESTED | UNTESTED | UNTESTED |
| Programmable buttons | T0 | Yes | Yes | App · F13–F15 registration and release. Physical pad UNTESTED | UNTESTED | UNTESTED |
| Camera mirror, emblems, noise and motion pause | T0 | Yes | Yes | App · controlled camera, synthetic left-to-right motion paused prompter, selected the optional bird emblem, muted audio lifecycle | UNTESTED | UNTESTED |
| Camera text | T1 | Yes | Yes | App · Windows OCR read a synthetic image. Physical camera UNTESTED | UNTESTED | UNTESTED |
| Camera questions | T2 | Local vision model | Local vision model | App · no-model refusal. Actual vision answer UNTESTED | UNTESTED | UNTESTED |
| Settings upgrade and recovery | T0 | Yes | Yes | App · legacy voice switches, encrypted reopening and damaged-file preservation. Installation over a user profile UNTESTED | UNTESTED | UNTESTED |

## Reproduction on Windows

Use a disposable desktop for the UI checks. The E2E workflow temporarily writes to the clipboard and restores prior text only. The companion test creates a temporary target window and clicks inside it. The keyed run requires an already-cached model and starts its own loopback Ollama process. All three harnesses use test profiles. Clear ELECTRON_RUN_AS_NODE first if set.

```powershell
npm.cmd test
foreach ($check in @('safety','approval-field','stop-run','corners','inventory')) {
  .\node_modules\.bin\electron.cmd test/companion.electron.js --offline "--$check"
  if ($LASTEXITCODE) { throw $check }
}
.\node_modules\.bin\electron.cmd test/performance.electron.js
foreach ($check in @('library','tools','personal','shortcut','undo','privacy','mcp','calendar','watch','upgrade','recovery','pad','mirror')) {
  .\node_modules\.bin\electron.cmd test/perch-workspace.electron.js "--$check" --mute-audio
  if ($LASTEXITCODE) { throw $check }
}
.\node_modules\.bin\electron.cmd test/layout.electron.js
.\node_modules\.bin\electron.cmd test/companion.electron.js --offline --screen-only --guide
.\node_modules\.bin\electron.cmd test/companion.electron.js --labels
.\node_modules\.bin\electron.cmd test/companion.electron.js --offline --voice
.\node_modules\.bin\electron.cmd test/companion.electron.js --offline --screen-only
# For --reopen use the companion-XXXXXX folder name printed by --voice.
.\node_modules\.bin\electron.cmd test/companion.electron.js --offline --reopen=companion-XXXXXX
.\node_modules\.bin\electron.cmd test/companion.electron.js --offline --dictate
.\node_modules\.bin\electron.cmd test/companion.electron.js --offline --cancel
.\node_modules\.bin\electron.cmd test/companion.electron.js --offline --prompter
.\node_modules\.bin\electron.cmd test/ui-sweep.electron.js --offline
.\node_modules\.bin\electron.cmd test/keyed.electron.js
.\node_modules\.bin\electron.cmd . --e2e --use-fake-device-for-media-stream --data-dir=./.e2e-data/new-profile
npm.cmd run gallery
.\node_modules\.bin\electron.cmd test/perch-workspace.electron.js --annotations
.\node_modules\.bin\electron.cmd test/companion.electron.js --offline --stop-run
npm.cmd run dist:win
.\test\windows-packaged.ps1
& '.\dist\win-unpacked\Kestrel.exe' --smoke --data-dir=./.smoke-data/packaged
```

[VERIFY] Before wider distribution, test global shortcut contention on a clean Windows desktop, run an actual install and upgrade, check announcement and approval behavior at the display edges with a live microphone, test Hindi dictation and long multi-track meetings, and verify each connector against an authorized test account. See [the bug log](BUGS.md) and [the product map](UNDERSTANDING.md).

## UI sweep (D) — Windows, fresh profile

The final offline run of `test/ui-sweep.electron.js` opened 17 of 17 Dashboard views and 6 of 6 Perch tabs. It checked scaling from 100% to 200% on one 150% display, a 6 px collapsed strip, a keyless time answer, denial of a browser-close request, and a weather connection error followed by working arithmetic. The automated label check found no visible control missing all of text, aria-label, title and id. This does not establish screen-reader accessibility. An eight-second idle sample reported main-process RSS 154 → 146 MB and CPU 344 ms. Multiple displays, an hour-long soak, sleep and wake, in-place installer upgrades, destructive controls and human microphone quality remain UNTESTED.
