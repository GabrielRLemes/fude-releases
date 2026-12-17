import type { Project } from './core/types';

export type ScaleStep = 1 | -1 | 0;

export interface DesktopApi {
  onUpdateRequest(cb: () => Promise<boolean>): () => void;
  setZoom(factor: number): Promise<number>;
  getZoom(): Promise<number>;
  onScaleStep(cb: (dir: ScaleStep) => void): () => void;
  openProjectsFolder(): Promise<void>;
  openFile(): Promise<string | null>;
  createProject(name: string, project: Project): Promise<string | null>;
  /** Salva o projeto em memória numa pasta nova. Cancelar devolve null. */
  saveAs(ref: string, project: Project, editor?: string): Promise<string | null>;
  exportPackage(ref: string, editor?: string, format?: 'feng' | 'zip'): Promise<{ file: string; size: number; missing: number } | null>;
  reveal(ref: string): Promise<void>;
  onOpenRequest(cb: (ref: string) => void | Promise<void>): () => void;
  toggleFullscreen(): Promise<void>;
  toggleDevTools(): Promise<void>;
  reload(): Promise<void>;
  quit(): Promise<void>;
  about(): Promise<{ version: string; electron: string; projectsDir: string }>;
}

declare global {
  interface Window {
    t3?: DesktopApi;
  }
}

const browser: DesktopApi = {
  onUpdateRequest: () => () => {},
  setZoom: async () => 1,
  getZoom: async () => 1,
  onScaleStep(cb) {
    const listener = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
      const { key } = event;
      if (key !== '=' && key !== '+' && key !== '-' && key !== '0') return;
      event.preventDefault();
      cb(key === '0' ? 0 : key === '-' ? -1 : 1);
    };
    window.addEventListener('keydown', listener, true);
    return () => window.removeEventListener('keydown', listener, true);
  },
  openProjectsFolder: async () => {},
  openFile: async () => null,
  createProject: async () => null,
  saveAs: async () => null,
  exportPackage: async () => null,
  reveal: async () => {},
  onOpenRequest: () => () => {},
  toggleFullscreen: async () => {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  },
  toggleDevTools: async () => {},
  reload: async () => window.location.reload(),
  quit: async () => {},
  about: async () => ({ version: 'Web', electron: '', projectsDir: '' }),
};

const bridge = typeof window === 'undefined' ? undefined : window.t3;
export const desktop = { isDesktop: !!bridge, ...(bridge ?? browser) };
