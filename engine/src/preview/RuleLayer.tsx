// Transicao de fundo por desenho (etapa 14): o fundo novo aparece na ordem dos tons do desenho, do escuro ao claro.
// A tabela de tons e feita uma vez. Cada quadro so calcula a opacidade em 320x180 e recorta o fundo novo no canvas.

import { useEffect, useLayoutEffect, useRef } from 'react';
import { RULE_H, RULE_PATTERNS, RULE_W, ruleAlpha, ruleTable, tableFromPixels } from '../core/fx/rules';
import type { RulePattern, Transition } from '../core/types';
import { readyImage } from './imageGate';

const VW = 1280;
const VH = 720;

/** tabelas prontas, por desenho ou url; null = imagem que nao deixa ler os pixels */
const tables = new Map<string, Uint8Array | null>();

/** recorte que cobre o alvo, como object-fit: cover */
function cover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, w: number, h: number) {
  const k = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const [iw, ih] = [img.naturalWidth * k, img.naturalHeight * k];
  ctx.drawImage(img, (w - iw) / 2, (h - ih) / 2, iw, ih);
}

function tableOf(t: Transition, ruleUrl: string | null): Uint8Array | null {
  const own = t.rule === 'image';
  const key = own ? ruleUrl : t.rule ?? 'diagonal';
  if (!key) return null;
  const known = tables.get(key);
  if (known !== undefined) return known;
  let table: Uint8Array | null = null;
  if (!own) table = key in RULE_PATTERNS ? ruleTable(key as RulePattern) : null;
  else {
    const img = readyImage(key);
    if (!img) return null; // ainda pode chegar: nao guarda
    try {
      const canvas = document.createElement('canvas');
      canvas.width = RULE_W;
      canvas.height = RULE_H;
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      cover(ctx, img, RULE_W, RULE_H);
      table = tableFromPixels(ctx.getImageData(0, 0, RULE_W, RULE_H).data);
    } catch { /* pixels protegidos: a transicao vira fade */ }
    if (tables.size > 24) tables.clear();
  }
  tables.set(key, table);
  return table;
}

export interface RulePlan {
  table: Uint8Array;
  image: HTMLImageElement;
  duration: number;
  soft: number;
  invert: boolean;
}

/** null = nao da para fazer (desenho ou fundo sem imagem pronta); o palco usa um fade */
export function rulePlan(t: Transition, ruleUrl: string | null, backgroundUrl: string | null): RulePlan | null {
  const image = backgroundUrl ? readyImage(backgroundUrl) : null;
  const table = image && tableOf(t, ruleUrl);
  return image && table ? { image, table, duration: t.duration, soft: t.soft ?? 0.2, invert: t.invert === true } : null;
}

export function RuleLayer({ plan, scale, at, onDone }: {
  plan: RulePlan;
  scale: number;
  /** amostra parada: mostra so este ponto do caminho (0 a 1) */
  at?: number;
  onDone: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; });
  useLayoutEffect(() => {
    const el = ref.current!;
    const view = el.ownerDocument.defaultView!;
    // o tamanho fica o do comeco: mudar a janela no meio so estica o canvas
    const w = el.width = Math.max(1, Math.round(Math.min(1920, VW * scale * view.devicePixelRatio)));
    const h = el.height = Math.round((w * VH) / VW);
    const part = (cw: number, ch: number) => {
      const c = el.ownerDocument.createElement('canvas');
      c.width = cw;
      c.height = ch;
      return c.getContext('2d')!;
    };
    const ctx = el.getContext('2d')!;
    const fresh = part(w, h);
    cover(fresh, plan.image, w, h);
    const mask = part(RULE_W, RULE_H);
    const pixels = mask.createImageData(RULE_W, RULE_H);
    const paint = (progress: number) => {
      ruleAlpha(plan.table, progress, plan.soft, plan.invert, pixels.data);
      mask.putImageData(pixels, 0, 0);
      ctx.globalCompositeOperation = 'copy';
      ctx.drawImage(mask.canvas, 0, 0, w, h);
      ctx.globalCompositeOperation = 'source-in';
      ctx.drawImage(fresh.canvas, 0, 0);
    };
    if (at !== undefined) {
      paint(at);
      return;
    }
    paint(0);
    let start = 0;
    let raf = view.requestAnimationFrame(function step(now) {
      start ||= now;
      const progress = (now - start) / 1000 / plan.duration;
      if (progress >= 1) {
        done.current();
        return;
      }
      paint(progress);
      raf = view.requestAnimationFrame(step);
    });
    return () => view.cancelAnimationFrame(raf);
    // `scale` so vale no comeco
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, at]);
  return <canvas ref={ref} className="bg stage-rule" />;
}
