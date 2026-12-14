// Cliente do front para /api/comfy (server/comfy.ts). O front nunca fala direto com o ComfyUI.

import type { ComfyModels, GenRequest } from '../../core/gen/workflow';

const W = { 'X-VN-Editor': '1' };

export interface ComfyConfig {
  url: string;
  comfyDir: string;
  extraArgs: string;
}
export interface ComfyStatus {
  online: boolean;
  starting?: boolean;
  canStart: boolean;
  version?: string;
  gpu?: string;
  vramTotal?: number;
  vramFree?: number;
  config: ComfyConfig;
}
export interface OutImage {
  filename: string;
  subfolder: string;
  type: string;
}
export type JobState =
  | { state: 'pending'; position: number }
  | { state: 'running'; progress: { value: number; max: number } | null }
  | { state: 'done'; images: OutImage[] }
  | { state: 'error' | 'lost'; error: string };

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`/api/comfy${path}`, init);
  const body = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(body.error ?? `Erro ${r.status}`);
  return body;
}
const post = <T>(path: string, body: unknown) =>
  call<T>(path, { method: 'POST', headers: { ...W, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const comfy = {
  status: () => call<ComfyStatus>('/status'),
  models: (refresh = false) => call<ComfyModels>(`/models${refresh ? '?refresh=1' : ''}`),
  start: () => post<{ ok: boolean }>('/start', {}),
  saveConfig: (c: ComfyConfig) => call<{ config: ComfyConfig }>('/config', { method: 'PUT', headers: { ...W, 'Content-Type': 'application/json' }, body: JSON.stringify(c) }),
  generate: (req: GenRequest) => post<{ promptId: string }>('/generate', req),
  job: (id: string) => call<JobState>(`/job/${encodeURIComponent(id)}`),
  cancel: (promptId: string) => post<{ ok: boolean }>('/cancel', { promptId }),
  async upload(blob: Blob, name: string): Promise<string> {
    const r = await call<{ name: string }>(`/upload?name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { ...W, 'Content-Type': 'application/octet-stream' },
      body: blob,
    });
    return r.name;
  },
  viewUrl: (img: OutImage) => `/api/comfy/view?${new URLSearchParams({ filename: img.filename, subfolder: img.subfolder, type: img.type })}`,
};

/** decodifica uma imagem (para tamanho e para achatar transparencia) */
export async function loadImage(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

const toBlob = (c: HTMLCanvasElement) =>
  new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Falha ao converter imagem.'))), 'image/png'));

/** PNG com o fundo transparente preenchido de branco: o ComfyUI descarta o alfa e deixaria preto */
export async function flattenOnWhite(src: string, flip = false): Promise<{ blob: Blob; width: number; height: number }> {
  const img = await loadImage(src);
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, c.width, c.height);
  if (flip) g.setTransform(-1, 0, 0, 1, c.width, 0);
  g.drawImage(img, 0, 0);
  return { blob: await toBlob(c), width: c.width, height: c.height };
}

/** pixels RGBA (para achar a cabeca e detectar imagem preta) */
export async function loadPixels(src: string): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  const img = await loadImage(src);
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0);
  return { data: g.getImageData(0, 0, c.width, c.height).data, width: c.width, height: c.height };
}

/** recorte quadrado (caixa normalizada) sobre fundo branco */
export async function cropSquare(src: string, box: { x: number; y: number; w: number; h: number }, size = 512): Promise<Blob> {
  const img = await loadImage(src);
  const W = img.naturalWidth;
  const H = img.naturalHeight;
  const sx = box.x * W;
  const sy = box.y * H;
  const sw = box.w * W;
  const sh = box.h * H;
  const side = Math.max(sw, sh);
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, size, size);
  const k = size / side;
  g.drawImage(img, sx, sy, sw, sh, ((side - sw) / 2) * k, ((side - sh) / 2) * k, sw * k, sh * k);
  return toBlob(c);
}

/** PNG espelhado mantendo a transparencia */
export async function flipped(src: string): Promise<Blob> {
  const img = await loadImage(src);
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const g = c.getContext('2d')!;
  g.setTransform(-1, 0, 0, 1, c.width, 0);
  g.drawImage(img, 0, 0);
  return toBlob(c);
}

/** mascara do tamanho da imagem: branco = area a refazer */
export async function rectMask(width: number, height: number, r: { x: number; y: number; w: number; h: number }): Promise<Blob> {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, width, height);
  g.fillStyle = '#fff';
  g.fillRect(Math.round(r.x * width), Math.round(r.y * height), Math.round(r.w * width), Math.round(r.h * height));
  return toBlob(c);
}
