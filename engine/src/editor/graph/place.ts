// Onde um node novo entra: no ponto pedido (centro do grafo ou cursor) ou no lugar livre mais perto,
// sem cobrir nodes existentes (usa o tamanho medido pelo React Flow).

import type { ReactFlowInstance } from '@xyflow/react';
import { getDef } from '../../core/catalog';
import { freeSpot } from '../placement';

const NEW_NODE = { w: 200, h: 120 };

/** altura estimada do node novo (ainda nao medido): cabecalho + descricao + portas + resumo, com folga */
export function estimateSize(type: string): { w: number; h: number } {
  const def = getDef(type);
  if (!def) return NEW_NODE;
  const data = def.defaults();
  const rows = Math.max(def.inputs(data).length, def.outputs(data).length, 1);
  return { w: NEW_NODE.w, h: 26 + 18 + 8 + rows * 18 + 40 };
}

/** `want` = canto superior esquerdo desejado, em coordenadas do grafo */
export function placeFree(rf: Pick<ReactFlowInstance, 'getNodes'>, want: { x: number; y: number }, type?: string) {
  const rects = rf.getNodes().map((n) => ({
    x: n.position.x,
    y: n.position.y,
    w: n.measured?.width ?? n.width ?? NEW_NODE.w,
    h: n.measured?.height ?? n.height ?? NEW_NODE.h,
  }));
  return freeSpot(want, type ? estimateSize(type) : NEW_NODE, rects, 24);
}

/** centro da area visivel do grafo, ja descontando metade do node */
export function centerWant(rf: Pick<ReactFlowInstance, 'screenToFlowPosition'>) {
  const r = [...document.querySelectorAll('.canvas')].map((c) => c.getBoundingClientRect()).find((b) => b.width > 0 && b.height > 0);
  const c = r ? rf.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 }) : { x: 0, y: 0 };
  return { x: c.x - NEW_NODE.w / 2, y: c.y - NEW_NODE.h / 2 };
}
