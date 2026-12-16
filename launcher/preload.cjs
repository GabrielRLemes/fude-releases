'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const api = {};
for (const method of ['version', 'state', 'check', 'install', 'updateLauncher', 'openApp', 'cancel', 'chooseFolder']) {
  api[method] = () => ipcRenderer.invoke(method);
}
api.onState = callback => {
  const listener = (_, state) => callback(state);
  ipcRenderer.on('state', listener);
  return () => ipcRenderer.removeListener('state', listener);
};
contextBridge.exposeInMainWorld('fudeLauncher', api);
