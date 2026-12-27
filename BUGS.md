# Kestrel issue log

Line numbers refer to the original checkout 23ab46f. [VERIFY] indicates an inference or an untested environment.

| ID / severity | File and line | Steps | Expected | Actual before change | Resolution and evidence |
|---|---|---|---|---|---|
| 01 P0 | src/main.js:2264,2351,2590 and src/chat.js:220 | Analyze an instruction-bearing document, then request an unrelated plan or say do it during a screen walkthrough | Only user input supplies actions | Planners inherited analysis history, walkthrough prose was parsed as commands and missing drafts used the last reply | Isolated both planners, removed implicit drafts and executable screen prose. chat.test checks actual outbound history |
| 02 P0 | src/hands.js:275 and src/consent.js:98 | Press Enter via hands with Slack focused and no caller title, or dictate “close Chrome” | Ask for delivery only | Enter lacked app context and summary matching could prompt on dictation | Probe live focus, check clicked controls, reject focus changes and narrow false positives. governance-needs-approval.test |
| 03 P1 | renderer/overlay.js:196 and src/main.js:1934,2197 | Close Dashboard, request browser close, hover No and answer without waking | Visible actionable prompt bound to a final answer | Electron reported ignored mouse input. Idle wake discarded replies and interim speech could approve | Hit-test card, avoid Perch focus theft, handle final decisions and disallow competing prompts. companion.electron.js |
| 04 P1 | src/store.js:160,257 | Load an old profile with both voice defaults off | Restore defaults once | Merge retained both disabled | Versioned sync and async migration. [VERIFY] Unmuted legacy pair with voice enabled is an old default. Explicit mute, disabled voice and later changes survive. store.test |
| 05 P1 | renderer/perch.js:485,511 and src/main.js:3448 | Record two segments while Whisper is busy, then stop | Keep capturing during decoding and flush the tail | Recorder waited for IPC before restarting, mixed track labels and omitted the user model directory | Split tracks, drain per-track queues on pause/stop and resolve downloaded weights. segments.test, [VERIFY] loopback |
