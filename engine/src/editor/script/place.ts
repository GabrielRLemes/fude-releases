// Onde uma fala nova entra quando o autor nao apontou nenhuma: o fim do trecho que comeca num node.

import { getDef } from '../../core/catalog';
import { targetsOf } from '../../core/graph';
import type { Graph, GraphRef } from '../../core/types';

export interface Spot { after: GraphRef; handle: string }

/** segue a saida unica a partir de `from` (ou do Inicio) ate o fio acabar ou a historia se dividir */
export function tailOf(graph: Graph, from?: string): Spot | null {
  let node = graph.nodes.find((n) => (from ? n.id === from : n.type === 'start'));
  const seen = new Set<string>();
  let spot: Spot | null = null;
  while (node && !seen.has(node.id)) {
    seen.add(node.id);
    const outs = getDef(node.type)?.outputs(node.data).filter((s) => s.kind === 'flow') ?? [];
    if (outs.length !== 1) break;
    const handle = outs[0]!.id;
    spot = { after: { graphId: graph.id, nodeId: node.id }, handle };
    const next = targetsOf(graph, node.id, handle);
    if (next.length !== 1) break;
    node = graph.nodes.find((n) => n.id === next[0]!.nodeId);
  }
  return spot;
}

/** o fio que chega nesta fala, se for um so: escrever antes dela */
export function before(graph: Graph, nodeId: string): Spot | null {
  const ins = graph.edges.filter((e) => e.target === nodeId && e.targetHandle === 'in');
  return ins.length === 1 ? { after: { graphId: graph.id, nodeId: ins[0]!.source }, handle: ins[0]!.sourceHandle } : null;
}
