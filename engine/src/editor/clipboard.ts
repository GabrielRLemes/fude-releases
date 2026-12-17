import { getDef, type FieldDef, type SocketDef } from '../core/catalog';
import { KEY_LIMITS, normalizeKeys, targetOf } from '../core/fx/keys';
import { edgePoints, graphById, graphFrames } from '../core/graph';
import { newId } from '../core/ids';
import type { GEdge, GNode, GraphFrame, Project } from '../core/types';

type XY = GNode['position'];
export interface Fragment {
  format: 'fude/nodes@1';
  graphId: string;
  nodes: GNode[];
  edges: GEdge[];
  frames: GraphFrame[];
}

export function makeFragment(project: Project, graphId: string, nodeIds: string[], frameIds: string[]): Fragment {
  const graph = graphById(project, graphId);
  const selected = new Set(nodeIds);
  const frames = new Set(frameIds);
  return structuredClone({
    format: 'fude/nodes@1' as const, graphId,
    nodes: graph?.nodes.filter(n => selected.has(n.id)) ?? [],
    edges: graph?.edges.filter(e => selected.has(e.source) && selected.has(e.target)) ?? [],
    frames: graph ? graphFrames(graph).filter(f => frames.has(f.id)) : [],
  });
}

/** Só destinos internos ao trecho copiado ganham novos ids. */
export function remapRefs(data: GNode['data'], from: string, to: string, ids: Map<string, string>): GNode['data'] {
  const copy = structuredClone(data);
  function visit(value: unknown) {
    if (!value || typeof value !== 'object') return;
    const obj = value as Record<string, unknown>;
    if (obj.graphId === from && typeof obj.nodeId === 'string' && ids.has(obj.nodeId)) {
      obj.nodeId = ids.get(obj.nodeId);
      obj.graphId = to;
    }
    Object.values(obj).forEach(visit);
  }
  visit(copy);
  return copy;
}

export function placeFragment(project: Project, graphId: string, f: Fragment, at?: XY) {
  const graph = graphById(project, graphId);
  const skipped: string[] = [];
  /** Fala colada no Sistema, menu colado na História: o grafo não roda esse tipo. */
  const misplaced: string[] = [];
  const ids = new Map<string, string>();
  const used = new Set(graph?.nodes.map(n => n.type));
  for (const g of project.graphs) {
    for (const n of g.nodes) if (getDef(n.type)?.singleton === 'project') used.add(n.type);
  }
  const accepted = f.nodes.filter(n => {
    const def = getDef(n.type);
    if (def && graph && !def.graphKinds.includes(graph.kind)) {
      if (!misplaced.includes(def.label)) misplaced.push(def.label);
      return false;
    }
    if (!def || (def.singleton && used.has(n.type))) {
      skipped.push(def?.label ?? n.type);
      return false;
    }
    used.add(n.type);
    ids.set(n.id, newId('n'));
    return true;
  });
  const anchors = [...accepted.map(n => n.position), ...f.frames];
  const dx = at && anchors.length ? at.x - Math.min(...anchors.map(p => p.x)) : 32;
  const dy = at && anchors.length ? at.y - Math.min(...anchors.map(p => p.y)) : 32;
  const shift = (p: XY) => ({ x: p.x + dx, y: p.y + dy });
  const nodes = accepted.map(n => ({
    ...n, id: ids.get(n.id)!, position: shift(n.position), data: remapRefs(n.data, f.graphId, graphId, ids),
  }));
  const edges = f.edges.filter(e => ids.has(e.source) && ids.has(e.target)).map(e => ({
    ...e, id: newId('e'), source: ids.get(e.source)!, target: ids.get(e.target)!,
    ...(e.points && { points: edgePoints(e).map(shift) }),
  }));
  const frames = f.frames.map(frame => ({ ...frame, ...shift(frame), id: newId('f') }));
  return { nodes, edges, frames, skipped, misplaced };
}

export const serializeFragment = (f: Fragment): string => JSON.stringify(f);

const id = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const unique = (items: { id: string }[]) =>
  items.every(item => id(item?.id)) && new Set(items.map(item => item.id)).size === items.length;

