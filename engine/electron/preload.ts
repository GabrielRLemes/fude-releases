import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopApi } from '../src/desktopApi';

// A assinatura pode ser remontada enquanto o IPC aguarda uma resposta (StrictMode).
let subscriber: ((ref: string) => void) | undefined;
let buffered: string | null = null;
let reading = false;
let notified = false;

async function drainRequests() {
  notified = true;
  if (reading) return;
  reading = true;
  try {
    while (subscriber && notified) {
      notified = false;
      buffered ??= await ipcRenderer.invoke('projects:next');
      if (!buffered) continue;
      const deliver = subscriber;
      if (!deliver) break;
      const ref = buffered;
      buffered = null;
      notified = true;
      await deliver(ref);
    }
  } catch (error) {
    console.error(error);
  } finally {
    reading = false;
    if (notified && subscriber) void drainRequests();
  }
}
ipcRenderer.on('projects:pending', () => void drainRequests());

const api: DesktopApi = {
  onUpdateRequest(cb) {
    const listener = async (_event: Electron.IpcRendererEvent, token: string) => {
      const saved = await cb().catch(() => false);
      await ipcRenderer.invoke('ui:update-result', { saved, token });
    };
    ipcRenderer.on('ui:update', listener);
    return () => { ipcRenderer.removeListener('ui:update', listener); };
  },
  setZoom: (factor) => ipcRenderer.invoke('ui:set-zoom', factor),
  getZoom: () => ipcRenderer.invoke('ui:get-zoom'),
  onScaleStep(cb) {
    const listener = (_event: Electron.IpcRendererEvent, dir: unknown) => {
      if (dir === 1 || dir === -1 || dir === 0) cb(dir);
    };
    ipcRenderer.on('ui:scale-step', listener);
    return () => { ipcRenderer.removeListener('ui:scale-step', listener); };
  },
  openProjectsFolder: () => ipcRenderer.invoke('ui:open-projects'),
  openFile: () => ipcRenderer.invoke('projects:open'),
  createProject: (name, project) => ipcRenderer.invoke('projects:create', { name, project }),
  saveAs: (ref, project, editor) => ipcRenderer.invoke('projects:save-as', { ref, project, editor }),
  exportPackage: (ref, editor, format) => ipcRenderer.invoke('projects:export', { ref, editor, format }),
  reveal: (ref) => ipcRenderer.invoke('projects:reveal', ref),
  onOpenRequest(cb) {
    subscriber = cb;
    void drainRequests();
    return () => { if (subscriber === cb) subscriber = undefined; };
  },
  toggleFullscreen: () => ipcRenderer.invoke('ui:fullscreen'),
  toggleDevTools: () => ipcRenderer.invoke('ui:devtools'),
  reload: () => ipcRenderer.invoke('ui:reload'),
  quit: () => ipcRenderer.invoke('ui:quit'),
  about: () => ipcRenderer.invoke('ui:about'),
};

contextBridge.exposeInMainWorld('t3', api);
