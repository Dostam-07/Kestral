'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const CHANNELS = ['perch:state', 'perch:tab', 'perch:clipboard-changed', 'perch:meeting', 'perch:meeting-visual', 'perch:timer', 'perch:agent', 'perch:status', 'perch:alert', 'perch:region-rect', 'perch:key-expiry', 'perch:db-status', 'perch:voice-status', 'perch:beacon-docked', 'locale:changed', 'settings:changed', 'kill:triggered', 'guide:changed', 'beacon:emblem', 'consent:event'];

const invoke = (ch, ...args) => ipcRenderer.invoke(ch, ...args);

contextBridge.exposeInMainWorld('perch', {
  platform: process.platform,
  share:data=>invoke('resources:start',data),
  revoke:()=>invoke('resources:stop'),
  privacy:data=>invoke('personal:privacy',data),
  usage:()=>invoke('personal:usage'),
  frame:data=>invoke('camera:frame',data),
  emblem:choice=>invoke('personal:emblem',choice),
  pad:enabled=>invoke('personal:pad',enabled),
  guide:data=>invoke('personal:guide',data),
  teach:data=>invoke('personal:teach',data),
  dictation:data=>invoke('personal:dictation',data),
  getState: () => invoke('perch:get-state'),
  beaconUndock: (x, y) => invoke('beacon:undock-from-notch', { x, y }),
  beaconToggleFromNotch: () => invoke('beacon:toggle-from-notch'),
  move: (x) => invoke('perch:move', x),
  expand: (tab) => invoke('perch:expand', tab),
  collapse: () => invoke('perch:collapse'),
  toggle: () => invoke('perch:toggle'),
  setHoldOpen: (hold) => invoke('perch:set-hold-open', !!hold),
  setMouseIgnore: (ignore) => invoke('perch:set-mouse-ignore', !!ignore),
  openUrl: (url) => invoke('perch:open-url', url),
  setDisplay: (id) => invoke('perch:set-display', id),
  displays: () => invoke('perch:displays'),
  tabLayout: (payload) => invoke('perch:tab-layout', payload),
  localeGet: (lang) => invoke('locale:get', lang),
  settingsGet: () => invoke('settings:get'),
  killSwitch: (reason) => invoke('app:kill', reason),
  resetKillSwitch: () => invoke('app:kill-reset'),
  consentRespond: (id, allow) => invoke('consent:respond', { id, allow }),

  clipboardStatus: () => invoke('clipboard:status'),
  clipboardSetEnabled: (payload) => invoke('clipboard:set-enabled', payload),
  clipboardSetPaused: (paused) => invoke('clipboard:set-paused', paused),
  clipboardList: (opts) => invoke('clipboard:list', opts),
  clipboardPin: (id) => invoke('clipboard:pin', id),
  clipboardRemove: (id) => invoke('clipboard:remove', id),
  clipboardForgetLast: () => invoke('clipboard:forget-last'),
  clipboardClearAll: () => invoke('clipboard:clear-all'),
  clipboardPaste: (payload) => invoke('clipboard:paste', payload),
  clipboardVoice: (payload) => invoke('clipboard:voice', payload),

  bookmarks:p=>invoke('shelf:bookmarks',p),
  copyBookmark:name=>invoke('shelf:copy-url',name),
  shots:p=>invoke('shelf:shots',p),
  shelfList: () => invoke('shelf:list'),
  shelfPick: () => invoke('shelf:pick'),
  shelfAdd: (paths) => invoke('shelf:add', paths),
  shelfRemove: (id) => invoke('shelf:remove', id),
  shelfOpen: (id) => invoke('shelf:open', id),
  shelfReveal: (id) => invoke('shelf:reveal', id),
  shelfCompress: (ids) => invoke('shelf:compress', ids),
  shelfSummarize: (ids) => invoke('shelf:summarize', ids),

  calendarFeeds: () => invoke('calendar:feeds'),
  calendarAddFeed: (payload) => invoke('calendar:add-feed', payload),
  calendarRemoveFeed: (id) => invoke('calendar:remove-feed', id),
  calendarToggleFeed: (payload) => invoke('calendar:toggle-feed', payload),
  travel:minutes=>invoke('calendar:travel',minutes),
  draft:text=>invoke('calendar:draft',text),
  calendarEvents: (opts) => invoke('calendar:events', opts),
  calendarSnooze: (minutes) => invoke('calendar:snooze-alerts', { minutes }),

  remindersList: () => invoke('reminders:list'),
  remindersAdd: (payload) => invoke('reminders:add', payload),
  remindersSnooze: (id, minutes) => invoke('reminders:snooze', { id, minutes }),
  remindersComplete: (id) => invoke('reminders:complete', id),
  remindersRemove: (id) => invoke('reminders:remove', id),
  planUpdate: p=>invoke('planner:update',p),
  planFocus: id=>invoke('planner:focus',id),
  planDone: id=>invoke('planner:done',id),
  tasksList: () => invoke('tasks:list'),

  meetingsState: () => invoke('meetings:state'),
  meetingsStart: (payload) => invoke('meetings:start', payload),
  meetingsAddAudio: (payload) => invoke('meetings:add-audio', payload),
  meetingsAddLine: (payload) => invoke('meetings:add-line', payload),
  meetingsPause: (paused) => invoke('meetings:pause', paused),
  meetingsOffRecord: (minutes) => invoke('meetings:off-record', { minutes }),
  meetingsUpdateNotes: (payload) => invoke('meetings:update-notes', payload),
  meetingsEditLine: (payload) => invoke('meetings:edit-line', payload),
  meetingsRenameSpeaker: (payload) => invoke('meetings:rename-speaker', payload),
  meetingsSearch: (payload) => invoke('meetings:search', payload),
  meetingsTemplates: () => invoke('meetings:templates'),
  meetingsChatNotice: (lang) => invoke('meetings:chat-notice', lang),
  meetingsDetectCall: () => invoke('meetings:detect-call'),
  meetingsSaveSettings: (patch) => invoke('meetings:save-settings', patch),
  meetingsMarkMoment: (payload) => invoke('meetings:mark-moment', payload),
  meetingsVisualsList: (meetingId) => invoke('meetings:visuals-list', meetingId),
  meetingsVisualsRead: (visualId) => invoke('meetings:visuals-read', visualId),
  meetingsVisualsDelete: (visualId) => invoke('meetings:visuals-delete', visualId),
  meetingsDiskUsage: (meetingId) => invoke('meetings:disk-usage', meetingId),
  meetingsDeleteAudio: (meetingId) => invoke('meetings:delete-audio', meetingId),
  meetingsStop: (payload) => invoke('meetings:stop', payload),
  meetingsCancel: () => invoke('meetings:cancel'),
  meetingsGap: payload=>invoke('meetings:gap',payload),
  library:()=>invoke('meetings:library'),
  saveTags:p=>invoke('meetings:tag',p),
  backupNotes:()=>invoke('meetings:backup'),
  restoreNotes:raw=>invoke('meetings:restore',raw),
  meetingsList: () => invoke('meetings:list'),
  meetingsGet: (id) => invoke('meetings:get', id),
  meetingsApproveAction: (payload) => invoke('meetings:approve-action', payload),
  meetingsRemove: (id) => invoke('meetings:remove', id),
  meetingsExport: (payload) => invoke('meetings:export', payload),
  meetingsExportDocx: (payload) => invoke('meetings:export-docx', payload),
  meetingsExportPdf: (payload) => invoke('meetings:export-pdf', payload),
  meetingsAsk: (question) => invoke('meetings:ask', { question }),

  timer: (payload) => invoke('media:timer', payload),
  timerState: () => invoke('media:timer-state'),
  mediaStats: () => invoke('media:stats'),
  mediaBattery: () => invoke('media:battery'),
  mediaAction: (action) => invoke('media:action', action),
  mediaNowPlaying: () => invoke('media:now-playing'),
  mediaVolume: (action) => invoke('media:volume', action),
  mediaBrightness: (delta) => invoke('media:brightness', delta),
  keepAwake: (enabled) => invoke('media:keep-awake', enabled),

  scriptsList: () => invoke('scripts:list'),
  scriptsSave: (payload) => invoke('scripts:save', payload),
  scriptsRemove: (id) => invoke('scripts:remove', id),
  teleprompterProtection: (enabled) => invoke('teleprompter:content-protection', enabled),

  agentsEvents: () => invoke('agents:events'),
  agentsPending: () => invoke('agents:pending'),
  agentsRespond: (payload) => invoke('agents:respond', payload),
  agentsHookConfig: () => invoke('agents:hook-config'),

  scratchGet: () => invoke('tools:scratchpad-get'),
  scratchSet: (text) => invoke('tools:scratchpad-set', text),
  captureColour: () => invoke('tools:capture-colour'),
  ocrRegion: (rect) => invoke('tools:ocr-region', rect),
  selectAsk: (payload) => invoke('tools:select-ask', payload),
  regionSelect: (mode) => invoke('tools:region-select', mode),

  dataSummary: () => invoke('perch:data-summary'),
  dataExport: (what) => invoke('perch:data-export', what),
  dataDelete: (what) => invoke('perch:data-delete', what),

  analyzeFile: (payload) => invoke('analyze:file', payload),
  filePathFor: (file) => {
    try {
      if (webUtils && typeof webUtils.getPathForFile === 'function') return webUtils.getPathForFile(file);
    } catch { /* not a native file */ }
    return '';
  },

  on: (channel, cb) => {
    if (!CHANNELS.includes(channel) || typeof cb !== 'function') return () => {};
    const handler = (_e, data) => cb(data);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  }
});
