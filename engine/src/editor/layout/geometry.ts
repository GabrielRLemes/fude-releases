// Do layout (arvore) para px: onde fica cada folha, divisoria e janela flutuante, e o que acontece ao soltar uma aba.
// Puro: a bancada desenha tudo como irmaos com posicao absoluta, entao mudar de lugar nunca remonta um painel.

import { isShut, leavesOf, setCollapsed, splitOf, type Dock, type Drop, type Float, type Leaf, type LayoutState, type PanelId, type Side, type Split } from './model';

export interface Box { x: number; y: number; w: number; h: number }
/** open = normal; head = so o cabecalho; strip = faixa vertical de icones */
export type Shape = 'open' | 'head' | 'strip';
export interface Gap extends Box { id: string; index: number; dir: Split['dir'] }
export interface Geometry {
  w: number;
  h: number;
  leaves: Map<string, Box & { shape: Shape }>;
  floats: Map<string, Box>;
  gaps: Gap[];
  /** px de cada filho, por divisao (para arrastar divisorias) */
  kids: Map<string, number[]>;
}

export const HEAD = 31;
export const STRIP = 34;
export const GAP = 5;
const MIN = { w: 150, h: 96 };

const axis = (dir: Split['dir']) => (dir === 'row' ? 'w' : 'h');
const shutSize = (dir: Split['dir']) => (dir === 'row' ? STRIP : HEAD);

/** menor tamanho util de uma parte da arvore */
function minOf(d: Dock, side: 'w' | 'h', parent?: Split): number {
  if (isShut(d, parent)) return parent && axis(parent.dir) === side ? shutSize(parent.dir) : MIN[side];
  if (d.kind === 'leaf') return MIN[side];
  const kids = d.kids.map((k) => minOf(k, side, d));
  return axis(d.dir) === side ? kids.reduce((a, b) => a + b, 0) + GAP * (kids.length - 1) : Math.max(...kids);
}

/** divide `room` entre os filhos: recolhidos tem tamanho fixo, abertos seguem a proporcao e respeitam o minimo */
function divide(s: Split, room: number): number[] {
  const side = axis(s.dir);
  const open = s.kids.map((k) => !isShut(k, s));
  const free = Math.max(0, room - s.kids.reduce((a, _k, i) => a + (open[i] ? 0 : shutSize(s.dir)), 0));
  const min = s.kids.map((k, i) => (open[i] ? minOf(k, side, s) : 0));
  const minSum = min.reduce((a, b) => a + b, 0);
  const px: number[] = s.kids.map(() => shutSize(s.dir));
  if (minSum >= free) return s.kids.map((_k, i) => (open[i] ? (free * min[i]!) / (minSum || 1) : px[i]!)); // janela pequena demais: aperta todos
  const stuck = new Set<number>();
  for (;;) {
    const left = free - [...stuck].reduce((a, i) => a + min[i]!, 0);
    const sum = s.sizes.reduce((a, v, i) => a + (open[i] && !stuck.has(i) ? v : 0), 0);
    let again = false;
    s.kids.forEach((_k, i) => {
      if (!open[i] || stuck.has(i)) return;
      px[i] = sum > 0 ? (left * s.sizes[i]!) / sum : left;
      if (px[i]! < min[i]! - 0.01) { stuck.add(i); again = true; }
    });
    for (const i of stuck) px[i] = min[i]!;
    if (!again) return px;
  }
}

/** presa dentro da bancada, mesmo se a janela do app encolheu depois */
export function fitFloat(f: Box, w: number, h: number): Box {
  const fw = Math.min(f.w, w);
  const fh = Math.min(f.h, h);
  return { w: fw, h: fh, x: Math.max(0, Math.min(f.x, w - fw)), y: Math.max(0, Math.min(f.y, h - fh)) };
}

