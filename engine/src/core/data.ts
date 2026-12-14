// Avaliacao pull dos nodes de dados (D4/R1.3).

import { getDef } from './catalog';
import { incoming } from './graph';
import type { EffectKind, EffectValue, GNode, Graph, TextStyleValue } from './types';

const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

function computeNode(node: GNode): unknown {
  const def = getDef(node.type);
  if (!def?.pure) return undefined;
  if (def.category === 'Efeitos') {
    const fx: EffectValue = {
      kind: String(node.data.kind) as EffectKind,
      intensity: Math.min(1, Math.max(0, num(node.data.intensity, 0.5))),
      speed: Math.min(5, Math.max(0.1, num(node.data.speed, 1))),
    };
    const color = str(node.data.color);
    if (color) fx.color = color;
    return fx;
  }
  if (node.type === 'textStyle') {
    const style: TextStyleValue = {};
    const font = str(node.data.font);
    const color = str(node.data.color);
    const outline = str(node.data.outline);
    if (font) style.font = font;
    if (color) style.color = color;
    if (outline) style.outline = outline;
    style.size = num(node.data.size, 1);
    return style;
  }
  return undefined;
}

/**
 * Valores das arestas que chegam na entrada `handle` do node, em ordem.
 * `visiting` protege contra ciclos mesmo se a validacao for ignorada.
 */
export function pullInputs(graph: Graph, node: GNode, handle: string, visiting: Set<string> = new Set()): unknown[] {
  if (visiting.has(node.id)) return [];
  visiting.add(node.id);
  const values: unknown[] = [];
  for (const edge of incoming(graph, node.id, handle)) {
    const src = graph.nodes.find((n) => n.id === edge.source);
    if (!src || visiting.has(src.id)) continue;
    const v = computeNode(src);
    if (v !== undefined) values.push(v);
  }
  visiting.delete(node.id);
  return values;
}

/** Existe ciclo no subgrafo de dados se a aresta source->target for adicionada? */
export function wouldCreateDataCycle(graph: Graph, source: string, target: string): boolean {
  if (source === target) return true;
  // ha caminho de dados target -> ... -> source?
  const dataEdges = graph.edges.filter((e) => {
    const n = graph.nodes.find((x) => x.id === e.source);
    return n ? getDef(n.type)?.pure === true : false;
  });
  const stack = [target];
  const seen = new Set<string>();
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === source) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const e of dataEdges) if (e.source === cur) stack.push(e.target);
  }
  return false;
}
