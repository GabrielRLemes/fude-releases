// Consistencia de personagem: prompts a partir da ficha de identidade + localizacao da cabeca no sprite.
// Parametros vencedores da bateria de testes (testes/consistencia, estrategia S4 "trava de rosto"):
// prompt de identidade + IPAdapter NoobAI com recorte SO do rosto (peso 0.6, ate 70% dos passos)
// + 2a passada de inpaint na cabeca com a mesma referencia (peso 0.8, denoise 0.45).

import type { CharacterIdentity } from '../types';

export const QUALITY_SDXL = 'masterpiece, best quality, amazing quality';
export const SPRITE_BG = 'solo, full body, standing, simple background, white background';

export const VARIATION = {
  refWeight: 0.6,
  refEnd: 0.7,
  lockWeight: 0.8,
  lockDenoise: 0.45,
  /** pose nova: ControlNet da imagem de pose */
  poseControl: { strength: 0.85, end: 0.8 },
  /** roupa/penteado: ControlNet do proprio sprite (mantem altura e proporcoes) */
  keepControl: { strength: 0.7, end: 0.6 },
  exprDenoise: 0.55,
} as const;

export const emptyIdentity = (): CharacterIdentity => ({ sex: '1girl', face: '', body: '', hair: '', outfit: '', refAssetId: null });

const join = (...parts: (string | undefined)[]) =>
  parts
    .map((p) => (p ?? '').trim().replace(/[,\s]+$/, ''))
    .filter(Boolean)
    .join(', ');

/** prompt de corpo inteiro: identidade fixa + penteado/roupa (padrao ou trocados) + extra (pose) */
export function identityPrompt(id: CharacterIdentity, o: { hair?: string; outfit?: string; extra?: string } = {}, quality = QUALITY_SDXL): string {
  return join(quality, id.sex, id.face, id.body, o.hair || id.hair, o.outfit || id.outfit, o.extra, SPRITE_BG);
}

/** prompt so do rosto (expressoes e trava de rosto): NUNCA leva tracos do corpo, senao tatuagem/cauda vao parar no rosto */
export function facePrompt(id: CharacterIdentity, o: { hair?: string; extra?: string } = {}, quality = QUALITY_SDXL): string {
  return join(quality, 'face, same character, consistent art style', id.face, o.hair || id.hair, o.extra, 'white background');
}

export type Box = { x: number; y: number; w: number; h: number };

/**
 * Cabeca a partir do alfa (RGBA, linha a linha): faixa do topo da figura com ~17% da altura,
 * no maior bloco continuo de colunas (ignora mao levantada ao lado). Retorna caixas normalizadas 0..1.
 * face = parte do rosto dentro da cabeca (sem topo do cabelo nem gola), usada como referencia.
 */
export function headBox(rgba: ArrayLike<number>, W: number, H: number, headFrac = 0.17): { figure: Box; head: Box; face: Box } | null {
  const opaque = (x: number, y: number) => rgba[(y * W + x) * 4 + 3]! > 127;
  let y0 = -1;
  let y1 = -1;
  let x0 = W;
  let x1 = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!opaque(x, y)) continue;
      if (y0 < 0) y0 = y;
      y1 = y;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
    }
  }
  if (y0 < 0) return null;
  const fh = y1 - y0 + 1;
  const band = Math.max(8, Math.floor(fh * headFrac));
  const cols = new Array<number>(W).fill(0);
  for (let y = y0; y < Math.min(H, y0 + band); y++) for (let x = 0; x < W; x++) if (opaque(x, y)) cols[x]!++;
  let best = 0;
  for (let x = 1; x < W; x++) if (cols[x]! > cols[best]!) best = x;
  let l = best;
  while (l > 0 && cols[l - 1]! > 0) l--;
  let r = best;
  while (r < W - 1 && cols[r + 1]! > 0) r++;
  const side = Math.floor(Math.max(r - l, band) * 1.1);
  const hx0 = Math.max(0, Math.floor((l + r) / 2 - side / 2));
  const hy0 = Math.max(0, y0 - Math.floor(band * 0.05));
  const hx1 = Math.min(W, hx0 + side);
  const hy1 = Math.min(H, hy0 + side);
  const hw = hx1 - hx0;
  const hh = hy1 - hy0;
  const n = (a: number, b: number, c: number, d: number): Box => ({ x: a / W, y: b / H, w: (c - a) / W, h: (d - b) / H });
  return {
    figure: n(x0, y0, x1 + 1, y1 + 1),
    head: n(hx0, hy0, hx1, hy1),
    face: n(hx0 + hw * 0.18, hy0 + hh * 0.28, hx1 - hw * 0.18, hy0 + hh * 0.92),
  };
}

/** imagem toda preta (NaN no VAE do SDXL acontece de vez em quando): amostra o RGB */
export function isBlackImage(rgba: ArrayLike<number>, pixels: number): boolean {
  const step = Math.max(1, Math.floor(pixels / 4000));
  for (let i = 0; i < pixels; i += step) {
    const p = i * 4;
    if (rgba[p]! > 6 || rgba[p + 1]! > 6 || rgba[p + 2]! > 6) return false;
  }
  return true;
}
