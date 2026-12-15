// ProjectStore (R1.12): acesso ao projeto e resolucao de assets por ID. Implementacao HTTP no M1.

import type { Asset, Project } from '../core/types';

import { desktop } from '../desktopApi';

export interface ProjectEntry { ref: string; name: string; title: string; location: string /* só texto */; modified: number; legacy: boolean; missing?: boolean }
export type LoadResult = { project: Project; migrated?: boolean } | { corrupt: true; hasBak: boolean; hasLegacy: boolean };
export interface ProjectStore {
  readonly desktop: boolean;                       // false no dev web: sem diálogos
  list(): Promise<ProjectEntry[]>;                 // recentes + pasta padrão, sem duplicatas, mais recente primeiro
  load(ref: string): Promise<LoadResult | null>;   // null = não existe; migra project.json legado em cópia verificada
  save(ref: string, project: Project): Promise<void>;          // atômico + .feng.bak
  create(name: string, project: Project, where: 'default' | 'pick'): Promise<string | null>; // pick = diálogo de pasta
  openFile(): Promise<string | null>;              // diálogo "Abrir .feng"
  duplicate(ref: string, name: string): Promise<string>;      // projectId novo
  exportPackage(ref: string): Promise<boolean>;    // diálogo salvar .zip (.feng + assets referenciados)
  importPackage(): Promise<string | null>;         // diálogo abrir .zip → pasta nova na raiz padrão
  recover(ref: string, from: 'bak' | 'legacy'): Promise<Project>;
  forget(ref: string): Promise<void>;              // tira dos recentes (não apaga nada)
  reveal(ref: string): Promise<void>;              // mostra a pasta no Explorer
  onOpenRequest(cb: (ref: string) => void | Promise<void>): () => void; // argv / second-instance / duplo-clique, enfileirado até o 1º assinante
  listAssets(ref: string): Promise<string[]>;
  uploadAsset(ref: string, file: File): Promise<{ file: string; kind: Asset['kind'] }>;
  assetUrl(ref: string, asset: Asset): string;
}

const WRITE_HEADERS = { 'X-VN-Editor': '1' };

async function check(res: Response): Promise<Response> {
  if (!res.ok) {
    let msg = `${res.status}`;
    try {
      msg = ((await res.json()) as { error?: string }).error ?? msg;
    } catch {
      /* corpo nao-JSON */
    }
    throw new Error(msg);
  }
  return res;
}

async function post<T>(route: string, body?: unknown): Promise<T> {
  const response = await check(await fetch('/api/projects/' + route, {
    method: 'POST',
    headers: { ...WRITE_HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }));
  return response.json();
}

export const httpProjectStore: ProjectStore = {
  desktop: desktop.isDesktop,
  async list() {
    const r = await check(await fetch('/api/projects'));
    return (await r.json()).projects;
  },
  load: ref => post<LoadResult | null>(encodeURIComponent(ref) + '/load'),
  create: (name, project, where) => where === 'pick'
    ? desktop.createProject(name, project)
    : post<string>('create?name=' + encodeURIComponent(name), project),
  duplicate: (ref, name) => post<string>(encodeURIComponent(ref) + '/duplicate', { name }),
  recover: (ref, from) => post<Project>(encodeURIComponent(ref) + '/recover', { from }),
  forget: ref => post<void>(encodeURIComponent(ref) + '/forget'),
  openFile: desktop.openFile,
  exportPackage: desktop.exportPackage,
  importPackage: desktop.importPackage,
  reveal: desktop.reveal,
  onOpenRequest: desktop.onOpenRequest,
  async save(name, project) {
    await check(
      await fetch(`/api/projects/${encodeURIComponent(name)}`, {
        method: 'PUT',
        headers: { ...WRITE_HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify(project, null, 1),
      }),
    );
  },
  async listAssets(ref) {
    const r = await check(await fetch('/api/projects/' + encodeURIComponent(ref) + '/assets'));
    return (await r.json()).files;
  },
  async uploadAsset(name, file) {
    const r = await check(
      await fetch(`/api/projects/${encodeURIComponent(name)}/assets?name=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        headers: { ...WRITE_HEADERS, 'Content-Type': 'application/octet-stream' },
        body: file,
      }),
    );
    return (await r.json()) as { file: string; kind: Asset['kind'] };
  },
  assetUrl(name, asset) {
    return `/api/projects/${encodeURIComponent(name)}/assets/${encodeURIComponent(asset.file)}`;
  },
};
