'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const CHANNELS = ['marks:show', 'marks:update', 'marks:retract', 'marks:style', 'marks:clear', 'marks:appearance'];

contextBridge.exposeInMainWorld('marksApi', {
  retracted: (reason) => ipcRenderer.invoke('marks:retracted', reason || ''),
  on: (channel, cb) => {
    if (!CHANNELS.includes(channel) || typeof cb !== 'function') return () => {};
    const handler = (_e, data) => cb(data);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  }
});