export function layoutBoxes(l: LayoutState, w: number, h: number): Geometry {
  const g: Geometry = { w, h, leaves: new Map(), floats: new Map(), gaps: [], kids: new Map() };
  const walk = (d: Dock, b: Box, parent?: Split) => {
    if (d.kind === 'leaf') {
      const row = parent?.dir === 'row';
      // recolhida numa faixa de baixo fechada: so o cabecalho, lado a lado
      const shape: Shape = !d.collapsed ? 'open' : row && b.h > HEAD + 1 ? 'strip' : 'head';
      g.leaves.set(d.id, { ...b, shape });
      return;
    }
    const inHead = d.dir === 'row' && b.h <= HEAD + 1;
    const room = (d.dir === 'row' ? b.w : b.h) - GAP * (d.kids.length - 1);
    const px = inHead ? d.sizes.map((v) => (room * v) / 100) : divide(d, room);
    g.kids.set(d.id, px);
    let at = 0;
    d.kids.forEach((k, i) => {
      const size = px[i]!;
      if (i) {
        g.gaps.push({ id: d.id, index: i, dir: d.dir, ...(d.dir === 'row' ? { x: b.x + at, y: b.y, w: GAP, h: b.h } : { x: b.x, y: b.y + at, w: b.w, h: GAP }) });
        at += GAP;
      }
      walk(k, d.dir === 'row' ? { x: b.x + at, y: b.y, w: size, h: b.h } : { x: b.x, y: b.y + at, w: b.w, h: size }, d);
      at += size;
    });
  };
  if (l.root) walk(l.root, { x: 0, y: 0, w, h });
  for (const f of l.floats) g.floats.set(f.id, fitFloat(f, w, h));
  return g;
}

/** arrasta a divisoria `index` (entre os filhos index-1 e index) por `delta` px, a partir do layout de quando o arraste comecou */
export function dragGap(l: LayoutState, g: Geometry, id: string, index: number, delta: number): LayoutState {
  const s = splitOf(l, id);
  const px = g.kids.get(id)?.slice();
  if (!s || !px || !delta) return l;
  const grow = delta > 0 ? index - 1 : index;
  const step = delta > 0 ? 1 : -1;
  const want = Math.abs(delta);
  // encosta em quem esta recolhido: puxar para fora abre, com o resto do arraste virando tamanho
  if (isShut(s.kids[grow]!, s)) {
    if (want < 40) return l;
    const leaf = leavesOf(s.kids[grow]!)[0]!;
    const open = setCollapsed(l, leaf.id, false);
    const os = splitOf(open, id)!;
    const other = [...s.kids.keys()].filter((i) => i !== grow && !isShut(s.kids[i]!, s));
    const min = minOf(os.kids[grow]!, axis(s.dir), os);
    const room = other.reduce((a, i) => a + px[i]!, 0) + px[grow]!;
    px[grow] = Math.min(Math.max(min, px[grow]! + want), room * 0.8);
    const rest = room - px[grow]!;
    const was = other.reduce((a, i) => a + px[i]!, 0);
    for (const i of other) px[i] = (px[i]! / was) * rest;
    return resized(open, id, px);
  }
  // quem perde espaco: o primeiro aberto do outro lado (os recolhidos no caminho nao mudam)
  let give = grow + step;
  while (s.kids[give] && isShut(s.kids[give]!, s)) give += step;
  const kid = s.kids[give];
  if (!kid) return l;
  const min = minOf(kid, axis(s.dir), s);
  if (px[give]! - want < min * 0.45) {
    const shut = leavesOf(kid).length === 1 || kid.kind === 'split' ? setCollapsed(l, leavesOf(kid)[0]!.id, true) : l;
    if (isShut(splitOf(shut, id)!.kids[give]!, splitOf(shut, id)!)) return shut; // guarda o ultimo tamanho aberto
  }
  const take = Math.max(0, Math.min(want, px[give]! - min));
  px[give]! -= take;
  px[grow]! += take;
  return resized(l, id, px);
}

/** grava os px como %; os recolhidos ficam com a parte que tinham */
function resized(l: LayoutState, id: string, px: number[]): LayoutState {
  const n = structuredClone(l);
  const s = splitOf(n, id)!;
  const open = s.kids.map((k) => !isShut(k, s));
  const held = s.sizes.reduce((a, v, i) => a + (open[i] ? 0 : v), 0);
  const sum = px.reduce((a, v, i) => a + (open[i] ? v : 0), 0);
  if (sum <= 0) return l;
  s.sizes = s.sizes.map((v, i) => (open[i] ? (px[i]! / sum) * (100 - held) : v));
  return n;
}

const inside = (b: Box, x: number, y: number) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;
const part = (b: Box, side: Side, k: number): Box =>
  side === 'left' ? { ...b, w: b.w * k } : side === 'right' ? { ...b, x: b.x + b.w * (1 - k), w: b.w * k }
    : side === 'top' ? { ...b, h: b.h * k } : { ...b, y: b.y + b.h * (1 - k), h: b.h * k };
