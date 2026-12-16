import { getDef, socketOf } from '../../core/catalog';
import { graphById } from '../../core/graph';
import type { GEdge, GraphRef, Project } from '../../core/types';
import { canConnect } from '../../core/validate';

/** Troca só os destinos dos três fios. O node e seus dados ficam no lugar. */
export function moveLinks(project: Project, ref: GraphRef, after: GraphRef, handle: string): GEdge[] | null {
  const graph = graphById(project, ref.graphId);
  if (graph?.kind !== 'story' || after.graphId !== graph.id || ref.nodeId === after.nodeId) return null;
  const nodes = new Map(graph.nodes.map(n => [n.id, n]));
  const node = nodes.get(ref.nodeId);
  const anchor = nodes.get(after.nodeId);
  const def = node && getDef(node.type);
  if (!node || !anchor || !def || socketOf(anchor.type, anchor.data, 'out', handle)?.kind !== 'flow') return null;
  const inputs = def.inputs(node.data).filter(s => s.kind === 'flow');
  const outputs = def.outputs(node.data).filter(s => s.kind === 'flow');
  if (inputs.length !== 1 || outputs.length !== 1) return null;
  const incoming = graph.edges.filter(e => e.target === node.id && e.targetHandle === inputs[0]!.id);
  const outgoing = graph.edges.filter(e => e.source === node.id && e.sourceHandle === outputs[0]!.id);
  const destinations = graph.edges.filter(e => e.source === anchor.id && e.sourceHandle === handle);
  if (incoming.length !== 1 || outgoing.length !== 1 || destinations.length !== 1) return null;
  const into = incoming[0]!, out = outgoing[0]!, dest = destinations[0]!;
  if (dest === into || into === out || dest.targetHandle !== 'in' || out.targetHandle !== 'in') return null;
  if (graph.edges.some(e => e !== into && e.source === into.source && e.sourceHandle === into.sourceHandle)) return null;

  // A origem e o destino devem pertencer a uma mesma sequência sem decisão do jogador.
  const next = new Map<string, string[]>();
  for (const e of graph.edges) {
    if (e.targetHandle !== 'in' || nodes.get(e.source)?.type === 'choice') continue;
    const list = next.get(e.source) ?? [];
    list.push(e.target);
    next.set(e.source, list);
  }
  function reaches(from: string, to: string) {
    const seen = new Set([from]);
    for (const id of seen) {
      if (id === to) return true;
      for (const child of next.get(id) ?? []) seen.add(child);
    }
    return false;
  }
  if (!reaches(dest.target, node.id) && (anchor.type === 'choice' || !reaches(node.id, anchor.id))) return null;

  const to = (edge: GEdge, target: GEdge): GEdge => ({
    id: edge.id, source: edge.source, sourceHandle: edge.sourceHandle,
    target: target.target, targetHandle: target.targetHandle,
  });
  const links = [to(into, out), to(dest, into), to(out, dest)];
  return links.every(e => canConnect(project, graph.id, e.source, e.sourceHandle, e.target, e.targetHandle).ok)
    ? links : null;
}
