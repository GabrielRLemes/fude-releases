// Estado do editor (zustand). Toda alteracao do projeto passa por `commit`, que incrementa editVersion
// (R2.1: invalida snapshots do preview) e marca o projeto como sujo para o autosave em disco.

import { create } from 'zustand';
import { getDef, socketOf } from '../core/catalog';
import { edgePoints, graphById as graphOf, graphFrames } from '../core/graph';
import { splitLine } from '../core/script';
import { newId } from '../core/ids';
import type { Asset, Character, GEdge, GNode, Graph, GraphFrame, GraphRef, Project, VariableDef } from '../core/types';
import { canConnect } from '../core/validate';
import { httpProjectStore, type ProjectStore } from './projectStore';

import { History, combine, edit, type CommitOptions, type HistEntry } from './history';
import { makeFragment, placeFragment, remapRefs, type Fragment } from './clipboard';
import { contentProblem, fileProblem, FOLDERS, suggestedName } from './importFiles';
import { moveLinks } from './edit/moveStep';
import { removeNodes } from './edit/removeNodes';
import { canInsert, candidateFor, type End } from './edit/compat';
import { estimateSize } from './graph/place';
import { freeSpot } from './placement';

export type XY = GNode['position'];
export interface Selection {
  graphId: string | null;
  nodes: string[];
  edges: string[];
  frames: string[];
}
type Link = Omit<GEdge, 'id'>;
type FrameRect = XY & { w: number; h: number; color?: string };

export interface EditorState {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  selection: Selection;
  commit(label: string, fn: (p: Project) => void, opts?: CommitOptions): void;
  transaction<T>(label: string, fn: () => T): T;
  undo(): void;
  redo(): void;
  setSelection(sel: Partial<Selection> & { graphId: string }, primary?: string | null): void;
  selectAll(): void;
  deleteSelection(): void;
  copySelection(): Fragment | null;
  pasteFragment(f: Fragment, at?: XY): string[];
  duplicateSelection(): void;
  moveNodes(graphId: string, moves: { id: string; position: XY }[]): void;
  replacedBy(graphId: string, e: Link): GEdge | null;
  reconnect(graphId: string, edgeId: string, e: Link): string | null;
  insertLines(after: GraphRef, handle: string, lines: Line[], newCharacters?: Character[]): GraphRef[];
  splitDialogue(ref: GraphRef, at: number): GraphRef | null;
  moveStep(ref: GraphRef, after: GraphRef, handle: string): boolean;
  removeLine(ref: GraphRef): GraphRef | null;
  insertOnEdge(graphId: string, nodeId: string, edgeId: string): boolean;
  connectNew(type: string, at: XY, end: End): string | null;
  addFrame(graphId: string, rect: FrameRect, title?: string): string;
  updateFrame(graphId: string, id: string, patch: Partial<Omit<GraphFrame, 'id'>>): void;
  moveFrame(graphId: string, id: string, to: XY, carry: string[]): void;
  importFilesAsNodes(files: File[], at: XY): Promise<void>;
  store: ProjectStore;
  projectName: string | null;
  project: Project | null;
  activeGraphId: string | null;
  selected: GraphRef | null;
  editVersion: number;
  /** sobe a cada projeto aberto, mesmo reaberto, copia ou recuperado: editVersion volta a 0 e nao distingue */
  opens: number;
  /** contador de qualquer mudanca (inclui mover node), para o autosave em disco */
  changes: number;
  dirty: boolean;
  saving: boolean;
  status: string;
  /** pedido para o canvas centralizar um node */
  focusRequest: { ref: GraphRef; n: number } | null;
  playerOpen: boolean;

  openProject(name: string, project: Project): void;
  mutate(fn: (p: Project) => void, label?: string): void;
  setActiveGraph(id: string): void;
  select(ref: GraphRef | null, focus?: boolean): void;
  setStatus(s: string): void;
  setPlayerOpen(v: boolean): void;

