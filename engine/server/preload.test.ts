import { expect, it, vi } from 'vitest';
import type { DesktopApi } from '../src/desktopApi';

const { exposeInMainWorld, invoke } = vi.hoisted(() => ({
  exposeInMainWorld: vi.fn(), invoke: vi.fn(),
}));
vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld }, ipcRenderer: { invoke, on: vi.fn() },
}));

it('Salvar como mostra a mensagem do projeto sem o prefixo IPC e preserva o cancelamento', async () => {
  await import('../electron/preload');
  const api: DesktopApi = exposeInMainWorld.mock.calls[0]![1];
  const save = () => api.saveAs('demo', {} as Parameters<DesktopApi['saveAs']>[1]);
  invoke.mockRejectedValueOnce(new Error("Error invoking remote method 'projects:save-as': Error: Nome de projeto inválido."));
  await expect(save()).rejects.toMatchObject({ message: 'Nome de projeto inválido.' });
  invoke.mockResolvedValueOnce(null);
  await expect(save()).resolves.toBeNull();
});
