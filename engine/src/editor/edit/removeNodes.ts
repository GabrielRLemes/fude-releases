import { newId } from '../../core/ids';
import type { GEdge, Graph } from '../../core/types';

/** Retira um trecho da sequência sem escolher pelo autor entre saídas diferentes. */
export function removeNodes(graph: Graph, removed: Set<string>) {
  graph.nodes = graph.nodes.filter(n => !removed.has(n.id));
  const next = new Map<string, GEdge[]>();
  for (const e of graph.edges) {
    if (!removed.has(e.source) || !['out', 'back', 'none'].includes(e.sourceHandle) || e.targetHandle !== 'in') continue;
    const list = next.get(e.source) ?? [];
    list.push(e);
    next.set(e.source, list);
  }

  // A primeira chegada por saída ganha, inclusive quando já havia um fio direto.
  const visited = new Map<string, Set<string>>();
  const result: GEdge[] = [];
  for (const e of graph.edges) {
    if (removed.has(e.source)) continue;
    if (e.targetHandle !== 'in') {
      if (!removed.has(e.target)) result.push(e);
      continue;
    }
    const key = JSON.stringify([e.source, e.sourceHandle]);
    const seen = visited.get(key) ?? new Set<string>();
    visited.set(key, seen);
    const pending = [e];
    let first = true;
    while (pending.length) {
      const dest = pending.pop()!;
      if (seen.has(dest.target)) continue;
      seen.add(dest.target);
      if (removed.has(dest.target)) {
        const outs = next.get(dest.target) ?? [];
        for (let i = outs.length - 1; i >= 0; i--) pending.push(outs[i]!);
      } else {
        result.push(dest === e ? e : { ...e, id: first ? e.id : newId('e'), target: dest.target });
        first = false;
      }
    }
  }
  graph.edges = result;
}
