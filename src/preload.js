'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const EVENT_CHANNELS = [
  'llm:token', 'llm:done', 'llm:route', 'settings:changed',
  'beacon:open-ask', 'workflow:event', 'workflow:confirm',
  'voice:toggle', 'voice:state', 'voice:install-done',
  'consent:event', 'task:event', 'proactive:event',
  'focus:event', 'kill:triggered', 'tts:state', 'guide:state', 'guide:style', 'locale:changed',
  'alwayson:state', 'alwayson:utterance', 'specialist:changed', 'planner:progress', 'appcontrol:progress', 'computeruse:event',
  'realtime:event', 'realtime:audio', 'realtime:transcript', 'keys:expiry-report'
];

contextBridge.exposeInMainWorld('kestrel', {
  platform: process.platform,
  status: () => ipcRenderer.invoke('app:status'),
  localeGet: (lang) => ipcRenderer.invoke('locale:get', lang),
  settingsGet: () => ipcRenderer.invoke('settings:get'),
  settingsSet: (patch) => ipcRenderer.invoke('settings:set', patch),
  killSwitch: (reason) => ipcRenderer.invoke('app:kill', reason),
  resetKillSwitch: () => ipcRenderer.invoke('app:kill-reset'),
  autostartGet: () => ipcRenderer.invoke('autostart:get'),
  autostartSet: (enabled) => ipcRenderer.invoke('autostart:set', enabled),

  // Providers & models
  providersCatalog: () => ipcRenderer.invoke('providers:catalog'),
  providersList: () => ipcRenderer.invoke('providers:list'),
  providersValidate: (payload) => ipcRenderer.invoke('providers:validate', payload),
  providersSave: (payload) => ipcRenderer.invoke('providers:save', payload),
  providersModels: (payload) => ipcRenderer.invoke('providers:models', payload),
  providersRemove: (payload) => ipcRenderer.invoke('providers:remove', payload),
  providersReveal: (payload) => ipcRenderer.invoke('providers:reveal', payload),
  providersHealth: (payload) => ipcRenderer.invoke('providers:health', payload),
  modelsCatalog: () => ipcRenderer.invoke('models:catalog'),
  routingPreview: (payload) => ipcRenderer.invoke('routing:preview', payload),
  evalRun: (payload) => ipcRenderer.invoke('eval:run', payload),
  usageSummary: () => ipcRenderer.invoke('usage:summary'),
  usageRecent: (payload) => ipcRenderer.invoke('usage:recent', payload),
  hardwareInfo: () => ipcRenderer.invoke('hardware:info'),
  dbStats: () => ipcRenderer.invoke('db:stats'),
  keysExpiryStatus: () => ipcRenderer.invoke('keys:expiry-status'),
  keysRotateHookToken: () => ipcRenderer.invoke('keys:rotate-hook-token'),

  // Chat
  chatSend: (payload) => ipcRenderer.invoke('chat:send', payload),
  chatCancel: (streamId) => ipcRenderer.invoke('chat:cancel', streamId),
  chatHistory: () => ipcRenderer.invoke('chat:history'),
  chatNewSession: () => ipcRenderer.invoke('chat:new-session'),
  sessionsList: () => ipcRenderer.invoke('sessions:list'),
  sessionsMessages: (sessionId) => ipcRenderer.invoke('sessions:messages', sessionId),

  // Voice STT & TTS
  voiceStatus: () => ipcRenderer.invoke('voice:status'),
  voiceInstall: () => ipcRenderer.invoke('voice:install'),
  voiceAutoInstall: () => ipcRenderer.invoke('voice:autoinstall'),
  voiceTranscribe: (payload) => ipcRenderer.invoke('voice:transcribe', payload),
  voiceToggle: () => ipcRenderer.invoke('voice:toggle'),
  ttsStatus: () => ipcRenderer.invoke('tts:status'),
  ttsVoices: () => ipcRenderer.invoke('tts:voices'),
  ttsSpeak: (payload) => ipcRenderer.invoke('tts:speak', payload),
  ttsStop: () => ipcRenderer.invoke('tts:stop'),

  // Always-on conversation & general task planner
  alwaysOnStatus: () => ipcRenderer.invoke('alwayson:status'),
  alwaysOnWake: (trigger) => ipcRenderer.invoke('alwayson:wake', trigger),
  alwaysOnMute: (explicit) => ipcRenderer.invoke('alwayson:mute', explicit),
  alwaysOnInterrupt: (reason) => ipcRenderer.invoke('alwayson:interrupt', reason),
  alwaysOnAudio: (payload) => ipcRenderer.invoke('alwayson:audio', payload),
  taskPlanRun: (payload) => ipcRenderer.invoke('task:plan-run', payload),
  appControlConnectors: () => ipcRenderer.invoke('appcontrol:connectors'),
  appControlInspect: (targetHint) => ipcRenderer.invoke('appcontrol:inspect', targetHint),
  appControlRun: (payload) => ipcRenderer.invoke('appcontrol:run', payload),
  appControlPause: (reason) => ipcRenderer.invoke('appcontrol:pause', reason),
  appControlResume: () => ipcRenderer.invoke('appcontrol:resume'),
  appControlStop: (reason) => ipcRenderer.invoke('appcontrol:stop', reason),
  computerUseRun: (payload) => ipcRenderer.invoke('computeruse:run', payload),
  computerUseCancel: (reason) => ipcRenderer.invoke('computeruse:cancel', reason),
  computerUseTrace: () => ipcRenderer.invoke('computeruse:trace'),

  // Real-time speech-to-speech voice (Gemini Live -> OpenAI Realtime -> local Whisper)
  realtimeStatus: () => ipcRenderer.invoke('realtime:status'),
  realtimeConnect: (payload) => ipcRenderer.invoke('realtime:connect', payload),
  realtimeDisconnect: (reason) => ipcRenderer.invoke('realtime:disconnect', reason),
  realtimeAudio: (payload) => ipcRenderer.invoke('realtime:audio', payload),
  realtimeText: (text) => ipcRenderer.invoke('realtime:text', text),
  realtimeInterrupt: () => ipcRenderer.invoke('realtime:interrupt'),

  // Study: syllabus PDF import, deadline calendar, daily brief & daily quests
  studySyllabi: () => ipcRenderer.invoke('study:syllabi'),
  studyPreviewText: (payload) => ipcRenderer.invoke('study:preview-text', payload),
  studyPreviewFile: () => ipcRenderer.invoke('study:preview-file'),
  studyCommit: (payload) => ipcRenderer.invoke('study:commit', payload),
  studyImportText: (payload) => ipcRenderer.invoke('study:import-text', payload),
  studyImportFile: () => ipcRenderer.invoke('study:import-file'),
  studyDeadlines: (opts) => ipcRenderer.invoke('study:deadlines', opts),
  studyAddDeadline: (payload) => ipcRenderer.invoke('study:add-deadline', payload),
  studyUpdateDeadline: (id, patch) => ipcRenderer.invoke('study:update-deadline', { id, patch }),
  studyCompleteDeadline: (id, completed) => ipcRenderer.invoke('study:complete-deadline', { id, completed }),
  studyRemoveDeadline: (id) => ipcRenderer.invoke('study:remove-deadline', id),
  studyCalendar: (payload) => ipcRenderer.invoke('study:calendar', payload),
  studyQuests: (dateStr) => ipcRenderer.invoke('study:quests', dateStr),
  studyCompleteQuest: (id) => ipcRenderer.invoke('study:complete-quest', id),
  studyDailyBrief: () => ipcRenderer.invoke('study:daily-brief'),

  // Screen guidance, displays, marks & OCR
  screenDisplays: () => ipcRenderer.invoke('screen:displays'),
  screenGuidance: (payload) => ipcRenderer.invoke('screen:guidance', payload),
  screenOcr: (payload) => ipcRenderer.invoke('screen:ocr', payload),
  screenAction: (payload) => ipcRenderer.invoke('screen:action', payload),
  analyzeFile: (payload) => ipcRenderer.invoke('analyze:file', payload),
  consentActionLog: () => ipcRenderer.invoke('consent:action-log'),
  screenLast: () => ipcRenderer.invoke('screen:last'),
  screenClearMarks: () => ipcRenderer.invoke('screen:clear-marks'),
  guideShow: (payload) => ipcRenderer.invoke('guide:show', payload),
  guideUpdateTarget: (target) => ipcRenderer.invoke('guide:update-target', target),
  guideRetract: (reason) => ipcRenderer.invoke('guide:retract', reason),
  guideStatus: () => ipcRenderer.invoke('guide:status'),

  // Automation & per-action consent
  handsExecute: (payload) => ipcRenderer.invoke('hands:execute', payload),
  consentRespond: (id, allow) => ipcRenderer.invoke('consent:respond', { id, allow }),
  consentPending: () => ipcRenderer.invoke('consent:pending'),
  consentLog: () => ipcRenderer.invoke('consent:log'),

  // Memory, reminders, activity
  memoryList: (opts) => ipcRenderer.invoke('memory:list', opts),
  memoryAdd: (fact) => ipcRenderer.invoke('memory:add', fact),
  memoryRemove: (id) => ipcRenderer.invoke('memory:remove', id),
  memoryClear: () => ipcRenderer.invoke('memory:clear'),
  remindersList: () => ipcRenderer.invoke('reminders:list'),
  remindersAdd: (payload) => ipcRenderer.invoke('reminders:add', payload),
  remindersSnooze: (id, minutes) => ipcRenderer.invoke('reminders:snooze', { id, minutes }),
  remindersComplete: (id) => ipcRenderer.invoke('reminders:complete', id),
  remindersRemove: (id) => ipcRenderer.invoke('reminders:remove', id),
  activityList: () => ipcRenderer.invoke('activity:list'),
  clipboardWrite: (text) => ipcRenderer.invoke('clipboard:write', text),
  copyText: (text) => ipcRenderer.invoke('clipboard:write', text),

  // Workflows & Tasks
  workflowsList: () => ipcRenderer.invoke('workflows:list'),
  workflowsSave: (payload) => ipcRenderer.invoke('workflows:save', payload),
  workflowsDelete: (id) => ipcRenderer.invoke('workflows:delete', id),
  workflowsRun: (payload) => ipcRenderer.invoke('workflows:run', payload),
  workflowsResume: (runId) => ipcRenderer.invoke('workflows:resume', runId),
  workflowsCancel: () => ipcRenderer.invoke('workflows:cancel'),
  workflowsState: (runId) => ipcRenderer.invoke('workflows:state', runId),
  tasksList: () => ipcRenderer.invoke('tasks:list'),
  tasksGet: (id) => ipcRenderer.invoke('tasks:get', id),
  tasksCreate: (payload) => ipcRenderer.invoke('tasks:create', payload),
  tasksRun: (id) => ipcRenderer.invoke('tasks:run', id),
  tasksPause: (id) => ipcRenderer.invoke('tasks:pause', id),
  tasksCancel: (id) => ipcRenderer.invoke('tasks:cancel', id),
  tasksDelete: (id) => ipcRenderer.invoke('tasks:delete', id),

  // Folders, Recall vault, Map, Overview, Feedback
  foldersList: () => ipcRenderer.invoke('folders:list'),
  foldersPick: () => ipcRenderer.invoke('folders:pick'),
  foldersAdd: (folderPath) => ipcRenderer.invoke('folders:add', folderPath),
  foldersRemove: (id) => ipcRenderer.invoke('folders:remove', id),
  foldersToggle: (id, enabled) => ipcRenderer.invoke('folders:toggle', { id, enabled }),
  foldersReindex: (id) => ipcRenderer.invoke('folders:reindex', id),
  foldersSearch: (payload) => ipcRenderer.invoke('folders:search', payload),
  recallList: () => ipcRenderer.invoke('recall:list'),
  recallStats: () => ipcRenderer.invoke('recall:stats'),
  recallPick: () => ipcRenderer.invoke('recall:pick'),
  recallAddFile: (filePath) => ipcRenderer.invoke('recall:add-file', filePath),
  recallAddText: (payload) => ipcRenderer.invoke('recall:add-text', payload),
  recallSearch: (payload) => ipcRenderer.invoke('recall:search', payload),
  recallAsk: (payload) => ipcRenderer.invoke('recall:ask', payload),
  recallForget: (id) => ipcRenderer.invoke('recall:forget', id),
  mapGet: () => ipcRenderer.invoke('map:get'),
  mapSet: (key, value) => ipcRenderer.invoke('map:set', { key, value }),
  overviewStats: () => ipcRenderer.invoke('overview:stats'),
  overviewCopy: (payload) => ipcRenderer.invoke('overview:copy', payload || {}),
  feedbackSend: (payload) => ipcRenderer.invoke('feedback:send', payload || {}),
  feedbackStatus: () => ipcRenderer.invoke('feedback:status'),
  feedbackList: () => ipcRenderer.invoke('feedback:list'),
  feedbackRemove: (id) => ipcRenderer.invoke('feedback:remove', id),

  // Routines, Focus, Diary, Proactive, Coach, Tour
  routinesList: () => ipcRenderer.invoke('routines:list'),
  routinesAdd: (payload) => ipcRenderer.invoke('routines:add', payload),
  routinesToggle: (id, enabled) => ipcRenderer.invoke('routines:toggle', { id, enabled }),
  routinesRemove: (id) => ipcRenderer.invoke('routines:remove', id),
  morningPlan: () => ipcRenderer.invoke('routines:morning-plan'),
  focusStatus: () => ipcRenderer.invoke('focus:status'),
  focusAddRule: (pattern, label) => ipcRenderer.invoke('focus:add-rule', { pattern, label }),
  focusRemoveRule: (id) => ipcRenderer.invoke('focus:remove-rule', id),
  focusStart: (payload) => ipcRenderer.invoke('focus:start', payload),
  focusStop: (completed) => ipcRenderer.invoke('focus:stop', completed),
  focusHistory: () => ipcRenderer.invoke('focus:history'),
  diaryGet: (date) => ipcRenderer.invoke('diary:get', date),
  diarySave: (payload) => ipcRenderer.invoke('diary:save', payload),
  diaryList: () => ipcRenderer.invoke('diary:list'),
  diaryDraft: (date) => ipcRenderer.invoke('diary:draft', date),
  diaryDelete: (date) => ipcRenderer.invoke('diary:delete', date),
  proactiveList: () => ipcRenderer.invoke('proactive:list'),
  proactiveDismiss: (id) => ipcRenderer.invoke('proactive:dismiss', id),
  coachPrompts: () => ipcRenderer.invoke('coach:prompts'),
  coachSubmit: (payload) => ipcRenderer.invoke('coach:submit', payload),
  coachHistory: () => ipcRenderer.invoke('coach:history'),
  coachTrend: () => ipcRenderer.invoke('coach:trend'),
  tourStatus: () => ipcRenderer.invoke('tour:status'),
  tourComplete: (payload) => ipcRenderer.invoke('tour:complete', payload),
  tourReset: () => ipcRenderer.invoke('tour:reset'),

  // Floating overlay
  beaconToggle: () => ipcRenderer.invoke('beacon:toggle'),
  beaconSetCorner: (corner) => ipcRenderer.invoke('beacon:set-corner', corner),

  // Event subscription returning a real unsubscribe function (prevents listener leaks).
  on: (channel, cb) => {
    if (!EVENT_CHANNELS.includes(channel) || typeof cb !== 'function') return () => {};
    const handler = (_e, data) => cb(data);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  }
});