const SAY: Record<Side, string> = { left: 'à esquerda', right: 'à direita', top: 'em cima', bottom: 'embaixo' };
const NEAR = 7;
const EDGE = 12;

export interface Target { drop: Drop; box: Box; say: string }

/** flutuante (a da frente primeiro) ou folha sob o ponto */
export function holderAt(l: LayoutState, g: Geometry, x: number, y: number): Leaf | Float | null {
  if (l.maximized) return [...leavesOf(l.root), ...l.floats].find((h) => h.id === l.maximized) ?? null;
  for (const f of [...l.floats].reverse()) if (inside(g.floats.get(f.id)!, x, y)) return f;
  return leavesOf(l.root).find((f) => inside(g.leaves.get(f.id)!, x, y)) ?? null;
}

/**
 * O que acontece se a aba for solta neste ponto. Ordem: barra de abas (juntar), divisoria (entrar entre duas partes),
 * borda da bancada (lado inteiro), borda do corpo do painel (dividir), miolo (janela flutuante).
 * Fora da bancada vale a borda mais perto. `tabAt` conta em que posicao da barra o ponto cai.
 */
export function dropAt(l: LayoutState, g: Geometry, x: number, y: number, p: PanelId, tabAt: (id: string, x: number, y: number) => number): Target | null {
  const float = [...l.floats].reverse().find((f) => inside(g.floats.get(f.id)!, x, y) && !(f.tabs.length === 1 && f.tabs[0] === p));
  const join = (id: string, box: Box): Target => ({ drop: { at: 'tabs', id, index: tabAt(id, x, y) }, box, say: 'Juntar a estas abas' });
  if (float) {
    const box = g.floats.get(float.id)!;
    if (y < box.y + HEAD) return join(float.id, box);
  } else {
    const leaf = leavesOf(l.root).find((f) => inside(g.leaves.get(f.id)!, x, y));
    const box = leaf && g.leaves.get(leaf.id)!;
    if (leaf && box && (box.shape !== 'open' || y < box.y + HEAD)) return join(leaf.id, box);
    if (inside({ x: EDGE, y: EDGE, w: g.w - EDGE * 2, h: g.h - EDGE * 2 }, x, y)) {
      const gap = g.gaps.find((b) => inside(b.dir === 'row' ? { ...b, x: b.x - NEAR, w: b.w + NEAR * 2 } : { ...b, y: b.y - NEAR, h: b.h + NEAR * 2 }, x, y));
      if (gap) {
        const px = g.kids.get(gap.id)!;
        const [a, b] = [px[gap.index - 1]! / 3, px[gap.index]! / 3];
        const box = gap.dir === 'row' ? { ...gap, x: gap.x - a, w: a + b + GAP } : { ...gap, y: gap.y - a, h: a + b + GAP };
        return { drop: { at: 'gap', id: gap.id, index: gap.index }, box, say: 'Encaixar aqui no meio' };
      }
    }
    const all = { x: 0, y: 0, w: g.w, h: g.h };
    const sides: [Side, number][] = [['left', x], ['right', g.w - x], ['top', y], ['bottom', g.h - y]];
    const [side, near] = sides.sort((a, b) => a[1] - b[1])[0]!;
    if (near < EDGE) return { drop: { at: 'root', side }, box: part(all, side, side === 'left' || side === 'right' ? 0.2 : 0.28), say: `Lado inteiro, ${SAY[side]}` };
    if (leaf && box) {
      const body = { x: box.x, y: box.y + HEAD, w: box.w, h: box.h - HEAD };
      const reach = (d: number, size: number) => d / Math.min(size * 0.25, 120);
      const near: [Side, number][] = [['left', reach(x - body.x, body.w)], ['right', reach(body.x + body.w - x, body.w)], ['top', reach(y - body.y, body.h)], ['bottom', reach(body.y + body.h - y, body.h)]];
      const [to, d] = near.sort((a, b) => a[1] - b[1])[0]!;
      if (d < 1) return { drop: { at: 'edge', id: leaf.id, side: to }, box: part(box, to, 0.5), say: `Dividir, ${SAY[to]}` };
    }
  }
  const own = l.floats.find((f) => f.tabs.length === 1 && f.tabs[0] === p);
  const size = fitFloat({ x: x - 60, y: y - 15, w: own?.w ?? 360, h: own?.h ?? 420 }, g.w, g.h);
  return { drop: { at: 'float', ...size }, box: size, say: 'Janela flutuante' };
}
