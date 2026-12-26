'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('perchRegion', {
  choose: (rect) => ipcRenderer.invoke('perch:region-chosen', rect),
  cancel: () => ipcRenderer.invoke('perch:region-chosen', null)
});
