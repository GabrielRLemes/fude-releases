import { getDef, NODE_DEFS } from '../../core/catalog';
import { graphById } from '../../core/graph';
import type { GNode, Graph, Project } from '../../core/types';
import { canConnect } from '../../core/validate';

export type End = { nodeId: string; handleId: string; side: 'source' | 'target' };

function simulate(project: Project, graph: Graph): Project {
  return { ...project, graphs: project.graphs.map((g) => (g.id === graph.id ? graph : g)) };
}

/** Primeira porta compatível, usando os dados reais ao criar saídas dinâmicas (Escolha, Menu). */
export function candidateFor(project: Project, graphId: string, end: End, type: string, data: GNode['data']): string | null {
  const graph = graphById(project, graphId);
  const def = getDef(type);
  if (!graph || !def?.graphKinds.includes(graph.kind)) return null;
  if (def.singleton === 'graph' && graph.nodes.some((n) => n.type === type)) return null;
  if (def.singleton === 'project' && project.graphs.some((g) => g.nodes.some((n) => n.type === type))) return null;

  let id = '__candidate';
  while (graph.nodes.some((n) => n.id === id)) id += '_';
  const node = { id, type, data, position: { x: 0, y: 0 } };
  const trial = simulate(project, { ...graph, nodes: [...graph.nodes, node] });
  const fromSource = end.side === 'source';
  const sockets = fromSource ? def.inputs(data) : def.outputs(data);
  const match = sockets.find((s) => fromSource
    ? canConnect(trial, graphId, end.nodeId, end.handleId, id, s.id).ok
    : canConnect(trial, graphId, id, s.id, end.nodeId, end.handleId).ok);
  return match?.id ?? null;
}

export function candidatesFor(project: Project, graphId: string, end: End): { type: string; socketId: string }[] {
  return NODE_DEFS.flatMap((def) => {
    const socketId = candidateFor(project, graphId, end, def.type, def.defaults());
    return socketId === null ? [] : [{ type: def.type, socketId }];
  });
}

export function canInsert(project: Project, graphId: string, nodeId: string, edgeId: string) {
  const graph = graphById(project, graphId);
  const node = graph?.nodes.find((n) => n.id === nodeId);
  const edge = graph?.edges.find((e) => e.id === edgeId);
  const def = node && getDef(node.type);
  if (!graph || !node || !edge || !def) return null;
  if (graph.edges.some((e) => e.source === nodeId || e.target === nodeId)) return null;

  // Testa a segunda metade já com a primeira ligada, para detectar ciclos de dados.
  const edges = graph.edges.filter((e) => e !== edge);
  const without = simulate(project, { ...graph, edges });
  for (const input of def.inputs(node.data)) {
    if (!canConnect(without, graphId, edge.source, edge.sourceHandle, nodeId, input.id).ok) continue;
    const first = { ...edge, target: nodeId, targetHandle: input.id };
    const trial = simulate(project, { ...graph, edges: [...edges, first] });
    const output = def.outputs(node.data).find((s) => canConnect(trial, graphId, nodeId, s.id, edge.target, edge.targetHandle).ok);
    if (output) return { inHandle: input.id, outHandle: output.id };
  }
  return null;
}