  addNode(type: string, position: { x: number; y: number }, data?: Record<string, unknown>): string | null;
  updateNodeData(ref: GraphRef, patch: Record<string, unknown>): void;
  moveNode(ref: GraphRef, position: { x: number; y: number }): void;
  setNodeCollapsed(ref: GraphRef, collapsed: boolean): void;
  setEdgePoints(graphId: string, edgeId: string, points: NonNullable<GEdge['points']>): void;
  deleteNodes(graphId: string, ids: string[]): void;
  connect(graphId: string, e: Omit<GEdge, 'id'>): string | null;
  deleteEdges(graphId: string, ids: string[]): void;
  setEdgeOrder(graphId: string, edgeIds: string[]): void;
  addGraph(kind: Graph['kind'], name: string): void;
  renameGraph(id: string, name: string): void;
  removeGraph(id: string): void;
  /** move o grafo para a posicao `to` (indice entre os grafos do mesmo tipo) */
  moveGraph(id: string, to: number): void;
  /** copia independente do grafo: ids novos e destinos internos (Ir para cena etc.) remapeados */
  duplicateGraph(id: string, name: string): void;

  upsertCharacter(c: Character): void;
  removeCharacter(id: string): void;
  upsertVariable(v: VariableDef): void;
  removeVariable(id: string): void;
  addAsset(a: Asset): void;
  removeAsset(id: string): void;

  saveNow(): Promise<void>;
}

function selectionOf(graph?: Graph, sel?: Partial<Selection>, primary?: string | null) {
  const keep = (ids: string[] = [], items: { id: string }[] = []) => {
    if (!ids.length) return [];
    const valid = new Set(items.map(item => item.id));
    return [...new Set(ids)].filter(id => valid.has(id));
  };
  const current = graph?.id === sel?.graphId ? sel : undefined;
  const nodes = keep(current?.nodes, graph?.nodes);
  const selection = {
    graphId: graph?.id ?? null, nodes,
    edges: keep(current?.edges, graph?.edges), frames: keep(current?.frames, graph?.frames),
  };
  const nodeId = primary === null ? null : primary && nodes.includes(primary) ? primary : nodes.at(-1);
  return { selection, selected: graph && nodeId ? { graphId: graph.id, nodeId } : null };
}

function ports(graph: Graph, e: Link) {
  const tgt = graph.nodes.find(n => n.id === e.target);
  const inSock = tgt && socketOf(tgt.type, tgt.data, 'in', e.targetHandle);
  const sameInput = (x: GEdge) => x.target === e.target && x.targetHandle === e.targetHandle;
  // entrada de dados simples: no maximo 1 aresta (substitui) (R1.3)
  const replaces = (x: GEdge) => inSock?.kind === 'data' && !inSock.multi && sameInput(x);
  const duplicate = (x: GEdge) => inSock?.kind === 'flow' && sameInput(x) && x.source === e.source && x.sourceHandle === e.sourceHandle;
  return { sameInput, replaces, duplicate, multi: inSock?.multi };
}

function link(graph: Graph, e: Link, id: string, old?: GEdge) {
  const { sameInput, replaces, multi } = ports(graph, e);
  const edge = { ...e, id };
  delete edge.order;
  if (multi) {
    edge.order = old && sameInput(old) ? old.order :
      graph.edges.filter(sameInput).reduce((m, x) => Math.max(m, x.order ?? 0), -1) + 1;
  }
  for (let i = graph.edges.length - 1; i >= 0; i--) {
    const x = graph.edges[i]!;
    if (x.id === id) graph.edges[i] = edge;
    else if (replaces(x)) graph.edges.splice(i, 1);
  }
  if (!old) graph.edges.push(edge);
}

type Line = { speakerId: string | null; text: string };

/** falas lado a lado antes de comecar outra fileira embaixo */
const ROW = 8;
/** comeco da fileira que termina neste node: falas ligadas, uma a direita da outra */
function rowOf(graph: Graph, node: GNode): XY[] {
  const row = [node.position];
  for (let n: GNode | undefined = node; n && row.length < ROW;) {
    const id: string = n.id;
    const from = graph.edges.find(e => e.target === id && e.targetHandle === 'in')?.source;
    n = graph.nodes.find(x => x.id === from);
    if (!n || n.position.y !== node.position.y || n.position.x >= row[0]!.x) break;
    row.unshift(n.position);
  }
  return row.map(p => ({ ...p }));
}

