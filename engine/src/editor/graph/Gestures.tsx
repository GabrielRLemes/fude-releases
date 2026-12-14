// Gestos de arrastar no vazio do grafo, desenhados por cima do canvas:
// - selecao por retangulo ou laco (Shift = soma a selecao atual);
// - faca (Ctrl+arrastar): corta os fios que a linha cruza, com previa em vermelho.
// Os gestos sao pegos na fase de captura, antes do React Flow (que senao moveria a vista).

import { useReactFlow, type Node } from '@xyflow/react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { usePrefs } from '../prefs';
import { FRAME_PREFIX } from './VNFrame';

type XY = { x: number; y: number };
type Gesture = { kind: 'rect' | 'lasso' | 'knife'; pts: XY[]; additive: boolean };

export interface GestureHandlers {
  /** ids de nodes do grafo e ids de molduras (sem prefixo) dentro da forma */
  onSelect(nodes: string[], frames: string[], additive: boolean): void;
  onCutPreview(edges: string[]): void;
  onCut(edges: string[]): void;
}

const MIN_DRAG = 4;

function segHit(a: XY, b: XY, c: XY, d: XY) {
  const r = (p: XY, q: XY, s: XY) => (q.x - p.x) * (s.y - p.y) - (q.y - p.y) * (s.x - p.x);
  const d1 = r(c, d, a);
  const d2 = r(c, d, b);
  const d3 = r(a, b, c);
  const d4 = r(a, b, d);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

function inPoly(p: XY, poly: XY[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** fios (ids) que a polilinha da faca cruza; caminhos do SVG estao em coordenadas do grafo */
function edgesCut(root: HTMLElement, knife: XY[]): string[] {
  if (knife.length < 2) return [];
  const out: string[] = [];
  root.querySelectorAll<SVGGElement>('.react-flow__edge').forEach((g) => {
    const id = g.dataset.id;
    const path = g.querySelector<SVGPathElement>('path.vn-edge-base') ?? g.querySelector<SVGPathElement>('path');
    if (!id || !path) return;
    const len = path.getTotalLength();
    const step = Math.max(6, len / 400);
    let prev = path.getPointAtLength(0);
    for (let s = step; s <= len + step; s += step) {
      const cur = path.getPointAtLength(Math.min(s, len));
      for (let k = 1; k < knife.length; k++) {
        if (segHit(prev, cur, knife[k - 1]!, knife[k]!)) {
          out.push(id);
          return;
        }
      }
      prev = cur;
    }
  });
  return out;
}

/** no React Flow 12 os nodes ficam dentro do .react-flow__pane: so conta o vazio de verdade */
const BUSY = '.react-flow__node, .react-flow__edge, .react-flow__handle, .react-flow__panel, .react-flow__edgeupdater, .react-flow__nodesselection-rect, .react-flow__resize-control';
export function onEmpty(t: EventTarget | null) {
  const el = t instanceof Element ? t : null;
  return !!el?.closest('.react-flow__pane') && !el.closest(BUSY);
}

const rectOf = (n: Node) => ({ x: n.position.x, y: n.position.y, w: n.measured?.width ?? n.width ?? 200, h: n.measured?.height ?? n.height ?? 120 });

export function GestureLayer({ host, enabled, h }: { host: RefObject<HTMLDivElement | null>; enabled: boolean; h: GestureHandlers }) {
  const rf = useReactFlow();
  const [g, setG] = useState<Gesture | null>(null);
  const live = useRef<Gesture | null>(null);
  const handlers = useRef(h);
  handlers.current = h;

  useEffect(() => {
    const el = host.current;
    if (!el || !enabled) return;
    let swallowMouse = false;
    let start: XY | null = null;
    let raf = 0;

    const local = (e: PointerEvent): XY => {
      const b = el.getBoundingClientRect();
      return { x: e.clientX - b.left, y: e.clientY - b.top };
    };
    const toFlow = (p: XY) => {
      const b = el.getBoundingClientRect();
      return rf.screenToFlowPosition({ x: p.x + b.left, y: p.y + b.top });
    };

    const down = (e: PointerEvent) => {
      if (e.button !== 0 || !onEmpty(e.target)) return;
      const { dragMode, selectTool } = usePrefs.getState();
      let kind: Gesture['kind'] | null = null;
      if (e.ctrlKey || e.metaKey) kind = 'knife';
      else if (dragMode === 'select' || e.shiftKey) kind = selectTool === 'lasso' ? 'lasso' : 'rect';
      if (!kind) return;
      e.preventDefault();
      e.stopPropagation();
      swallowMouse = true;
      start = local(e);
      live.current = { kind, pts: [start], additive: e.shiftKey };
      window.addEventListener('pointermove', move, true);
      window.addEventListener('pointerup', up, true);
      window.addEventListener('keydown', esc, true);
    };
    // o d3-zoom do React Flow escuta mousedown (nao pointerdown): engole o mousedown do mesmo clique
    const mouseDown = (e: MouseEvent) => {
      if (!swallowMouse) return;
      swallowMouse = false;
      e.stopPropagation();
    };

    const move = (e: PointerEvent) => {
      const cur = live.current;
      if (!cur || !start) return;
      const p = local(e);
      if (cur.kind === 'rect') cur.pts = [start, p];
      else {
        const last = cur.pts[cur.pts.length - 1]!;
        if (Math.hypot(p.x - last.x, p.y - last.y) >= 3) cur.pts = [...cur.pts, p];
      }
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const c = live.current;
        if (!c) return;
        setG({ ...c });
        if (c.kind === 'knife') handlers.current.onCutPreview(edgesCut(el, c.pts.map(toFlow)));
      });
    };

    const finish = (apply: boolean) => {
      // preventDefault no pointerdown ja impede o mousedown: sem isso a flag engoliria o proximo clique
      swallowMouse = false;
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('keydown', esc, true);
      cancelAnimationFrame(raf);
      raf = 0;
      const c = live.current;
      live.current = null;
      start = null;
      setG(null);
      if (!c) return;
      if (c.kind === 'knife') handlers.current.onCutPreview([]);
      if (!apply) return;
      const a = c.pts[0]!;
      const b = c.pts[c.pts.length - 1]!;
      const tiny = c.pts.every((p) => Math.hypot(p.x - a.x, p.y - a.y) < MIN_DRAG);
      if (c.kind === 'knife') {
        if (!tiny) handlers.current.onCut(edgesCut(el, c.pts.map(toFlow)));
        return;
      }
      // clique simples no vazio (sem arrastar): limpa a selecao, como antes
      if (tiny) {
        if (!c.additive) handlers.current.onSelect([], [], false);
        return;
      }
      const all = rf.getNodes();
      const nodes: string[] = [];
      const frames: string[] = [];
      if (c.kind === 'rect') {
        const p = toFlow(a);
        const q = toFlow(b);
        const box = { x0: Math.min(p.x, q.x), y0: Math.min(p.y, q.y), x1: Math.max(p.x, q.x), y1: Math.max(p.y, q.y) };
        for (const n of all) {
          const r = rectOf(n);
          if (n.type === 'frame') {
            // moldura so entra se couber inteira (senao arrastar dentro de uma moldura grande a pegaria sempre)
            if (r.x >= box.x0 && r.y >= box.y0 && r.x + r.w <= box.x1 && r.y + r.h <= box.y1) frames.push(n.id.slice(FRAME_PREFIX.length));
          } else if (r.x < box.x1 && r.x + r.w > box.x0 && r.y < box.y1 && r.y + r.h > box.y0) nodes.push(n.id);
        }
      } else {
        const poly = c.pts.map(toFlow);
        for (const n of all) {
          const r = rectOf(n);
          const corners = [
            { x: r.x, y: r.y },
            { x: r.x + r.w, y: r.y },
            { x: r.x, y: r.y + r.h },
            { x: r.x + r.w, y: r.y + r.h },
          ];
          if (n.type === 'frame') {
            if (corners.every((k) => inPoly(k, poly))) frames.push(n.id.slice(FRAME_PREFIX.length));
          } else if (inPoly({ x: r.x + r.w / 2, y: r.y + r.h / 2 }, poly)) nodes.push(n.id);
        }
      }
      handlers.current.onSelect(nodes, frames, c.additive);
    };
    const up = () => finish(true);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      finish(false);
    };

    el.addEventListener('pointerdown', down, true);
    el.addEventListener('mousedown', mouseDown, true);
    return () => {
      el.removeEventListener('pointerdown', down, true);
      el.removeEventListener('mousedown', mouseDown, true);
      if (live.current) finish(false);
    };
  }, [host, enabled, rf]);

  if (!g) return null;
  const a = g.pts[0]!;
  const b = g.pts[g.pts.length - 1]!;
  return (
    <svg className={`vn-gesture k-${g.kind}`} aria-hidden>
      {g.kind === 'rect' ? (
        <rect x={Math.min(a.x, b.x)} y={Math.min(a.y, b.y)} width={Math.abs(b.x - a.x)} height={Math.abs(b.y - a.y)} />
      ) : (
        <polyline points={g.pts.map((p) => `${p.x},${p.y}`).join(' ')} />
      )}
    </svg>
  );
}
