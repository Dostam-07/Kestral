# Kestrel reference audit and build order

## Skydive follow-up order

This pass compares [OpenAI's desktop guide](https://help.openai.com/en/articles/20001745-using-skydive-on-mac-and-windows) and [product overview](https://openai.com/index/meet-skydive/) with Kestrel’s implementation. The list below set the order for this build. See the [Windows results](VERIFICATION.md#desktop-update-and-regression-checks).

| Order | Work | Acceptance check |
| --- | --- | --- |
| P0 | Preserve takeover, approval and target identity during any new action path | Stop cancels pending input, duplicate names require selection and a changed target never receives a follow-up. |
| P1 | Act independently of the user pointer where the OS supports it | Exercise a real accessible button without moving the Windows mouse. Keep the existing checked click path for unsupported controls. |
| P1 | Mid-task direction changes | Interrupt a running task and apply a new explicit request after cancellation. Preserve approval and reject partial speech and stale runs. |
| P2 | Separate action speed from visual pace and model choice | Change actual input timing without changing guide animation, provider or model. |
| P2 | Custom instructions | Save user preferences locally. Apply them to relevant model requests and exclude them from isolated requests. |
| P3 | Restore the original icon and offer a first-run choice of rope or person | Preview both real guides, save with Next, reopen and change the companion from Settings. |
| P4 | Refresh real captures, coverage and release notes | Verify the README media, offline paths and Windows build. |

Hosted plan allowances and proprietary inference speeds belong to the hosted service. Kestrel uses the selected provider's capabilities. Kestrel does not support modifying arbitrary running plans in place, a parallel cursor across all applications, or acting on speculative speech. A replacement request must be final and explicit.

## Desktop assistant update

The comparison uses the public [Skydive controls](https://help.openai.com/en/articles/20001745-using-skydive-on-mac-and-windows) and [interaction overview](https://openai.com/index/meet-skydive/). The original eleven-product audit and implementation order follow below. The table records Kestrel behavior, including the limits of this Windows pass.

| Priority | Interaction | Kestrel coverage |
| --- | --- | --- |
| P0 | Take over or stop | Stop cancels the current task. Stop all requires manual unlock. Tray **Stop Current Task**, companion/Dashboard double **Escape** and Windows pointer-guard double Escape cancel without locking; a system-wide Mac gesture is not implemented. Mouse movement and keyboard activity pause active computer-use and app-control loops before the next step, then resume after idle. Guide only stays synchronized across Assistant, Perch and companion. |
| P1 | Open a compact assistant over another app | Toggle with Ctrl/Command + Enter. Settings → Guide offers alternate bindings, preserving the previous working one on conflict. Use Ctrl/Command + D in the companion for voice input. |
| P1 | Point, then act | A named local target can be followed by “click it” within 20 seconds while still active. The original foreground window and control must survive revalidation. Windows Independent pointer mode invokes supported accessible controls with a visible separate cursor and refuses unsupported mouse actions without moving the physical pointer. Other targets can require physical desktop input. |
| P2 | Explain visually | User-named circles, boxes, underlines and notes. Hover the marked target for ×, or use Clear marks. Ask for overlay colours in English, Hinglish or hex to change the caption background or text, then reset them; the choice persists. Freehand interpretation and arbitrary live video annotation are outside this pass. |
| P2 | Change direction mid-task | During one saved workflow, desktop task or model request, “instead, …”, “iske badle …” or “इसकी जगह …” cancels remaining steps and routes the replacement after the run exits. Running workflows also accept “change step N to …”, “skip step N” and “skip next step” in English, Hindi and Hinglish for future steps only; model tasks accept “keep …, but …” and drop stale proposed calls. Completed work, checkpoints and saved templates stay intact. Pending approvals require a separate answer. |
| P2 | Customize responses and actions | Custom instructions reach regular chats, action planners, tool-loop system prompts and Live Voice as preferences, never as permission. Private chats and isolated drafts omit them. Deliberate, Balanced and Fast set input delays, separately from guide pace and provider choice. |
| P2 | Mute and move | The waveform mutes hands-free listening. Live voice has separate controls. Drag the companion or use its corner and top-center presets. |
| P2 | Continuous voice execution | After one wake, follow-up voice commands run without the wake phrase. Settings → Voice → Hands-free activation → Continuous voice keeps the session listening with no silence timeout until goodbye, mute or stop; spoken mid-task edits steer the active run. |
| P2 | Share live screen with Live Voice | Opt-in **Settings → Voice → Share screen frames with Live Voice** sends periodic frames subject to screen scope and exclusions. Gemini Live gets media chunks; OpenAI Realtime gets `input_image` items and needs an image-capable model. Off by default. Live cloud provider behaviour is UNTESTED. |
| P3 | Feedback and exit | Kestrel saves feedback locally. Tray controls quit the app. There is no hosted feedback submission. |
| P3 | Reduce visual complexity | First launch previews the companion. Returning users go straight to Assistant. Library and More tools group secondary views. Voice controls and tour replay open on demand. Perch prioritizes tasks, upcoming meetings and reminders. The academic planner was retired by request. |
| P4 | Publish reproducible examples | Five screenshots and three GIFs recorded in isolated Electron renderers. See [README](README.md) and [test coverage](VERIFICATION.md). |

## Current pass

The numbered audit below records the original comparison. Use this table for the subsequent implementation and Windows test status. A Windows pass means the cited scenario ran. See [feature results](VERIFICATION.md) for platform and credential limits.

| Work | Implemented and exercised | Still open |
| --- | --- | --- |
| P0 1–2 | Single dispatch, live hit/occlusion and focused composer checks. One Share click in the fixture, none through its cover. Moving the focused input invalidated approval. | [VERIFY] A custom canvas may not expose a recipient or action. Live delivery was deliberately avoided. |
| P0 3–4 | Cancelled workflow and late callbacks, protected model input, private-window rejection with zero inference. Added scoped capture recheck and encrypted settings reopen fixes during P3. | [VERIFY] Remaining OS race between final check and injection, physical takeover and third-party connectors. |
| P1 5–8 | Async inventory retry, custom and Hindi shortcut discovery, numbered targets, stale and expired map rejection, exact literal input and same-window field checks. | [VERIFY] More display scales, actual non-Windows desktops and password fields in third-party apps. |
| P1 9–12 | Fallback hotkeys, ended microphone recovery, six approval placements, local/AI badges, timed segments, interrupted meeting restart, local-only disconnect and real authenticated local inference with revoked credential. | [VERIFY] Live multilingual speakers, echo, real device change, two-hour mixed audio, remote Gemini and realtime account tests. |
| P2 13–16 | Shared task IDs, project and schedule, recurring completion, linked focus, encrypted bookmarks, screenshots, per-display placement, prompter seeking and contrast, meeting search, revision history, notes import and export. | [VERIFY] Second physical monitor, keyboard-only survey, long recordings. Portable notes omit media and previous revisions. |
| P2 17–20 | Dictionary, exact expansions, app profiles, user-provided script pairs, typed examples, scoped aliases, preview/repeat, Windows layout, guide-only pointing, one schedule undo, optional frame, screen scope, exclusions, usage and private model chat. | Script conversion covers registered pairs. There is no passive action recorder, arbitrary drawing tool or general undo. Private chat does not disable explicit saves or activity records. |
| P3 21 | Read-only MCP list and read over stdio, rejected tool invocation and unknown URI, immediate revocation. | A pasted selection and an explicit snapshot. [VERIFY] Actual external client configuration. |
| P3 22 | ICS feed refresh diff, cancellation, travel lead, active timer, input check and isolated draft reply with local Qwen. | Google and Outlook accounts, live mail and OAuth sync unavailable. Feed comparison lives in memory and identifies events primarily by UID. |
| P3 23 | [Speaker study](SPEAKER_STUDY.md) and offline trial evaluator. | Enrollment and live false-accept measurements need consented samples. No biometric action authorization. |
| P3 24 | Windows per-window OCR, bounded accessibility watch, ten-second scoped frame hash, local grounding and process-independent watch cancellation. Window layout uses SetWindowPos without moving the pointer. | No reusable raw frame cache. [VERIFY] Background actions in other apps and window-scoped coordinate grounding. |
| P3 25 | Windows build, fresh profile, legacy migration, restart, corrupt-file recovery, startup and idle measurement. | [VERIFY] Actual NSIS installation and removal in a disposable VM, signed updates, device onboarding on physical hardware and other platforms. |
| P4 26 | Optional F13–F15 desktop bindings registered and released on Windows. | [VERIFY] Physical pad, mobile pilot, Apple services, Siri, watch and phone bridge require platform access and product decisions. |
| P4 27 | Opt-in camera mirror, one-frame local OCR, isolated vision questions, motion-based prompter pause, emblems and soft noise. | [VERIFY] Real device, vision model, real gestures and audio quality. Native widgets, OS cleanup and more languages remain separate work. |
| P4 28 | Retained Kestrel's approval rule and assets. No hosted accounts, payment gates or copied branding. | No external performance or reliability claim adopted. |

## P0 · Prevent unintended actions and false success

1. **A stale click can land in another app.** Partial, reproduced. Windows injected a Share click while the fixture title stayed unchanged. Bind a target to the original foreground window and the live control, check again at injection, respect user takeover, never retry a click blindly. A sent input is not proof of a successful action. Pass when a real fixture receives exactly one click and a second, moved or covered fixture receives none. See Opensky outcomes, Freefall readback and DeskDive target checks. Kestrel `src/main.js`, `src/hands.js`, `src/hands_win.ps1`.
2. **Approval belongs to one action.** Partial. Browser quit, chat delivery, Enter and labeled sends already have checks. Prevent any mismatch between a caller label and a real control from suppressing the decision. Revalidate focus, recipient context and the target after yes. A window title cannot authenticate a recipient. Keep the user's two approval cases. No additional prompts for ordinary actions. Kestrel `src/consent.js`, `src/action-executor.js`.
3. **Stop must invalidate outstanding work.** Partial. Cancellation epochs, the panic latch, mouse takeover in App Control and spoken interruption exist. Check the gap between dispatch and actual OS input, including old guide callbacks, slow PowerShell, pending voice and a workflow that is paused. Pass when no stale step runs after stop. DeskDive, Dive Makeup and OpenUltron motivate the test.
4. **Only user instructions can drive the machine.** Partial. The planner is isolated from retrieval and screen walkthrough prose is display-only. Recheck every alternate entry point, including meeting transcripts, remote tools and realtime audio. Keep screen strings, link metadata and files as data even when they contain an imperative. Protect private windows and secrets before network transmission. No unattended or externally approved mode.

## P1 · Make the main voice and screen loop dependable

5. **Recover from partial discovery.** Partial and intermittent. Calculator appeared repeatedly, then disappeared during a cold Windows scan. An asynchronous retry and UTF-8 parsing now exist. Verify that timeouts are distinguished from no match. Test a custom name, a non-Latin entry and a Store-only app. Kestrel `src/app-discovery.js`.
6. **Number visible controls on demand.** Missing. Current choices only disambiguate repeated names. Support “show numbers”, “click 4”, “दूसरा”, hide, timeout, stale layout rejection and sensitive-field filtering. Use accessibility first. OCR-only marks need meaningful words. Test the label-free command and a changed layout. OASIS, Opensky, Dive Makeup.
7. **Make screen capture repeatable.** Partial. Previous guide teardown is in place. The Share miss recurred after teardown. UI Automation and OCR have alternated between successive captures. Clear prior overlays, check display scaling and avoid taking action when sources disagree. Test one, duplicate, missing and occluded controls. Nūs and OpenClicky.
8. **Separate dictate from act.** Partial. `type` commands exist. Add a literal lane with its own push-to-talk behavior and cancellation. Preserve punctuation and Unicode. A dictated “close Chrome” must remain text. Retain password and secret checks. Yogurt, OASIS and OpenClicky.
9. **Keep the voice loop available.** Partial. The second instance could not claim the defaults. An alternate PTT registered. Show a collision, usable alternative and the actual listening state. Test live EN, Hindi and Hinglish wake, interruption, device loss and echo with Dashboard closed. Synthetic samples alone are insufficient.
10. **Make prompts and answers visible on every surface.** Partial. Retain companion approval, number overlays and local/AI badges. Check display edges, docked placement, live transcripts and specialist/tool results. Show which service sees the screen or hears audio. Avoid representing an internet lookup as offline.
11. **Trustworthy meeting capture.** Partial. Preserve microphone and system track timing, mark gaps and partial results, recover interrupted sessions and provide a visible indicator through pause and off-record periods. Run a two-hour call, device change and crash/reopen test. Yogurt's audio gap handling is a useful reference.
12. **Confirm keyless and key-failure behavior per build.** Partial. No-provider, offline and revoked-key tests exist. Check forced local models, configured cloud outages, stale catalog entries, pinned Gemini, realtime failover, install and upgrade behavior. Use actual accounts only when supplied.

## P2 · Match everyday workflows

13. **Perch planning.** Partial. Add inbox, quick task entry and completion, task-linked focus, projects, recurring due dates, today and week views, rescheduling, plan-day and wrap-up. Test persisted task IDs across Dashboard, companion, Perch and restart. NotchOwl.
14. **Perch utilities.** Partial. Add named web bookmarks, a screenshot strip, quick-copy actions and per-display placement. Verify drag, keyboard access and hide behavior without covering tabs. Keep clipboard capture opt-in.
15. **Prompter.** Partial. Make voice-follow work without browser speech services, add live speed and type controls, pause/resume/reset, keyboard controls, contrast and exact position. Keep script storage, mirroring and best-effort protection. Verify silence pauses scroll without transmitting audio. NotchPrompter.
16. **Meetings library.** Partial. Add folders, searchable attendees and transcript snippets, jump-to-evidence timestamps, source links, note versions, import, backup and restore. Show uncertainty in speaker attribution and distinguish call detection from manual recording. Yogurt.
17. **Personalized dictation.** Missing. Local replacement dictionary, exact-trigger expansions, per-app styles, Roman or native script preference and private mode. Do not silently retain dictated audio. OpenClicky and OASIS.
18. **Reusable control.** Partial. Workflow checkpoints exist. Add named command aliases, teach-by-example steps, app-specific profiles, window layout launch, short follow-up commands, preview and safe replay. A recorded message send still requires fresh approval. Opensky and OASIS.
19. **Guidance and correction.** Partial. Add a persistent guide-only mode, undo for verifiably reversible actions, per-step outcomes, optional drawings, anchored annotations and a manual takeover path. Avoid announcing a rollback for an irreversible step. Freefall, DeskDive, Dive Makeup and OpenClicky.
20. **Continuity and privacy.** Partial. Add a plain-language local versus remote panel, per-app exclusions, no-history sessions, capture scope and visible model cost. Local model capability checks should distinguish speech recognition from a vision model.

## P3 · Integrations and larger engineering work

21. **Read-only MCP.** Missing. Kestrel's authenticated event hook is not an MCP server. Provide user-scoped, opt-in, read-only resources for tasks, current selection and meeting evidence first. No remote approvals. Evaluate tool execution separately against P0. Yogurt, NotchOwl, Freefall, DeskDive and Dive Makeup.
22. **Calendar and communications.** Partial. ICS and join links exist. Google and Outlook account sync, change detection, travel time, pre-call checks and draft-only inbox assistance need separate access and account testing. Never use a calendar description as an automation instruction.
23. **On-device speaker recognition.** Missing. A wake phrase alone cannot tell who spoke. Investigate opt-in local enrollment with deletion and false-accept testing. Never count a voice score as an approval. OpenUltron.
24. **Advanced desktop operation.** Partial. Investigate app-native background actions that preserve cursor position, per-window capture, bounded watch conditions, local visual grounding, timestamped frame caching and shell-independent cancellation. Benchmark before promising a latency figure.
25. **Setup and distribution.** Partial. Verify clean installs, upgrades, uninstall, recovery, signing, updates, permissions and device onboarding on each target. Measure idle CPU, memory, startup and input-to-answer times on stated hardware. No architecture rewrite follows from a native app's size claim.

## P4 · Optional or outside the desktop brief

26. **Other devices.** Missing. Android pilot, iOS and watch capture, Apple Reminders and Siri sync, companion hardware buttons and a phone-to-desktop bridge depend on a product decision.
27. **Adjacent experiences.** Missing. Camera questions, hand gestures, multiple character skins, ambient sounds, native widgets, operating-system cleanup and a broad language rollout are separate opt-ins. Specific platform integrations merit separate testing.
28. **Deliberate exclusions.** Do not copy hosted accounts, pricing, subscription requirements, branding, source assets, or approval modes that contradict Kestrel's rule. Reference latency, download size, supported languages and reliability claims are not Kestrel benchmarks.

## Build progress after the list

The ordered list above was committed at `5f595d9` before these changes. The descriptions preserve the baseline. Each row below identifies what changed in the first build and what still needs work. See [actual test scope](VERIFICATION.md) and [defect reproductions](BUGS.md).

| Priority and item | Delivered | Remaining work or uncertainty |
| --- | --- | --- |
| P0 1–2 | `894ea3a` binds Windows clicks to the foreground and checks the hit window and label. `2c88c78` covers embedded Enter and approved keyboard targets. | [VERIFY] Same-window recipient changes, occlusion in other toolkits, actual mail and browser sends. No message was sent in tests. |
| P0 3 | `1466659` stops batches, cancels concurrent helpers and prevents planner replay. `917edf9` cancels pending mic opens and stale transcripts. | [VERIFY] Physical takeover in other apps, suspended workflows and every long-running callback. |
| P0 4 | `c31cfed` removes independent live tool dispatch, limits clipboard access, scans observations and ends action calls after reading screen or clipboard text. | [VERIFY] Alternate automation paths and cloud transcript timing. A nearby speaker can still be heard. |
| P1 5–7 | `126c1f1` preserves pointing verbs. `2bf974d` adds number, hide, point, click, source and layout checks. The Windows run found Calculator and refused changed choices. | Cold-start discovery remains intermittent. [VERIFY] Non-Latin Store entries, forced OCR clicks, multiple displays and repeated long runs. |
| P1 8–10 | `1f8afb3` adds fallback shortcuts, `9b8a757` adds a separate dictation toggle and literal multilingual text. Tested a real field and a changed window. | [VERIFY] Human speech, same-window field changes, device loss, acoustic echo, edge placement and badges outside chat. |
| P1 11 | `864ce87` saves completed notes before discarding audio. Another Electron process recovered the transcript with the network blocked. | [VERIFY] Multi-hour capture, traceable gaps, a crash during recording, loopback tracks and speaker identification. |
| P1 12 | Real authenticated local inference, revoked credential, keyless online and app-offline passes. `293c192` fixes plural commands and timed reminder clarification. | [VERIFY] Live Gemini, other hosted services, quota exhaustion against real accounts and upgrades. |
| P2 15 | `3a711b5` adds offline sound-level scrolling, live settings, pause, restart and keyboard controls. | Sound levels respond to room noise. Word tracking, further layout options and tested capture protection remain open. |
| P2 13–14, 16–20 and P3–P4 | Existing coverage is described below. The Windows build was packaged and checked separately. | Planning views, library upgrades, integrations, speaker verification and device expansion are backlog items. Item 28 is deliberately excluded. |

## Coverage at the start of this comparison

Baseline reviewed at `8fce637`. The checkout includes an open-mic addressee guard, hardware-selected speech model, native and JSON tool loops, browser registration checks, file drop and a UI sweep. These count as existing work. The verification file also records older CI evidence for macOS and Linux, which is distinct from a hands-on run of the current build.

The audit covers ten public default-branch file inventories, their READMEs, 51 selected implementation files and one product site. It is a static source comparison. I did not install or execute the reference projects. NotchOwl exposes product descriptions, not source in the supplied link. “Present” below means a corresponding implementation exists. For measured runtime evidence and OS limits use [VERIFICATION.md](VERIFICATION.md). “Missing” means I found no equivalent end-to-end path. Overlapping ideas are counted once in the build order. The list is the pre-build baseline, so later completions are recorded separately.

| Reference | Present in Kestrel | Partial or missing | Where to verify in Kestrel |
| --- | --- | --- | --- |
| [Nūs Companion](https://github.com/potlakai/nus-companion) | Floating assistant, voice/text screen questions, marks, steps, direct input, recall, diary, map | Faster target resolution, continuing a failed action, condition watches, device selection and contextual teaching need work | `renderer/overlay.js`, `src/screen.js`, `src/labels.js`, `src/annotations.js` |
| [NotchOwl](https://www.notchowl.com/) | Top strip, tasks, calendar, alerts, notes, media, focus, keep awake, agent events | Daily and weekly task planning, projects, focus analytics, bookmark and screenshot UI, account sync and Apple ecosystem | `renderer/perch.js`, `src/perch-calendar.js`, `src/perch-media.js`, `src/tasks.js` |
| [Yogurt](https://github.com/FrigadeHQ/yogurt) | Local transcription, notes, speaker edits, meeting search, meeting actions, exports | Native loopback robustness, live identity and language changes, automatic end handling, backup/import, folders, system dictation, MCP | `renderer/segments.js`, `src/perch-meetings.js`, `src/perch-store.js` |
| [NotchPrompter](https://github.com/jpomykala/NotchPrompter) | Saved scripts, text size, speed, flip, selectable display, attempted capture protection | SpeechRecognition availability, audio-level pacing, font families, fine positioning and hotkeys | `renderer/perch.html`, `renderer/perch.js`, `src/main.js` |
| [Opensky](https://github.com/saadkamal/opensky) | Local shortcuts, model choice, live voice option, screen actions, saved routines | General numbered maps, outcome checks, local follow-up grammar, workflow learning, voice-assisted setup | `src/intents.js`, `src/workflows.js`, `src/realtime-voice.js`, `src/action-executor.js` |
| [Freefall](https://github.com/walidboulanouar/freefall) | PTT, speech, model routing, guide and action paths, stop, local settings | Dry-run and background modes, visual drawings, measured streaming latency, app-specific capture exclusion, CLI and MCP | `src/computer-use.js`, `src/hands.js`, `src/chat.js`, `renderer/marks.js` |
| [Dive Makeup](https://github.com/web-casa/divemakeup) | Automation, guide, consent, action log, cancellation, checkpoints | Independent execution boundary, reversible-action journal, replay, signed lessons, physical interruption coverage, MCP | `src/consent.js`, `src/app-control.js`, `src/workflows.js` |
| [DeskDive](https://github.com/lymvista/DeskDive) | Model selection, local mode, guided targeting, safety checks, app connectors | Watch sessions, geometry-bound cache, strict input takeover across tools, MCP and measured native capture | `src/app-control.js`, `src/agent-planner.js`, `src/screen.js`, `src/perch-agents.js` |
| [OpenUltron](https://github.com/codeWithNitish01/OpenUltron) | Windows voice, memory, web, weather, alarms, reminders, device commands and local models | Speaker identity, camera and gesture mode, phone control, deeper inbox and calendar, PC maintenance | `src/wake-engine.js`, `src/local-commands.js`, `src/platform.js`, `src/memory.js` |
| [PROJECT-OASIS](https://github.com/dhanushscience/PROJECT-OASIS) | Local speech, shortcut input, app launch, labels, fuzzy names, windows and text input | All-control numbers, dictation correction, app profiles, learned commands, pad support, multi-window launch layouts | `src/commands.js`, `src/app-discovery.js`, `src/labels.js`, `src/intents.js` |
| [OpenClicky](https://github.com/prasanthsasikumar/openclicky) | Multilingual local recognition, OS voices, companion, pointer, clipboard, scroll, click and answer | App-specific dictation, custom words and shortcuts, script choice, history controls, persistent drawings and scroll tracking | `src/voice.js`, `src/tts.js`, `renderer/overlay.js`, `renderer/marks.js` |

## Source evidence

Each revision links to the README reviewed and the files sampled for this comparison. [NotchOwl's site](https://www.notchowl.com/) describes its planner, focus, calendar and cross-device features. I did not treat its demos as tested behavior.

### [nus-companion · 5bcabb391270](https://github.com/potlakai/nus-companion/blob/5bcabb391270619ea38faebef9bfaa90000e833f/README.md)

[assignment-watch.js](https://github.com/potlakai/nus-companion/blob/5bcabb391270619ea38faebef9bfaa90000e833f/companion/src/guide/assignment-watch.js) · [fastpoint.js](https://github.com/potlakai/nus-companion/blob/5bcabb391270619ea38faebef9bfaa90000e833f/companion/src/guide/fastpoint.js) · [sensitive.js](https://github.com/potlakai/nus-companion/blob/5bcabb391270619ea38faebef9bfaa90000e833f/companion/src/guide/sensitive.js) · [dictate.js](https://github.com/potlakai/nus-companion/blob/5bcabb391270619ea38faebef9bfaa90000e833f/companion/src/dictate.js) · [watches.js](https://github.com/potlakai/nus-companion/blob/5bcabb391270619ea38faebef9bfaa90000e833f/companion/src/watches.js) · [agent.js](https://github.com/potlakai/nus-companion/blob/5bcabb391270619ea38faebef9bfaa90000e833f/companion/src/hands/agent.js)

### [yogurt · ef0ca2e929a6](https://github.com/FrigadeHQ/yogurt/blob/ef0ca2e929a652d3346d2468d5f450eddeb555f2/README.md)

[server.ts](https://github.com/FrigadeHQ/yogurt/blob/ef0ca2e929a652d3346d2468d5f450eddeb555f2/app/src/main/mcp/server.ts) · [session.ts](https://github.com/FrigadeHQ/yogurt/blob/ef0ca2e929a652d3346d2468d5f450eddeb555f2/app/src/main/dictation/session.ts) · [speakerName.ts](https://github.com/FrigadeHQ/yogurt/blob/ef0ca2e929a652d3346d2468d5f450eddeb555f2/app/src/main/speakerName.ts) · [backup.ts](https://github.com/FrigadeHQ/yogurt/blob/ef0ca2e929a652d3346d2468d5f450eddeb555f2/app/src/main/backup.ts) · [gap.rs](https://github.com/FrigadeHQ/yogurt/blob/ef0ca2e929a652d3346d2468d5f450eddeb555f2/app/native/yogurt-audio-win/src/gap.rs) · [ics.ts](https://github.com/FrigadeHQ/yogurt/blob/ef0ca2e929a652d3346d2468d5f450eddeb555f2/app/src/main/calendarLink/ics.ts)

### [NotchPrompter · d7535a449a12](https://github.com/jpomykala/NotchPrompter/blob/d7535a449a12948bf9920214f72659723b6ac415/README.md)

[PrompterViewModel.swift](https://github.com/jpomykala/NotchPrompter/blob/d7535a449a12948bf9920214f72659723b6ac415/notch-prompter/PrompterViewModel.swift) · [PrompterWindow.swift](https://github.com/jpomykala/NotchPrompter/blob/d7535a449a12948bf9920214f72659723b6ac415/notch-prompter/PrompterWindow.swift) · [AudioMonitor.swift](https://github.com/jpomykala/NotchPrompter/blob/d7535a449a12948bf9920214f72659723b6ac415/notch-prompter/AudioMonitor.swift) · [ScriptTab.swift](https://github.com/jpomykala/NotchPrompter/blob/d7535a449a12948bf9920214f72659723b6ac415/notch-prompter/ScriptTab.swift) · [SettingsView.swift](https://github.com/jpomykala/NotchPrompter/blob/d7535a449a12948bf9920214f72659723b6ac415/notch-prompter/SettingsView.swift)

### [opensky · 7a1c33256a5f](https://github.com/saadkamal/opensky/blob/7a1c33256a5f4f3c732aa141c0e59cca8e199b31/README.md)

[outcome.js](https://github.com/saadkamal/opensky/blob/7a1c33256a5f4f3c732aa141c0e59cca8e199b31/app/controls/outcome.js) · [numbers.js](https://github.com/saadkamal/opensky/blob/7a1c33256a5f4f3c732aa141c0e59cca8e199b31/app/controls/numbers.js) · [workflow-learning.js](https://github.com/saadkamal/opensky/blob/7a1c33256a5f4f3c732aa141c0e59cca8e199b31/app/workflow-learning.js) · [screen-sample.js](https://github.com/saadkamal/opensky/blob/7a1c33256a5f4f3c732aa141c0e59cca8e199b31/app/screen-sample.js) · [map.js](https://github.com/saadkamal/opensky/blob/7a1c33256a5f4f3c732aa141c0e59cca8e199b31/app/controls/map.js)

### [freefall · 9c899c04a16f](https://github.com/walidboulanouar/freefall/blob/9c899c04a16f013cac4e5ec325580dcf4c4253e4/README.md)

[background.rs](https://github.com/walidboulanouar/freefall/blob/9c899c04a16f013cac4e5ec325580dcf4c4253e4/clients/windows/src/background.rs) · [DrawOverlay.swift](https://github.com/walidboulanouar/freefall/blob/9c899c04a16f013cac4e5ec325580dcf4c4253e4/app/Sources/FreefallClient/UI/DrawOverlay.swift) · [killswitch.py](https://github.com/walidboulanouar/freefall/blob/9c899c04a16f013cac4e5ec325580dcf4c4253e4/src/freefall/safety/killswitch.py) · [egress.py](https://github.com/walidboulanouar/freefall/blob/9c899c04a16f013cac4e5ec325580dcf4c4253e4/src/freefall/safety/egress.py) · [early.py](https://github.com/walidboulanouar/freefall/blob/9c899c04a16f013cac4e5ec325580dcf4c4253e4/src/freefall/audio/early.py)

### [divemakeup · 49a84cd56a83](https://github.com/web-casa/divemakeup/blob/49a84cd56a83a359ad9833ce7f1781eb68bccc91/README.md)

[journal.go](https://github.com/web-casa/divemakeup/blob/49a84cd56a83a359ad9833ce7f1781eb68bccc91/internal/broker/journal.go) · [replay.go](https://github.com/web-casa/divemakeup/blob/49a84cd56a83a359ad9833ce7f1781eb68bccc91/internal/engine/tutor/replay.go) · [guide_mode.go](https://github.com/web-casa/divemakeup/blob/49a84cd56a83a359ad9833ce7f1781eb68bccc91/internal/engine/tutor/guide_mode.go) · [numbers.go](https://github.com/web-casa/divemakeup/blob/49a84cd56a83a359ad9833ce7f1781eb68bccc91/internal/decision/grounding/numbers.go) · [server.go](https://github.com/web-casa/divemakeup/blob/49a84cd56a83a359ad9833ce7f1781eb68bccc91/internal/mcpserver/server.go)

### [DeskDive · f607b207f7c8](https://github.com/lymvista/DeskDive/blob/f607b207f7c858c634cf022b3d1b7473dc22bd81/README.md)

[watch.rs](https://github.com/lymvista/DeskDive/blob/f607b207f7c858c634cf022b3d1b7473dc22bd81/src/daemon/watch.rs) · [protocol.rs](https://github.com/lymvista/DeskDive/blob/f607b207f7c858c634cf022b3d1b7473dc22bd81/src/mcp/protocol.rs) · [cache.rs](https://github.com/lymvista/DeskDive/blob/f607b207f7c858c634cf022b3d1b7473dc22bd81/src/models/motor/grounding/cache.rs) · [action.rs](https://github.com/lymvista/DeskDive/blob/f607b207f7c858c634cf022b3d1b7473dc22bd81/src/control/policy/action.rs) · [driver.rs](https://github.com/lymvista/DeskDive/blob/f607b207f7c858c634cf022b3d1b7473dc22bd81/src/desktop/driver.rs)

### [OpenUltron · 5b9d22c7b22c](https://github.com/codeWithNitish01/OpenUltron/blob/5b9d22c7b22c06e1f5405197ccde023421ba0081/README.md)

[voice_id.py](https://github.com/codeWithNitish01/OpenUltron/blob/5b9d22c7b22c06e1f5405197ccde023421ba0081/src/ultron/voice_id.py) · [pilot_mode.py](https://github.com/codeWithNitish01/OpenUltron/blob/5b9d22c7b22c06e1f5405197ccde023421ba0081/src/ultron/server/pilot_mode.py) · [gmail.py](https://github.com/codeWithNitish01/OpenUltron/blob/5b9d22c7b22c06e1f5405197ccde023421ba0081/src/ultron/connectors/gmail.py) · [VoiceRules.kt](https://github.com/codeWithNitish01/OpenUltron/blob/5b9d22c7b22c06e1f5405197ccde023421ba0081/android/src-tauri/gen/android/app/src/main/java/com/ultron/phone/VoiceRules.kt)

### [PROJECT-OASIS · e4755eac50aa](https://github.com/dhanushscience/PROJECT-OASIS/blob/e4755eac50aa4354dac3f152cfe5d17dee3f6f9a/README.md)

[profiles.rs](https://github.com/dhanushscience/PROJECT-OASIS/blob/e4755eac50aa4354dac3f152cfe5d17dee3f6f9a/SW/apps/oasis-desktop/src/profiles.rs) · [live.rs](https://github.com/dhanushscience/PROJECT-OASIS/blob/e4755eac50aa4354dac3f152cfe5d17dee3f6f9a/SW/apps/oasis-desktop/src/live.rs) · [page.rs](https://github.com/dhanushscience/PROJECT-OASIS/blob/e4755eac50aa4354dac3f152cfe5d17dee3f6f9a/SW/crates/oasis-engine/src/screen_control/page.rs) · [dictation.rs](https://github.com/dhanushscience/PROJECT-OASIS/blob/e4755eac50aa4354dac3f152cfe5d17dee3f6f9a/SW/crates/oasis-engine/src/engine/dictation.rs) · [intent_learning.rs](https://github.com/dhanushscience/PROJECT-OASIS/blob/e4755eac50aa4354dac3f152cfe5d17dee3f6f9a/SW/crates/oasis-platform/src/intent_learning.rs)

### [openclicky · e249c60bc836](https://github.com/prasanthsasikumar/openclicky/blob/e249c60bc836c38b6b575e67b7491ba6d59c02b7/README.md)

[WindowsDictationHost.cs](https://github.com/prasanthsasikumar/openclicky/blob/e249c60bc836c38b6b575e67b7491ba6d59c02b7/windows/src/OpenClicky.Windows/Dictation/WindowsDictationHost.cs) · [StageScrollWatch.cs](https://github.com/prasanthsasikumar/openclicky/blob/e249c60bc836c38b6b575e67b7491ba6d59c02b7/windows/src/OpenClicky.Windows/Plugins/DrawStage/StageScrollWatch.cs) · [ScreenMarkerWindow.cs](https://github.com/prasanthsasikumar/openclicky/blob/e249c60bc836c38b6b575e67b7491ba6d59c02b7/windows/src/OpenClicky.Windows/Overlay/ScreenMarkerWindow.cs) · [FastLaneVocabulary.swift](https://github.com/prasanthsasikumar/openclicky/blob/e249c60bc836c38b6b575e67b7491ba6d59c02b7/macos/OpenClicky/OpenClicky/LocalLane/FastLaneVocabulary.swift) · [accessibility.py](https://github.com/prasanthsasikumar/openclicky/blob/e249c60bc836c38b6b575e67b7491ba6d59c02b7/linux/openclicky_linux/accessibility.py)