function insertDraft(p: Project, after: GraphRef, handle: string, lines: Line[], characters: Character[] = []) {
  const graph = graphOf(p, after.graphId);
  const anchor = graph?.nodes.find(n => n.id === after.nodeId);
  if (!graph || graph.kind !== 'story' || !anchor || !lines.length ||
      socketOf(anchor.type, anchor.data, 'out', handle)?.kind !== 'flow') return [];

  const outgoing = graph.edges.filter(e => e.source === anchor.id && e.sourceHandle === handle);
  const old = outgoing[0];
  const rects = graph.nodes.map(n => {
    const size = estimateSize(n.type);
    const rows = getDef(n.type)?.outputs(n.data).length ?? 0;
    return { ...n.position, w: size.w, h: Math.max(size.h, 92 + rows * 18) };
  });
  const size = estimateSize('dialogue');
  const def = getDef('dialogue')!;
  let previous = anchor;
  let row = rowOf(graph, anchor);
  const refs: GraphRef[] = [];
  for (const line of lines) {
    const last = row.at(-1)!;
    const want = row.length < ROW ? { x: last.x + size.w + 48, y: last.y } : { x: row[0]!.x, y: last.y + size.h + 72 };
    const position = freeSpot(want, size, rects);
    if (position.y === last.y && position.x > last.x) row.push(position);
    else row = [position];
    rects.push({ ...position, ...size });
    const node = { id: newId('n'), type: 'dialogue', position, data: { ...def.defaults(), ...line } };
    graph.nodes.push(node);
    refs.push({ graphId: graph.id, nodeId: node.id });
    const to = { target: node.id, targetHandle: 'in' };
    if (previous === anchor) {
      link(graph, { ...old, source: anchor.id, sourceHandle: handle, ...to }, old?.id ?? newId('e'), old);
    } else {
      // As portas entre duas falas novas estão livres. Evita varrer o grafo a cada linha.
      graph.edges.push({ id: newId('e'), source: previous.id, sourceHandle: 'out', ...to });
    }
    previous = node;
  }
  if (old) {
    // O primeiro fio manteve as dobras até a fala nova. A divisão passa para depois da última fala.
    const at = graph.edges.findIndex(e => e.id === old.id);
    graph.edges.splice(at + 1, 0, {
      id: newId('e'), source: previous.id, sourceHandle: 'out', target: old.target, targetHandle: old.targetHandle,
    });
    for (const e of outgoing.slice(1)) {
      e.source = previous.id;
      e.sourceHandle = 'out';
    }
  }
  if (characters.length) {
    const ids = new Set(p.characters.map(c => c.id));
    for (const c of characters) if (!ids.has(c.id)) {
      ids.add(c.id);
      p.characters.push(c);
    }
  }
  return refs;
}

