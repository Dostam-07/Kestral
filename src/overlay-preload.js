'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const CHANNELS = [
  'llm:token', 'llm:done', 'llm:route', 'beacon:open-ask', 'beacon:layout', 'beacon:docked',
  'beacon:bubble', 'beacon:corner', 'task:event', 'kill:triggered', 'kill:locked', 'guide:changed', 'guide:state', 'voice:toggle', 'guide:style',
  'alwayson:state', 'alwayson:utterance', 'specialist:changed', 'planner:progress', 'settings:changed', 'overlay:style',
  'realtime:event', 'realtime:audio', 'realtime:transcript', 'keys:expiry-report', 'perch:meeting',
  'beacon:emblem','privacy:changed','consent:event'
];

contextBridge.exposeInMainWorld('beacon', {
  release:()=>ipcRenderer.invoke('beacon:release'),
  chatSend: (payload) => ipcRenderer.invoke('chat:send', payload),
  chatCancel: (streamId) => ipcRenderer.invoke('chat:cancel', streamId),
  settingsGet: () => ipcRenderer.invoke('settings:get'),
  clearMarks:()=>ipcRenderer.invoke('screen:clear-marks'),
  toggleGuide:()=>ipcRenderer.invoke('guide:toggle'),
  guideMode:()=>ipcRenderer.invoke('personal:guide'),
  emblem:()=>ipcRenderer.invoke('personal:emblem'),
  status: () => ipcRenderer.invoke('app:status'),
  dictationTarget: () => ipcRenderer.invoke('voice:dictationTarget'),
  voiceTranscribe: (payload) => ipcRenderer.invoke('voice:transcribe', payload),
  realtimeStatus: () => ipcRenderer.invoke('realtime:status'),
  realtimeConnect: (payload) => ipcRenderer.invoke('realtime:connect', payload),
  realtimeDisconnect: (reason) => ipcRenderer.invoke('realtime:disconnect', reason),
  realtimeAudio: (payload) => ipcRenderer.invoke('realtime:audio', payload),
  realtimeText: (text) => ipcRenderer.invoke('realtime:text', text),
  realtimeInterrupt: () => ipcRenderer.invoke('realtime:interrupt'),
  alwaysOnStatus: () => ipcRenderer.invoke('alwayson:status'),
  alwaysOnWake: (trigger) => ipcRenderer.invoke('alwayson:wake', trigger),
  alwaysOnMute: (explicit) => ipcRenderer.invoke('alwayson:mute', explicit),
  alwaysOnInterrupt: (reason) => ipcRenderer.invoke('alwayson:interrupt', reason),
  alwaysOnAudio: (payload) => ipcRenderer.invoke('alwayson:audio', payload),
  taskPlanRun: (payload) => ipcRenderer.invoke('task:plan-run', payload),
  ttsStop: () => ipcRenderer.invoke('tts:stop'),
  killSwitch: (reason) => ipcRenderer.invoke('app:kill', reason),
  resetKillSwitch: () => ipcRenderer.invoke('app:kill-reset'),
  consentRespond: (id, allow) => ipcRenderer.invoke('consent:respond', { id, allow }),
  openDashboard: () => ipcRenderer.invoke('app:open-dashboard'),
  setCorner: (corner) => ipcRenderer.invoke('beacon:set-corner', corner),
  moveBy: (dx, dy) => ipcRenderer.invoke('beacon:move-by', { dx, dy }),
  moveTo: (orbCx, orbCy) => ipcRenderer.invoke('beacon:move-to', { orbCx, orbCy }),
  dockToNotch: (docked) => ipcRenderer.invoke('beacon:dock-to-notch', !!docked),
  getLayout: () => ipcRenderer.invoke('beacon:get-layout'),
  setClickThrough: (enabled) => ipcRenderer.invoke('beacon:click-through', enabled),
  setMouseIgnore: (ignore) => ipcRenderer.invoke('beacon:set-mouse-ignore', !!ignore),
  analyzeFile: (payload) => ipcRenderer.invoke('analyze:file', payload),
  filePathFor: (file) => { try { return (webUtils && webUtils.getPathForFile) ? webUtils.getPathForFile(file) : ''; } catch { return ''; } },
  on: (channel, cb) => {
    if (!CHANNELS.includes(channel) || typeof cb !== 'function') return () => {};
    const handler = (_e, data) => cb(data);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  }
});
