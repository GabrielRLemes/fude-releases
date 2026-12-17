import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopApi } from '../src/desktopApi';

// O Electron prefixa o erro do processo principal ("Error invoking remote method '…': Error: ").
// A pessoa deve ler só o motivo, como "Nome de projeto inválido.".
async function invoke(channel: string, ...args: unknown[]) {
  try {
    return await ipcRenderer.invoke(channel, ...args);
  } catch (error) {
    if (error instanceof Error) error.message = error.message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '');
    throw error;
  }
}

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
      await invoke('ui:update-result', { saved, token });
    };
    ipcRenderer.on('ui:update', listener);
    return () => { ipcRenderer.removeListener('ui:update', listener); };
  },
  setZoom: (factor) => invoke('ui:set-zoom', factor),
  getZoom: () => invoke('ui:get-zoom'),
  onScaleStep(cb) {
    const listener = (_event: Electron.IpcRendererEvent, dir: unknown) => {
      if (dir === 1 || dir === -1 || dir === 0) cb(dir);
    };
    ipcRenderer.on('ui:scale-step', listener);
    return () => { ipcRenderer.removeListener('ui:scale-step', listener); };
  },
  openProjectsFolder: () => invoke('ui:open-projects'),
  openFile: () => invoke('projects:open'),
  createProject: (name, project) => invoke('projects:create', { name, project }),
  saveAs: (ref, project, editor) => invoke('projects:save-as', { ref, project, editor }),
  exportPackage: (ref, editor, format) => invoke('projects:export', { ref, editor, format }),
  reveal: (ref) => invoke('projects:reveal', ref),
  onOpenRequest(cb) {
    subscriber = cb;
    void drainRequests();
    return () => { if (subscriber === cb) subscriber = undefined; };
  },
  toggleFullscreen: () => invoke('ui:fullscreen'),
  toggleDevTools: () => invoke('ui:devtools'),
  reload: () => invoke('ui:reload'),
  quit: () => invoke('ui:quit'),
  about: () => invoke('ui:about'),
};

contextBridge.exposeInMainWorld('t3', api);