export const useEditor = create<EditorState>((set, get) => {
  let history = new History();
  let pending: HistEntry[] | undefined;
  let session = 0;

  function publish(project: Project, entry: HistEntry, navigation = false) {
    const s = get();
    const id = (navigation && entry.graphId) || s.activeGraphId;
    const graph = (id && graphOf(project, id)) || activeGraph({ ...s, project }) || project.graphs[0];
    set({
      project, activeGraphId: graph?.id ?? null, ...history.labels,
      ...selectionOf(graph, s.selection, s.selected?.nodeId),
      changes: s.changes + 1, editVersion: s.editVersion + Number(entry.semantic), dirty: true,
    });
  }

  function step(redo: boolean) {
    const p = get().project;
    if (!p || pending) return;
    const result = history.step(p, redo);
    if (result) publish(result.next, result.entry, true);
  }

  return {
    ...history.labels,
    ...selectionOf(),
    store: httpProjectStore,
    projectName: null,
    project: null,
    activeGraphId: null,
    editVersion: 0,
    opens: 0,
    changes: 0,
    dirty: false,
    saving: false,
    status: '',
    focusRequest: null,
    playerOpen: false,

    openProject(name, project) {
      if (pending) throw new Error('Transação em andamento.');
      session++;
      history = new History();
      const graphs = project.graphs.map(g => g.frames === undefined ? g : { ...g, frames: graphFrames(g) });
      const story = graphs.find(g => g.kind === 'story') ?? graphs[0];
      set({ projectName: name, project: { ...project, graphs }, activeGraphId: story?.id ?? null,
        ...selectionOf(story), ...history.labels, focusRequest: null, saving: false,
        editVersion: 0, opens: get().opens + 1, dirty: false, status: `Projeto "${name}" aberto.` });
    },

    commit(label, fn, opts) {
      const { project, activeGraphId } = get();
      if (!project) return;
      const { next, entry } = edit(project, label, fn, { graphId: activeGraphId ?? undefined, ...opts });
      if (!entry.patches.length) return;
      if (pending) {
        pending.push(entry);
        set({ project: next });
      } else {
        history.push(entry);
        publish(next, entry);
      }
    },
    mutate(fn, label = 'Editar') { get().commit(label, fn); },
    undo() { step(false); },
    redo() { step(true); },

    transaction(label, fn) {
      const before = get();
      const parent = pending;
      const entries: HistEntry[] = [];
      pending = entries;
      try {
        const result = fn();
        if (result instanceof Promise) throw new Error('Transações devem ser síncronas.');
        pending = parent;
        if (entries.length) {
          const entry = combine(label, entries);
          if (parent) parent.push(entry);
          else {
            history.push(entry);
            publish(get().project!, entry);
          }
        }
        return result;
      } catch (error) {
        pending = parent;
        set(before);
        throw error;
      }
    },

    setActiveGraph(id) {
      const p = get().project;
      if (p && graphOf(p, id)) set({ activeGraphId: id, ...selectionOf(graphOf(p, id)) });
    },
    select(ref, focus = false) {
      const s = get();
      const graphId = ref?.graphId ?? s.activeGraphId;
      if (graphId) s.setSelection({ graphId, nodes: ref ? [ref.nodeId] : [] });
      if (ref && focus) set({ focusRequest: { ref, n: (s.focusRequest?.n ?? 0) + 1 } });
    },
    setSelection(sel, primary) {
      const p = get().project;
      const graph = p && graphOf(p, sel.graphId);
      if (graph) set({ activeGraphId: graph.id, ...selectionOf(graph, sel, primary) });
    },
    selectAll() {
      const g = activeGraph(get());
      if (g) get().setSelection({ graphId: g.id, nodes: g.nodes.map(n => n.id),
        edges: g.edges.map(e => e.id), frames: g.frames?.map(f => f.id) });
    },
    deleteSelection() {
      const { graphId, nodes, edges, frames } = get().selection;
      if (!graphId) return;
      const ns = new Set(nodes), es = new Set(edges), fs = new Set(frames);
      get().commit('Apagar seleção', p => {
        const g = graphOf(p, graphId)!;
        if (ns.size) g.nodes = g.nodes.filter(n => !ns.has(n.id));
        if (ns.size || es.size) g.edges = g.edges.filter(e => !es.has(e.id) && !ns.has(e.source) && !ns.has(e.target));
        if (fs.size && g.frames) g.frames = g.frames.filter(f => !fs.has(f.id));
      }, { graphId, semantic: !!(ns.size || es.size) });
    },
    copySelection() {
      const { project, selection: { graphId, nodes, frames } } = get();
      return project && graphId && (nodes.length || frames.length) ? makeFragment(project, graphId, nodes, frames) : null;
    },
    pasteFragment(f, at) {
      const { project, activeGraphId: graphId } = get();
      if (!project || !graphId) return [];
      const { nodes, edges, frames, skipped, misplaced } = placeFragment(project, graphId, f, at);
      const where = graphOf(project, graphId)?.kind === 'system' ? 'no Sistema' : 'num capítulo de história';
      const notes = [skipped.length && `Ignorados por serem únicos: ${skipped.join(', ')}.`,
        misplaced.length && `Não funcionam ${where}: ${misplaced.join(', ')}.`].filter(Boolean);
      if (notes.length) get().setStatus(notes.join(' '));
      if (!nodes.length && !frames.length) return [];
      get().commit('Colar', p => {
        const g = graphOf(p, graphId)!;
        g.nodes.push(...nodes);
        g.edges.push(...edges);
        if (frames.length) (g.frames ??= []).push(...frames);
      }, { graphId, semantic: !!nodes.length });
      const ids = nodes.map(n => n.id);
      get().setSelection({ graphId, nodes: ids, edges: edges.map(e => e.id), frames: frames.map(f => f.id) });
      return ids;
    },
    duplicateSelection() {
      const f = get().copySelection();
      if (f) get().transaction('Duplicar seleção', () => get().pasteFragment(f));
    },
    setStatus(status) {
      set({ status });
    },
    setPlayerOpen(v) {
      set({ playerOpen: v });
    },

    addNode(type, position, data) {
      const s = get();
      const graph = s.project && s.activeGraphId ? graphOf(s.project, s.activeGraphId) : undefined;
      const def = getDef(type);
      if (!graph || !def || !s.project) return null;
      if (def.singleton === 'graph' && graph.nodes.some((n) => n.type === type)) {
        s.setStatus(`Só pode existir um "${def.label}" por grafo.`);
        return null;
      }
      if (def.singleton === 'project' && s.project.graphs.some((g) => g.nodes.some((n) => n.type === type))) {
        s.setStatus(`Só pode existir um "${def.label}" no projeto.`);
        return null;
      }
      const id = newId('n');
      const node: GNode = { id, type, position, data: { ...def.defaults(), ...(data ?? {}) } };
      s.commit(`Adicionar ${def.label}`, (p) => graphOf(p, graph.id)!.nodes.push(node));
      s.select({ graphId: graph.id, nodeId: id });
      return id;
    },

    updateNodeData(ref, patch) {
      get().commit('Editar node', (p) => {
        const g = graphOf(p, ref.graphId);
        const n = g?.nodes.find((x) => x.id === ref.nodeId);
        if (!g || !n) return;
        n.data = { ...n.data, ...patch };
        // R1.2: item removido -> remove arestas do handle dele
        const def = getDef(n.type);
        if (def) {
          const outs = new Set(def.outputs(n.data).map((o) => o.id));
          for (let i = g.edges.length - 1; i >= 0; i--) {
            const e = g.edges[i]!;
            if (e.source === n.id && !outs.has(e.sourceHandle)) g.edges.splice(i, 1);
          }
        }
      }, { graphId: ref.graphId, group: `data:${ref.graphId}:${ref.nodeId}:${Object.keys(patch).sort().join(',')}` });
    },

    moveNode(ref, position) {
      get().moveNodes(ref.graphId, [{ id: ref.nodeId, position }]);
    },
    moveNodes(graphId, moves) {
      // mover nao e edicao semantica: nao invalida snapshots do preview
      const positions = new Map(moves.map(m => [m.id, m.position]));
      get().commit(moves.length === 1 ? 'Mover node' : `Mover ${moves.length} nodes`, p => {
        for (const n of graphOf(p, graphId)?.nodes ?? []) {
          const to = positions.get(n.id);
          if (to && (to.x !== n.position.x || to.y !== n.position.y)) n.position = { ...to };
        }
      }, { graphId, semantic: false });
    },
    setNodeCollapsed(ref, collapsed) {
      get().commit(collapsed ? 'Recolher node' : 'Expandir node', p => {
        const node = graphOf(p, ref.graphId)?.nodes.find(n => n.id === ref.nodeId);
        if (node && !!node.collapsed !== collapsed) node.collapsed = collapsed;
      }, { graphId: ref.graphId, semantic: false });
    },
    setEdgePoints(graphId, edgeId, points) {
      get().commit('Editar dobras do fio', p => {
        const edge = graphOf(p, graphId)?.edges.find(e => e.id === edgeId);
        if (!edge) return;
        const clean = edgePoints({ points });
        if (clean.length) edge.points = clean;
        else if (!points.length) delete edge.points;
      }, { graphId, semantic: false, group: `pts:${edgeId}` });
    },
    deleteNodes(graphId, ids) {
      const del = new Set(ids);
      get().commit('Apagar nodes', p => {
        const g = graphOf(p, graphId);
        if (!g || !g.nodes.some(n => del.has(n.id))) return;
        g.nodes = g.nodes.filter(n => !del.has(n.id));
        g.edges = g.edges.filter(e => !del.has(e.source) && !del.has(e.target));
      }, { graphId });
    },
    replacedBy(graphId, e) {
      const p = get().project;
      const g = p && graphOf(p, graphId);
      return g?.edges.find(ports(g, e).replaces) ?? null;
    },
    connect(graphId, e) {
      const p = get().project;
      if (!p) return null;
      const ok = canConnect(p, graphId, e.source, e.sourceHandle, e.target, e.targetHandle);
      if (!ok.ok) {
        get().setStatus(`Ligação recusada: ${ok.reason}`);
        return null;
      }
      const graph = graphOf(p, graphId)!;
      if (graph.edges.some(ports(graph, e).duplicate)) return null;
      const id = newId('e');
      get().commit('Ligar nodes', proj => link(graphOf(proj, graphId)!, e, id), { graphId });
      return id;
    },
    reconnect(graphId, edgeId, e) {
      const p = get().project;
      const graph = p && graphOf(p, graphId);
      const old = graph?.edges.find(x => x.id === edgeId);
      if (!p || !graph || !old) return null;
      if (graph.edges.some(ports(graph, e).duplicate)) return null;
      const trial = { ...p, graphs: p.graphs.map(g => g === graph ? { ...g, edges: g.edges.filter(x => x !== old) } : g) };
      const ok = canConnect(trial, graphId, e.source, e.sourceHandle, e.target, e.targetHandle);
      if (!ok.ok) {
        get().setStatus(`Ligação recusada: ${ok.reason}`);
        return null;
      }
      get().commit('Religar fio', proj => link(graphOf(proj, graphId)!, { ...old, ...e }, edgeId, old), { graphId });
      return edgeId;
    },
    insertLines(after, handle, lines, newCharacters) {
      let refs: GraphRef[] = [];
      get().commit(lines.length === 1 ? 'Inserir fala' : 'Colar falas', p => {
        refs = insertDraft(p, after, handle, lines, newCharacters);
      }, { graphId: after.graphId });
      return refs;
    },
    splitDialogue(ref, at) {
      let result: GraphRef | null = null;
      get().commit('Dividir fala', p => {
        const node = graphOf(p, ref.graphId)?.nodes.find(n => n.id === ref.nodeId);
        if (node?.type !== 'dialogue') return;
        const [left, text] = splitLine(String(node.data.text ?? ''), at);
        const speakerId = typeof node.data.speakerId === 'string' ? node.data.speakerId : null;
        result = insertDraft(p, ref, 'out', [{ speakerId, text }])[0] ?? null;
        if (!result) return;
        // as duas metades falam do mesmo jeito; o atraso fica so na primeira
        const g = graphOf(p, ref.graphId)!;
        const made = g.nodes.find(n => n.id === result!.nodeId)!;
        const { speed, reveal, place } = node.data;
        Object.assign(made.data, { speed, reveal, place });
        for (const e of g.edges.filter(e => e.target === node.id && e.targetHandle !== 'in')) {
          g.edges.push({ ...e, id: newId('e'), target: made.id, points: undefined });
        }
        node.data.text = left;
      }, { graphId: ref.graphId });
      return result;
    },
    moveStep(ref, after, handle) {
      const project = get().project;
      const links = project && moveLinks(project, ref, after, handle);
      if (!links) return false;
      get().commit('Mover na linha do tempo', p => {
        const graph = graphOf(p, ref.graphId)!;
        graph.edges = graph.edges.map(e => links.find(x => x.id === e.id) ?? e);
      }, { graphId: ref.graphId });
      return true;
    },
    removeLine({ graphId, nodeId }) {
      let previous: GraphRef | null = null;
      get().commit('Apagar fala', p => {
        const g = graphOf(p, graphId);
        if (!g || !g.nodes.some(n => n.id === nodeId && n.type === 'dialogue')) return;
        const input = g.edges.find(e => e.target === nodeId && e.targetHandle === 'in' && e.source !== nodeId);
        if (input) previous = { graphId, nodeId: input.source };
        removeNodes(g, new Set([nodeId]));
      }, { graphId });
      return previous;
    },
    insertOnEdge(graphId, nodeId, edgeId) {
      const p = get().project;
      const match = p && canInsert(p, graphId, nodeId, edgeId);
      if (!match) return false;
      get().commit('Inserir node no fio', proj => {
        const g = graphOf(proj, graphId)!;
        const old = g.edges.find(e => e.id === edgeId)!;
        const { source, sourceHandle, target, targetHandle } = old;
        const first = { source, sourceHandle, target: nodeId, targetHandle: match.inHandle };
        const last = { source: nodeId, sourceHandle: match.outHandle, target, targetHandle };
        // A metade de fluxo na origem mantém a posição do fio. Em dados, a ordem pertence à entrada.
        const flow = targetHandle === 'in';
        link(g, flow ? first : last, edgeId, old);
        link(g, flow ? last : first, newId('e'));
      }, { graphId });
      return true;
    },
    connectNew(type, at, end) {
      const { project, activeGraphId: graphId } = get();
      const data = getDef(type)?.defaults();
      if (!project || !graphId || !data) return null;
      const socket = candidateFor(project, graphId, end, type, data);
      if (socket === null) return null;
      return get().transaction('Adicionar e ligar node', () => {
        const id = get().addNode(type, at, data);
        if (!id) return null;
        get().connect(graphId, end.side === 'source'
          ? { source: end.nodeId, sourceHandle: end.handleId, target: id, targetHandle: socket }
          : { source: id, sourceHandle: socket, target: end.nodeId, targetHandle: end.handleId });
        return id;
      });
    },
    deleteEdges(graphId, ids) {
      const del = new Set(ids);
      get().commit('Desligar fios', p => {
        const g = graphOf(p, graphId);
        if (g?.edges.some(e => del.has(e.id))) g.edges = g.edges.filter(e => !del.has(e.id));
      }, { graphId });
    },
    setEdgeOrder(graphId, edgeIds) {
      get().commit('Reordenar entradas', p => {
        const g = graphOf(p, graphId);
        if (!g) return;
        edgeIds.forEach((id, i) => {
          const e = g.edges.find(x => x.id === id);
          if (e) e.order = i;
        });
      }, { graphId });
    },

    addFrame(graphId, rect, title = 'Grupo') {
      const id = newId('f');
      const [frame] = graphFrames({ frames: [{ ...rect, color: rect.color ?? '#3fb8a9', id, title }] });
      const p = get().project;
      if (!frame || !p || !graphOf(p, graphId)) return '';
      get().commit('Emoldurar seleção', proj => {
        (graphOf(proj, graphId)!.frames ??= []).push(frame);
      }, { graphId, semantic: false });
      return id;
    },
    updateFrame(graphId, id, patch) {
      get().commit('Editar moldura', p => {
        const f = graphOf(p, graphId)?.frames?.find(x => x.id === id);
        if (!f) return;
        const [next] = graphFrames({ frames: [{ ...f, ...patch, id }] });
        if (next) Object.assign(f, next);
      }, { graphId, semantic: false, group: `frame:${id}:${Object.keys(patch).sort().join(',')}` });
    },
    moveFrame(graphId, id, to, carry) {
      const ids = new Set(carry);
      get().commit('Mover moldura', p => {
        const g = graphOf(p, graphId);
        const f = g?.frames?.find(x => x.id === id);
        if (!g || !f || !Number.isFinite(to.x) || !Number.isFinite(to.y)) return;
        for (const n of g.nodes) {
          if (!ids.has(n.id)) continue;
          n.position.x += to.x - f.x;
          n.position.y += to.y - f.y;
        }
        f.x = to.x;
        f.y = to.y;
      }, { graphId, semantic: false });
    },
    addGraph(kind, name) {
      const id = newId('g');
      get().commit('Adicionar grafo', (p) => {
        const nodes: GNode[] = kind === 'story' ? [{ id: newId('n'), type: 'start', position: { x: 0, y: 0 }, data: {} }] : [];
        p.graphs.push({ id, name, kind, nodes, edges: [] });
      }, { graphId: id });
      get().setActiveGraph(id);
    },
    renameGraph(id, name) {
      get().commit('Renomear grafo', (p) => {
        const g = graphOf(p, id);
        if (g) g.name = name;
      }, { graphId: id });
    },
    removeGraph(id) {
      const p = get().project;
      if (!p || p.graphs.length <= 1) return;
      get().commit('Remover grafo', (proj) => {
        proj.graphs = proj.graphs.filter((g) => g.id !== id);
      }, { graphId: id });
    },
    moveGraph(id, to) {
      get().commit('Mover grafo', (p) => {
        const g = graphOf(p, id);
        if (!g) return;
        const same = p.graphs.filter((x) => x.kind === g.kind && x.id !== id);
        same.splice(Math.max(0, Math.min(to, same.length)), 0, g);
        // mantem os grafos de outro tipo onde estavam e reordena so os do mesmo tipo
        let k = 0;
        p.graphs = p.graphs.map((x) => (x.kind === g.kind ? same[k++]! : x));
      }, { graphId: id });
    },
    duplicateGraph(id, name) {
      const src = get().project ? graphOf(get().project!, id) : undefined;
      if (!src) return;
      const gid = newId('g');
      const nodeIds = new Map(src.nodes.map((n) => [n.id, newId('n')]));
      // troca referencias {graphId, nodeId} que apontam para dentro do proprio grafo
      const copy: Graph = {
        ...structuredClone(src),
        id: gid,
        name,
        nodes: src.nodes.map((n) => ({ ...structuredClone(n), id: nodeIds.get(n.id)!, data: remapRefs(n.data, id, gid, nodeIds) })),
        ...(src.frames && { frames: src.frames.map(f => ({ ...f, id: newId('f') })) }),
        edges: src.edges.map((e) => ({ ...structuredClone(e), id: newId('e'), source: nodeIds.get(e.source)!, target: nodeIds.get(e.target)! })),
      };
      get().commit('Duplicar grafo', (p) => {
        const i = p.graphs.findIndex((g) => g.id === id);
        p.graphs.splice(i + 1, 0, copy);
      }, { graphId: gid });
      get().setActiveGraph(gid);
    },

    upsertCharacter(c) {
      get().commit('Editar personagem', (p) => {
        const i = p.characters.findIndex((x) => x.id === c.id);
        if (i >= 0) p.characters[i] = c;
        else p.characters.push(c);
      });
    },
    removeCharacter(id) {
      get().commit('Apagar personagem', (p) => {
        p.characters = p.characters.filter((c) => c.id !== id);
      });
    },
    upsertVariable(v) {
      get().commit('Editar variável', (p) => {
        const i = p.variables.findIndex((x) => x.id === v.id);
        if (i >= 0) p.variables[i] = v;
        else p.variables.push(v);
      });
    },
    removeVariable(id) {
      get().commit('Apagar variável', (p) => {
        p.variables = p.variables.filter((v) => v.id !== id);
      });
    },
    addAsset(a) {
      get().commit('Adicionar arquivo', (p) => {
        p.assets.push(a);
      });
    },
    removeAsset(id) {
      get().commit('Remover arquivo', (p) => {
        p.assets = p.assets.filter((a) => a.id !== id);
      });
    },

    async importFilesAsNodes(files, at) {
      const { store, projectName, activeGraphId: graphId } = get();
      if (!projectName || !graphId || pending) return;
      const token = session;
      const assets: Asset[] = [];
      const notices: string[] = [];
      for (const file of files) {
        try {
          const reason = fileProblem(file) ?? await contentProblem(file);
          if (reason) throw new Error(reason);
          const result = await store.uploadAsset(projectName, file);
          const folder = result.kind === 'image' ? FOLDERS.backgrounds : result.kind === 'audio' ? FOLDERS.music : undefined;
          assets.push({ ...result, id: newId('asset'), name: suggestedName(file), ...(folder && { folder }) });
        } catch (error) {
          notices.push(`${file.name}: ${(error as Error).message}`);
        }
        if (token !== session) return;
      }
      const project = get().project;
      const graph = project && graphOf(project, graphId);
      if (!graph) return;
      const nodes: GNode[] = [];
      const rects = graph.nodes.map(n => ({ ...n.position, ...estimateSize(n.type) }));
      let want = at;
      for (const asset of assets) {
        if (asset.kind === 'video' || graph.kind !== 'story') {
          notices.push(`${asset.name} importado sem node.`);
          continue;
        }
        const type = asset.kind === 'image' ? 'background' : 'playAudio';
        const size = estimateSize(type);
        const position = freeSpot(want, size, rects);
        nodes.push({ id: newId('n'), type, position, data: { ...getDef(type)!.defaults(), assetId: asset.id } });
        rects.push({ ...position, ...size });
        want = { x: position.x + size.w + 24, y: position.y };
      }
      if (assets.length) get().commit('Importar arquivos', p => {
        p.assets.push(...assets);
        graphOf(p, graphId)!.nodes.push(...nodes);
      }, { graphId });
      if (nodes.length && graphId === get().activeGraphId) get().setSelection({ graphId, nodes: nodes.map(n => n.id) });
      get().setStatus(notices.join(' ') || `Arquivos importados: ${assets.length}.`);
    },

    async saveNow() {
      const s = get();
      const token = session;
      if (!s.project || !s.projectName || s.saving || pending) return;
      const toSave = structuredClone(s.project);
      toSave.meta.revision += 1;
      const changesAtSave = s.changes;
      set({ saving: true });
      try {
        await s.store.save(s.projectName, toSave);
        if (token !== session) return;
        set((cur) => ({
          saving: false,
          // so limpa "sujo" se nada mudou durante o salvamento
          dirty: cur.changes !== changesAtSave,
          project: cur.project ? { ...cur.project, meta: { ...cur.project.meta, revision: toSave.meta.revision } } : cur.project,
          status: `Salvo (revisão ${toSave.meta.revision}).`,
        }));
      } catch (e) {
        if (token !== session) return;
        set({ saving: false, status: `Erro ao salvar: ${(e as Error).message}` });
      }
    },
  };
});

export const activeGraph = (s: EditorState): Graph | undefined =>
  s.project && s.activeGraphId ? s.project.graphs.find((g) => g.id === s.activeGraphId) : undefined;


