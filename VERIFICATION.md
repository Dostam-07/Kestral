# Kestrel verification report

**Windows x64** · Electron 45.8.2 · app 1.0.0 · schema 4. Baseline 296 tests passed. Final run **358/358 Node tests** and **47/47 Electron UI and IPC checks** passed. CI (tests, smoke, e2e, packaging) passed on Windows, macOS and Linux at 8a54da9. The separate app runs below are outside those counts. The packaged executable started with zero providers, no missing-key alert and exit code 0. The initial run found shortcut collisions. The revised build registered an alternate emergency shortcut. A successful suite does not establish full desktop compatibility.

The [reference audit and priority list](PRIORITIES.md) precedes the implementation. The Windows artifact contains the changes through `864ce87`. Local path `dist/Kestrel Setup 1.0.0.exe`, 133,813,525 bytes. SHA-256 `42AB91430946D73E59D7378DAF872D11F47BA2C0692D930EA6B8C63CF07EC492`. The fresh packaged profile reported zero inference providers and AI unavailable. The separate key audit includes the local Agent Watch hook token.

## Runs and evidence

| Run | Setup | Observed |
| --- | --- | --- |
| A, no keys online | Fresh userData, zero configured providers, Dashboard closed | Time, arithmetic, timer, study, workflow, app discovery, to-do lifecycle and reminder clarification. Live [Open-Meteo](https://open-meteo.com/en/docs) and [Frankfurter](https://frankfurter.dev/) responses included their source. A Windows accessibility test numbered two Save buttons. A separate click on Share changed the fixture title. |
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
| Stop, bas, ruk jao, panic and reset | T0 | Yes | Yes | Unit · cancellation and phrases. App · panic/reset. Acoustic interruption UNTESTED | UNTESTED | UNTESTED |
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
| Study import, deadlines, review, calendar, quests and brief | T0 | Yes | Yes | App · review, date rejection, save and bilingual brief | UNTESTED | UNTESTED |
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

## Reproduction on Windows

Use a disposable desktop for the UI checks. The E2E workflow temporarily writes to the clipboard and restores prior text only. The companion test creates a temporary target window and clicks inside it. The keyed run requires an already-cached model and starts its own loopback Ollama process. All three harnesses use test profiles. Clear ELECTRON_RUN_AS_NODE first if set.

```powershell
npm.cmd test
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
npm.cmd run dist:win
& '.\dist\win-unpacked\Kestrel.exe' --smoke --data-dir=./.smoke-data/packaged
```

[VERIFY] Before wider distribution, test global shortcut contention on a clean Windows desktop, run an actual install and upgrade, check announcement and approval behavior at the display edges with a live microphone, test Hindi dictation and long multi-track meetings, and verify each connector against an authorized test account. See [the bug log](BUGS.md) and [the product map](UNDERSTANDING.md).

## UI sweep (D) — Windows, fresh profile

The final offline run of `test/ui-sweep.electron.js` opened 18 of 18 Dashboard views and 6 of 6 Perch tabs. It checked scaling from 100% to 200% on one 150% display, a 6 px collapsed strip, a keyless time answer, denial of a browser-close request, and a weather connection error followed by working arithmetic. The automated label check found no visible control missing all of text, aria-label, title and id. This does not establish screen-reader accessibility. An eight-second idle sample reported RSS 140 → 129 MB and CPU 250 ms. Multiple displays, an hour-long soak, sleep and wake, upgrades, destructive controls and human microphone quality remain UNTESTED.
