import type { TrailStep } from '../../core/trail';
import type { Graph } from '../../core/types';
import { exitKey } from '../routeSearch';

/** Usa a saída tomada, pois passos consecutivos podem pertencer a ramos diferentes. */
export function edgeMarks(graph: Graph, live: TrailStep[]) {
  const taken = new Set(live.flatMap(s => s.exit ? [exitKey(s.ref, s.exit)] : []));
  const visited = new Set(live.filter(s => s.ref.graphId === graph.id).map(s => s.ref.nodeId));
  const groups = new Map<string, number[]>();
  const marks = graph.edges.map((e, i) => {
    const output = exitKey({ graphId: graph.id, nodeId: e.source }, e.sourceHandle);
    const flow = e.targetHandle === 'in';
    if (flow) {
      const group = groups.get(output) ?? [];
      group.push(i);
      groups.set(output, group);
    }
    const onPath = flow ? taken.has(output) : visited.has(e.target);
    const order = !flow && e.order !== undefined ? e.order + 1 : undefined;
    return { output, onPath, order };
  });
  for (const group of groups.values()) {
    if (group.length > 1) group.forEach((i, index) => { marks[i]!.order = index + 1; });
  }
  return marks;
}