// O texto vem da área de transferência do sistema. Limita também a recursão de remapRefs.
function safeTree(value: unknown, depth = 0): boolean {
  if (depth > 32) return false;
  if (typeof value === 'number') return Number.isFinite(value);
  if (!value || typeof value !== 'object') return true;
  return Object.entries(value).every(([key, v]) =>
    key !== '__proto__' && key !== 'constructor' && key !== 'toString' && safeTree(v, depth + 1));
}

function validFields(fields: FieldDef[], data: GNode['data']): boolean {
  return fields.every(field => {
    const v = data[field.key];
    if (field.type === 'keys') {
      if (!Array.isArray(v) || v.length > KEY_LIMITS.count || !unique(v)) return false;
      return v.every(item => {
        const [key] = normalizeKeys([item], targetOf(data));
        return key && Object.entries(key).every(([k, value]) => item[k] === value)
          && Object.keys(item).every(k => Object.hasOwn(key, k));
      });
    }
    if (v == null) return true;
    if (field.type === 'longtext' || field.type === 'richtext') return typeof v === 'string';
    if (field.type === 'items') return Array.isArray(v) && unique(v)
      && v.every(item => validFields(field.itemFields ?? [], item));
    if (field.type === 'cond') {
      if (!record(v)) return false;
      const clauses = v.all ?? v.any;
      return Array.isArray(clauses) && clauses.every(record);
    }
    if (field.type === 'graphRef') return record(v) && id(v.graphId) && id(v.nodeId);
    if (field.type === 'transition') return record(v) && id(v.kind) && Number.isFinite(v.duration)
      && (v.rule == null || id(v.rule)) && (v.ruleAssetId == null || id(v.ruleAssetId))
      && (v.soft == null || Number.isFinite(v.soft)) && (v.invert == null || typeof v.invert === 'boolean')
      && (v.side == null || typeof v.side === 'string') && (v.color == null || typeof v.color === 'string');
    return typeof v !== 'object';
  });
}

export function parseFragment(text: string): Fragment | null {
  if (text.length > 2_000_000) return null;
  try {
    const f = JSON.parse(text) as Fragment;
    if (f?.format !== 'fude/nodes@1' || !id(f.graphId) || !Array.isArray(f.nodes) ||
        !Array.isArray(f.edges) || !Array.isArray(f.frames) || (!f.nodes.length && !f.frames.length) ||
        !safeTree(f) || !unique(f.nodes) || !unique(f.edges) || !unique(f.frames)) return null;
    if (graphFrames(f).length !== f.frames.length) return null;
    const sockets = new Map<string, SocketDef>();
    const key = (node: string, side: string, handle: string) => JSON.stringify([node, side, handle]);
    for (const n of f.nodes) {
      const def = getDef(n.type);
      if (!def || !record(n.data) || !validFields(def.fields, n.data) ||
          !Number.isFinite(n.position?.x) || !Number.isFinite(n.position?.y) ||
          (n.collapsed !== undefined && typeof n.collapsed !== 'boolean')) return null;
      for (const s of def.inputs(n.data)) sockets.set(key(n.id, 'in', s.id), s);
      for (const s of def.outputs(n.data)) sockets.set(key(n.id, 'out', s.id), s);
    }
    const flow = new Set<string>();
    for (const e of f.edges) {
      const from = key(e.source, 'out', e.sourceHandle);
      const to = key(e.target, 'in', e.targetHandle);
      const out = sockets.get(from), input = sockets.get(to);
      if (!out || !input || e.source === e.target || out.kind !== input.kind || out.dataType !== input.dataType ||
          (e.order !== undefined && !Number.isFinite(e.order)) ||
          (e.points !== undefined && (!Array.isArray(e.points) || edgePoints(e).length !== e.points.length))) return null;
      if (out.kind === 'flow') {
        const pair = JSON.stringify([from, to]);
        if (flow.has(pair)) return null;
        flow.add(pair);
      } else if (!input.multi) sockets.delete(to);
    }
    return f;
  } catch {
    return null;
  }
}
