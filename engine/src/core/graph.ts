import { getDef } from './catalog';
import type { Clause, GEdge, GNode, Graph, GraphFrame, GraphRef, Project, VariableDef } from './types';
import { refKey } from './types';

/** Um ponto inválido descarta a rota inteira e preserva o fio direto. */
export function edgePoints(e: Pick<GEdge, 'points'>): { x: number; y: number }[] {
  const points = e.points;
  if (!Array.isArray(points) || points.length > 64) return [];
  const result = [];
  for (const p of points) {
    if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) return [];
    result.push({ x: p.x, y: p.y });
  }
  return result;
}

export function graphFrames(graph: Pick<Graph, 'frames'> & Partial<Pick<Graph, 'nodes'>>): GraphFrame[] {
  if (!Array.isArray(graph.frames)) return [];
  const ids = new Set(graph.nodes?.map(n => n.id));
  const frames: GraphFrame[] = [];
  for (const f of graph.frames) {
    if (!f || typeof f.id !== 'string' || !f.id.trim() || ids.has(f.id) ||
        typeof f.title !== 'string' || typeof f.color !== 'string' || !/^#[\da-f]{6}$/i.test(f.color) ||
        ![f.x, f.y, f.w, f.h].every(Number.isFinite) || f.w <= 0 || f.h <= 0) continue;
    ids.add(f.id);
    const { id, title, color, x, y, w, h } = f;
    frames.push({ id, title, color, x, y, w, h });
  }
  return frames;
}

export function graphById(project: Project, graphId: string): Graph | undefined {
  return project.graphs.find((g) => g.id === graphId);
}

export function findNode(project: Project, ref: GraphRef): { graph: Graph; node: GNode } | undefined {
  const graph = graphById(project, ref.graphId);
  const node = graph?.nodes.find((n) => n.id === ref.nodeId);
  return graph && node ? { graph, node } : undefined;
}

/** Condição como veio do projeto, sem cláusulas estragadas por edição à mão. */
export function condOf(value: unknown): { mode: 'all' | 'any'; clauses: Clause[] } {
  const c = value && typeof value === 'object' ? value as { all?: unknown; any?: unknown } : {};
  const mode = !Array.isArray(c.all) && Array.isArray(c.any) ? 'any' : 'all';
  const list = c[mode];
  return { mode, clauses: Array.isArray(list) ? list.filter((x): x is Clause => !!x && typeof x === 'object') : [] };
}

export function variableById(project: Project, id: unknown): VariableDef | undefined {
  return typeof id === 'string' ? project.variables.find((v) => v.id === id) : undefined;
}

/** Destinos da saída na ordem dos fios, uma vez por ponto de chegada. */
export function targetsOf(graph: Graph, nodeId: string, handle: string): GraphRef[] {
  const targets: GraphRef[] = [];
  let seen: Set<string> | undefined;
  for (const e of graph.edges) {
    if (e.source !== nodeId || e.sourceHandle !== handle) continue;
    if (targets.length) {
      seen ??= new Set([targets[0]!.nodeId]);
      if (seen.has(e.target)) continue;
      seen.add(e.target);
    }
    targets.push({ graphId: graph.id, nodeId: e.target });
  }
  return targets;
}

/** Destino da saida flow `handle` de um node (arestas sao locais ao grafo, R1.1). */
export function nextOf(graph: Graph, nodeId: string, handle: string): GraphRef | null {
  const edge = graph.edges.find((e) => e.source === nodeId && e.sourceHandle === handle);
  return edge ? { graphId: graph.id, nodeId: edge.target } : null;
}

/** Arestas que chegam numa entrada, na ordem persistida (R1.3). */
export function incoming(graph: Graph, nodeId: string, handle: string): GEdge[] {
  return graph.edges
    .filter((e) => e.target === nodeId && e.targetHandle === handle)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

export function nodesOfType(project: Project, type: string): { graph: Graph; node: GNode }[] {
  const out: { graph: Graph; node: GNode }[] = [];
  for (const graph of project.graphs) for (const node of graph.nodes) if (node.type === type) out.push({ graph, node });
  return out;
}

export function startOf(graph: Graph): GraphRef | null {
  const n = graph.nodes.find((x) => x.type === 'start');
  return n ? { graphId: graph.id, nodeId: n.id } : null;
}

export function bootRef(project: Project): GraphRef | null {
  const found = nodesOfType(project, 'gameBoot')[0];
  return found ? { graphId: found.graph.id, nodeId: found.node.id } : null;
}

/** Chaves refKey de todas as falas dos grafos de historia (base da % de progresso). */
export function allDialogueKeys(project: Project): string[] {
  const keys: string[] = [];
  for (const g of project.graphs) {
    if (g.kind !== 'story') continue;
    for (const n of g.nodes) if (n.type === 'dialogue') keys.push(refKey({ graphId: g.id, nodeId: n.id }));
  }
  return keys;
}

/** Valor de configuracao singleton (saveConfig etc.) mesclado com o default. */
export function configOf<T extends object>(project: Project, type: string, fallback: T): T {
  const found = nodesOfType(project, type)[0];
  if (!found) return { ...fallback };
  const merged: Record<string, unknown> = { ...(fallback as Record<string, unknown>) };
  for (const k of Object.keys(fallback)) {
    const v = found.node.data[k];
    const d = (fallback as Record<string, unknown>)[k];
    if (v !== undefined && typeof v === typeof d) merged[k] = v;
  }
  return merged as T;
}

export function nodeLabel(node: GNode): string {
  return getDef(node.type)?.label ?? node.type;
}

/** Todas as cenas/starts do projeto para seletores de GraphRef. */
export function refTargets(project: Project, type: 'scene' | 'start'): { ref: GraphRef; label: string }[] {
  return nodesOfType(project, type).map(({ graph, node }) => ({
    ref: { graphId: graph.id, nodeId: node.id },
    label: type === 'scene' ? `${graph.name} › ${String(node.data.name ?? 'cena')}` : `${graph.name} › Início`,
  }));
}
