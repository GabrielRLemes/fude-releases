import { expect, it, vi } from 'vitest';
import type { DesktopApi } from './desktopApi';

const ipc = vi.hoisted(() => ({
  invoke: vi.fn(),
  on: vi.fn(),
  exposeInMainWorld: vi.fn(),
}));
vi.mock('electron', () => ({ contextBridge: ipc, ipcRenderer: ipc }));
import '../electron/preload';

it('preserva pedidos até a assinatura, inclusive durante a remontagem, e entrega em série', async () => {
  const api: DesktopApi = ipc.exposeInMainWorld.mock.calls[0]![1];
  const notify = ipc.on.mock.calls.find(([channel]) => channel === 'projects:pending')![1];
  notify();
  notify();
  expect(ipc.invoke).not.toHaveBeenCalled();

  let finish!: () => void;
  const saved = new Promise<void>((resolve) => { finish = resolve; });
  ipc.invoke.mockResolvedValueOnce('a').mockResolvedValueOnce('b').mockResolvedValue(null);
  const removed = vi.fn();
  const unsubscribe = api.onOpenRequest(removed);
  unsubscribe();
  await Promise.resolve();
  expect(removed).not.toHaveBeenCalled();
  const deliver = vi.fn(() => saved);
  const stop = api.onOpenRequest(deliver);
  notify();
  await Promise.resolve();
  expect(deliver.mock.calls).toEqual([['a']]);
  expect(ipc.invoke.mock.calls).toEqual([['projects:next']]);
  finish();
  await vi.waitFor(() => expect(ipc.invoke).toHaveBeenCalledTimes(3));
  expect(deliver.mock.calls).toEqual([['a'], ['b']]);
  stop();
  notify();
  expect(ipc.invoke).toHaveBeenCalledTimes(3);
});
