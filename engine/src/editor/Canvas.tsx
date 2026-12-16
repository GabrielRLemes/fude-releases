// Grafo de um capitulo (React Flow). Nodes, molduras e fios sao derivados do projeto; selecao vem da store
// (controlada), arrastos ficam locais e vao para o projeto no fim, num passo de desfazer so.
// Gestos: arrastar no vazio seleciona (retangulo/laco), Ctrl+arrastar corta fios, fio solto no vazio abre a
// busca de nodes compativeis, node solto sobre fio e inserido nele, botao direito abre menus.

import {
  applyEdgeChanges,
  applyNodeChanges,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  useNodesInitialized,
  useReactFlow,
  type Connection,
  type ConnectionLineType,
  type Edge,
  type EdgeChange,
  type FinalConnectionState,
  type Node,
  type NodeChange,
  type Viewport,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { HandIcon, LassoIcon, SelectionIcon } from '@phosphor-icons/react';
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as RMouseEvent } from 'react';
import { cardOf } from '../core/cards';
import { PARTICLE_PRESETS } from '../core/fx/particles';
import { MASK_SHAPES } from '../core/fx/rules';
import { getDef, type SocketDef } from '../core/catalog';
import { LOOK_PRESETS } from '../core/fx/look';
import { ACT_OPTIONS } from '../core/fx/acts';
import { edgePoints, graphFrames, refTargets, variableById } from '../core/graph';
import { stripMarkup } from '../core/text/markup';
import type { GEdge, GNode, Graph, Project, MaskShape, ParticleKind } from '../core/types';
import { refKey } from '../core/types';
import { canConnect } from '../core/validate';
import { canvasApi, lastMouse, copy, cut, duplicate, frameSelection, paste, removeSelection, selectAll } from './commands';
import { askConfirm } from './dialogs';
import { canInsert } from './edit/compat';
import { GestureLayer, onEmpty } from './graph/Gestures';
import { centerWant } from './graph/place';
import { keysOf } from './keys/keys';
import { reuse } from './graph/reuse';
import { VNEdge, type EdgeKind, type VNEdgeType } from './graph/VNEdge';
import { FRAME_PREFIX, VNFrameView, type VNFrameData } from './graph/VNFrame';
import { VNNodeView, type VNData } from './graph/VNNode';
import { usePaneVisible } from './layout/paneCtx';
import { useUi, type CtxMenuItem } from './layout/uiStore';
import { usePrefs } from './prefs';
import { exitKey, useFreshSearch, useRouteSearch } from './routeSearch';
import { activeGraph, useEditor } from './store';
import { useStory } from './translate/lang';

/** onde a camera estava em cada grafo (sobrevive a troca de capitulo e de espaco de trabalho) */
const viewports = new Map<string, Viewport>();
const EDGE_TYPE = { smoothstep: 'smoothstep', step: 'step', bezier: 'default', straight: 'straight' } as const;

const short = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function summarize(project: Project, node: GNode): string {
  const d = node.data;
  const charName = (id: unknown) => project.characters.find((c) => c.id === id)?.name ?? '—';
  const varName = (id: unknown) => variableById(project, id)?.name ?? '—';
  switch (node.type) {
    case 'scene':
      return String(d.name ?? '');
    case 'dialogue':
      return `${d.speakerId ? charName(d.speakerId) : 'Narrador'}: ${short(stripMarkup(String(d.text ?? '')))}`;
    case 'showText':
      return `${d.name || 'Texto'}: ${short(stripMarkup(String(d.text ?? '')))}`;
    case 'hideText':
      return String(d.name || 'todos');
    case 'background': {
      const a = project.assets.find((x) => x.id === d.assetId);
      return a?.name ?? String(d.name ?? '');
    }
    case 'showCharacter': {
      const ch = project.characters.find((c) => c.id === d.characterId);
      const ex = ch?.expressions.find((e) => e.id === d.expressionId)?.name ?? '';
      return `${ch?.name ?? '—'} ${ex} @ ${d.x}%, ${d.y}%`;
    }
    case 'moveCharacter':
      return `${charName(d.characterId)} → ${d.x}%, ${d.y}%${d.changeScale === true ? ` ×${d.scale}` : ''} · ${d.duration}s`;
    case 'camera':
      return d.mode === 'reset' ? 'voltar ao normal' : `${d.mode === 'point' ? `${d.x}%, ${d.y}%` : charName(d.characterId)} · zoom ${d.zoom}`;
    case 'animate': {
      const keys = keysOf(d);
      return `${d.target === 'camera' ? 'Câmera' : charName(d.characterId)} · ${keys.length} ${keys.length === 1 ? 'chave' : 'chaves'} · ${keys.at(-1)?.t ?? 0}s`;
    }
    case 'particles':
      return d.kind === 'stop' ? 'parar' : `${PARTICLE_PRESETS[d.kind as ParticleKind]?.label ?? '—'} · ${Math.round(Number(d.density) * 100)}%`;
    case 'sceneMask':
      return d.shape === 'stop' ? 'tirar' : `${MASK_SHAPES[d.shape as MaskShape] ?? '—'} · ${d.size}%`;
    case 'light':
      return d.kind === 'stop' ? 'apagar' : `${d.kind === 'rays' ? 'Raios' : 'Halo'} @ ${d.x}%, ${d.y}%`;
    case 'hideCharacter':
      return charName(d.characterId);
    case 'characterAction':
      return `${charName(d.characterId)}: ${ACT_OPTIONS.find((o) => o.value === d.kind)?.label ?? '—'}${Number(d.times) > 1 ? ` ×${d.times}` : ''}`;
    case 'expression': {
      const ch = project.characters.find((c) => c.id === d.characterId);
      return `${ch?.name ?? '—'} → ${ch?.expressions.find((e) => e.id === d.expressionId)?.name ?? '—'}`;
    }
    case 'setVariable':
      return `${varName(d.varId)} ${d.op === 'add' ? '+=' : d.op === 'sub' ? '-=' : d.op === 'toggle' ? '= !' : '='} ${d.op === 'toggle' ? '' : String(d.value)}`;
    case 'remember':
      return `🧠 ${varName(d.varId)}: ${short(String(d.text ?? ''), 40)}`;
    case 'forget':
      return `🧠✕ ${varName(d.varId)}`;
    case 'condition': {
      const c = d.cond as { all?: { varId: string; op: string; value: unknown }[]; any?: { varId: string; op: string; value: unknown }[] } | null;
      const list = c?.all ?? c?.any ?? [];
      const j = c?.all ? ' E ' : ' OU ';
      return list.length ? list.map((x) => `${varName(x.varId)} ${x.op} ${String(x.value)}`).join(j) : '(sempre verdadeiro)';
    }
    case 'switch':
      return varName(d.varId);
    case 'jump':
    case 'newGame': {
      const t = d.target as { graphId: string; nodeId: string } | null;
      const lbl = refTargets(project, node.type === 'jump' ? 'scene' : 'start').find(
        (x) => t && x.ref.graphId === t.graphId && x.ref.nodeId === t.nodeId,
      );
      return lbl?.label ?? '(sem destino)';
    }
    case 'end':
      return String(d.name ?? '');
    case 'wait':
      return `${d.seconds}s`;
    case 'titleCard':
    case 'passage': {
      const graph = project.graphs.find((g) => g.nodes.includes(node));
      const card = graph && cardOf(graph, node);
      return short([card?.kicker, card?.title, card?.subtitle, card?.text].filter(Boolean).join(' · '));
    }
    case 'credits': {
      const n = Array.isArray(d.pages) ? d.pages.length : 0;
      return `${n} ${n === 1 ? 'página' : 'páginas'}`;
    }
    case 'screenEffect':
      return `${d.kind} ${d.duration}s`;
    case 'colorLook':
      return `${LOOK_PRESETS.find((p) => p.id === d.preset)?.label ?? '—'}${d.target === 'background' ? ' · só o fundo' : ''}`;
    case 'playAudio':
      return `${d.channel}: ${project.assets.find((a) => a.id === d.assetId)?.name ?? '—'}`;
    case 'stopAudio':
      return String(d.channel);
    case 'mainMenu':
      return String(d.title ?? '');
    case 'saveConfig':
      return `${d.slots} slots · ${d.autosaveSlots} autosaves`;
    case 'rewindConfig':
      return d.enabled ? `${d.maxSteps} passos${d.choiceBarrier ? ' · trava em escolhas' : ''}` : 'desligado';
    default:
      if (node.type.startsWith('fx')) return [d.intensity !== undefined && `intensidade ${d.intensity}`, d.speed !== undefined && `vel. ${d.speed}`].filter(Boolean).join(' · ');
      return '';
  }
}

const nodeTypes = { vn: VNNodeView, frame: VNFrameView };
const edgeTypes = { vn: VNEdge };

type AnyNode = Node<VNData, 'vn'> | Node<VNFrameData, 'frame'>;
type XY = { x: number; y: number };

/** acima disto o grafo so desenha os nodes que aparecem na tela */
const MANY = 150;

/** node que mudou de texto ou de selecao mantem a medida: se o tamanho mudar, o React Flow percebe sozinho */
const keepMeasure = (old: AnyNode, now: AnyNode): AnyNode =>
  old.type === 'vn' && now.type === 'vn' && old.data.graphId === now.data.graphId ? { ...now, measured: old.measured } : now;

const isFrame = (id: string) => id.startsWith(FRAME_PREFIX);
const frameId = (id: string) => id.slice(FRAME_PREFIX.length);

/** tipo visual do fio: dados pelo tipo do valor; fluxo pelo que o destino faz */
function edgeKind(sock: SocketDef | undefined, target: GNode | undefined): EdgeKind {
  if (sock?.kind === 'data') return sock.dataType === 'effect' ? 'effect' : sock.dataType === 'textStyle' ? 'style' : 'data';
  if (!target) return 'flow';
  if (target.type === 'playAudio' || target.type === 'stopAudio') return 'audio';
  const tr = target.data.transition as { kind?: string } | undefined;
  if ((target.type === 'background' && tr?.kind && tr.kind !== 'none') || (target.type === 'scene' && target.data.enterFx && target.data.enterFx !== 'none')) return 'transition';
  return 'flow';
}

/** titulo curto do node para perguntas ("Esta saida ja liga em «Fala: ...»") */
function nodeTitle(project: Project, g: Graph, id: string) {
  const n = g.nodes.find((x) => x.id === id);
  if (!n) return '?';
  const s = summarize(project, n);
  return s ? `${getDef(n.type)?.label}: ${short(s, 40)}` : (getDef(n.type)?.label ?? n.type);
}

/** confirma a troca quando a ligacao nova tiraria um fio existente; true = pode seguir */
async function confirmReplace(project: Project, g: Graph, e: Omit<GEdge, 'id'>, ignore?: string): Promise<boolean> {
  const old = useEditor.getState().replacedBy(g.id, e);
  if (!old || old.id === ignore) return true;
  const sameSource = old.source === e.source && old.sourceHandle === e.sourceHandle;
  const what = sameSource ? `Esta saída já liga em «${nodeTitle(project, g, old.target)}».` : `Esta entrada já recebe de «${nodeTitle(project, g, old.source)}».`;
  return askConfirm(`${what} Trocar pela ligação nova?`, 'Trocar');
}

/** o React Flow vem em inglês */
const FLOW_LABELS = {
  'node.a11yDescription.default': 'Enter ou espaço seleciona o node. Delete apaga, Esc cancela.',
  'node.a11yDescription.keyboardDisabled': 'Enter ou espaço seleciona o node.',
  'node.a11yDescription.ariaLiveMessage': ({ x, y }: { direction: string; x: number; y: number }) => `Node movido para x ${x}, y ${y}`,
  'edge.a11yDescription.default': 'Enter ou espaço seleciona o fio. Delete apaga, Esc cancela.',
  'controls.ariaLabel': 'Vista do grafo',
  'controls.zoomIn.ariaLabel': 'Aproximar',
  'controls.zoomOut.ariaLabel': 'Afastar',
  'controls.fitView.ariaLabel': 'Ver o grafo inteiro',
  'controls.interactive.ariaLabel': 'Travar ou destravar a edição do grafo',
  'minimap.ariaLabel': 'Minimapa',
  'handle.ariaLabel': 'Ponto de ligação',
};

export function Canvas({ issuesByNode }: { issuesByNode: Map<string, number> }) {
  const project = useStory(useEditor((s) => s.project));
  const graph = useEditor(activeGraph);
  const selection = useEditor((s) => s.selection);
  const focusRequest = useEditor((s) => s.focusRequest);
  const rf = useReactFlow();
  const edgeShape = usePrefs((s) => s.edgeShape);
  const grid = usePrefs((s) => s.grid);
  const edgeAnim = usePrefs((s) => s.edgeAnim);
  const reducedMotion = usePrefs((s) => s.reducedMotion);
  const dragMode = usePrefs((s) => s.dragMode);
  const selectTool = usePrefs((s) => s.selectTool);
  const livePath = useUi((s) => s.livePath);
  // "Mostrar no grafo" (Finais): por onde a busca passou; durante a busca nao redesenha a cada fatia
  const fresh = useFreshSearch();
  const reach = useRouteSearch((s) => s.onGraph && !s.running) && graph?.kind === 'story' ? fresh : null;
  // atalhos e gestos so com o grafo visivel e fora do modo jogador
  const paneVisible = usePaneVisible();
  const playerOpen = useEditor((s) => s.playerOpen);
  const genFull = useUi((s) => s.genFullscreen);
  const modalOpen = useUi((s) => s.modals > 0 || s.quickAdd !== null);
  const keysOn = paneVisible && !playerOpen && !genFull && !modalOpen;
  const host = useRef<HTMLDivElement>(null);
  const [cutIds, setCutIds] = useState<string[]>([]);
  const insertHint = useUi((s) => s.insertHint);

  const selNodes = useMemo(() => new Set(graph && selection.graphId === graph.id ? selection.nodes : []), [graph, selection]);
  const selEdges = useMemo(() => new Set(graph && selection.graphId === graph.id ? selection.edges : []), [graph, selection]);
  const selFrames = useMemo(() => new Set(graph && selection.graphId === graph.id ? selection.frames : []), [graph, selection]);

  const derived = useMemo<AnyNode[]>(() => {
    if (!graph || !project) return [];
    const frames: AnyNode[] = graphFrames(graph).map((f) => ({
      id: FRAME_PREFIX + f.id,
      type: 'frame' as const,
      position: { x: f.x, y: f.y },
      width: f.w,
      height: f.h,
      zIndex: -1,
      dragHandle: '.vn-frame-head',
      selected: selFrames.has(f.id),
      data: { frame: f, graphId: graph.id },
    }));
    const nodes: AnyNode[] = graph.nodes.flatMap((n) => {
      const def = getDef(n.type);
      if (!def) return [];
      return [
        {
          id: n.id,
          type: 'vn' as const,
          position: n.position,
          className: reach && !def.pure && !def.config && !reach.visited.has(refKey({ graphId: graph.id, nodeId: n.id })) ? 'unreached' : '',
          selected: selNodes.has(n.id),
          data: { node: n, def, graphId: graph.id, summary: summarize(project, n), issues: issuesByNode.get(`${graph.id}:${n.id}`) ?? 0 },
        },
      ];
    });
    return [...frames, ...nodes];
  }, [graph, project, selNodes, selFrames, issuesByNode, reach]);

  // nodes locais para arrastar suave; posicao so vai para o projeto no fim do arrasto
  const [nodes, setNodes] = useState<AnyNode[]>(derived);
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  useEffect(() => setNodes((now) => reuse(now, derived, keepMeasure)), [derived]);

  const derivedEdges = useMemo<VNEdgeType[]>(() => {
    if (!graph) return [];
    // caminho tocando: pares consecutivos (fluxo) e nodes visitados (dados que chegam neles)
    const live = livePath ?? [];
    const pairs = new Set<string>();
    live.forEach((r, i) => {
      const prev = live[i - 1];
      if (prev && prev.graphId === graph.id && r.graphId === graph.id) pairs.add(`${prev.nodeId}>${r.nodeId}`);
    });
    const visited = new Set(live.filter((r) => r.graphId === graph.id).map((r) => r.nodeId));
    const animOn = edgeAnim !== 'none' && !reducedMotion;
    const byId = new Map(graph.nodes.map((n) => [n.id, n]));
    const cutSet = new Set(cutIds);
    return graph.edges.map((e) => {
      const src = byId.get(e.source);
      const dst = byId.get(e.target);
      const sock = src ? getDef(src.type)?.outputs(src.data).find((s) => s.id === e.sourceHandle) : undefined;
      const kind = edgeKind(sock, dst);
      const isData = sock?.kind === 'data';
      const onPath = isData ? visited.has(e.target) : pairs.has(`${e.source}>${e.target}`);
      return {
        id: e.id,
        type: 'vn' as const,
        source: e.source,
        sourceHandle: e.sourceHandle,
        target: e.target,
        targetHandle: e.targetHandle,
        className: reach && !isData && !reach.taken.has(exitKey({ graphId: graph.id, nodeId: e.source }, e.sourceHandle)) ? 'unreached' : '',
        selected: selEdges.has(e.id),
        reconnectable: true,
        data: {
          graphId: graph.id,
          kind,
          shape: edgeShape,
          points: edgePoints(e),
          live: animOn && (edgeAnim === 'all' || onPath),
          order: e.order !== undefined && isData ? e.order + 1 : undefined,
          cut: cutSet.has(e.id),
          insert: insertHint?.edgeId === e.id,
        },
      };
    });
  }, [graph, edgeAnim, edgeShape, reducedMotion, livePath, selEdges, cutIds, insertHint, reach]);

  const [edges, setEdges] = useState<VNEdgeType[]>(derivedEdges);
  const edgesRef = useRef(edges);
  edgesRef.current = edges;
  useEffect(() => setEdges((now) => reuse(now, derivedEdges)), [derivedEdges]);

  /** leva a selecao local (cliques do React Flow) para a store */
  const syncSelection = useCallback(
    (ns: AnyNode[], es: VNEdgeType[], clicked?: string) => {
      if (!graph) return;
      const nodeIds = ns.filter((n) => n.selected && !isFrame(n.id)).map((n) => n.id);
      const frames = ns.filter((n) => n.selected && isFrame(n.id)).map((n) => frameId(n.id));
      const edgeIds = es.filter((e) => e.selected).map((e) => e.id);
      const cur = useEditor.getState().selected;
      const primary = clicked && nodeIds.includes(clicked) ? clicked : cur && cur.graphId === graph.id && nodeIds.includes(cur.nodeId) ? cur.nodeId : (nodeIds[0] ?? null);
      useEditor.getState().setSelection({ graphId: graph.id, nodes: nodeIds, edges: edgeIds, frames }, primary);
    },
    [graph],
  );
  const lastClicked = useRef<string | undefined>(undefined);

  const onNodesChange = useCallback(
    (changes: NodeChange<AnyNode>[]) => {
      if (!graph) return;
      // apagar passa pelos comandos (1 passo de desfazer); aqui so movimento, tamanho e selecao
      const next = applyNodeChanges(
        changes.filter((c) => c.type !== 'remove'),
        nodesRef.current,
      );
      nodesRef.current = next;
      setNodes(next);
      if (changes.some((c) => c.type === 'select')) syncSelection(next, edgesRef.current, lastClicked.current);
    },
    [graph, syncSelection],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange<VNEdgeType>[]) => {
      if (!graph) return;
      const next = applyEdgeChanges(
        changes.filter((c) => c.type !== 'remove'),
        edgesRef.current,
      );
      edgesRef.current = next;
      setEdges(next);
      if (changes.some((c) => c.type === 'select')) syncSelection(nodesRef.current, next);
    },
    [graph, syncSelection],
  );

  // ---------------------------------------------------------------- ligar, religar, desligar
  const onConnect = useCallback(
    (c: Connection) => {
      if (!graph || !project || !c.source || !c.target) return;
      const e = { source: c.source, sourceHandle: c.sourceHandle ?? 'out', target: c.target, targetHandle: c.targetHandle ?? 'in' };
      void confirmReplace(project, graph, e).then((ok) => ok && useEditor.getState().connect(graph.id, e));
    },
    [graph, project],
  );

  const isValidConnection = useCallback(
    (c: Connection | Edge) => {
      if (!graph || !project) return false;
      return canConnect(project, graph.id, c.source, c.sourceHandle ?? 'out', c.target, c.targetHandle ?? 'in').ok;
    },
    [graph, project],
  );

  // fio solto no vazio: busca so com nodes que encaixam nessa ponta
  const onConnectEnd = useCallback(
    (ev: MouseEvent | TouchEvent, st: FinalConnectionState) => {
      // religar a ponta de um fio tambem termina aqui: isso e do onReconnectEnd
      if (!graph || reconnecting.current || st.isValid || st.toHandle || !st.fromHandle || !st.fromNode) return;
      if (!onEmpty(ev.target)) return;
      const p = 'changedTouches' in ev ? ev.changedTouches[0]! : ev;
      useUi.getState().openQuickAdd({
        x: p.clientX,
        y: p.clientY,
        place: { x: p.clientX, y: p.clientY },
        wire: { nodeId: st.fromNode.id, handleId: st.fromHandle.id ?? (st.fromHandle.type === 'source' ? 'out' : 'in'), side: st.fromHandle.type },
      });
    },
    [graph],
  );

  const reconnected = useRef(false);
  const reconnecting = useRef(false);
  const onReconnect = useCallback(
    (old: VNEdgeType, c: Connection) => {
      reconnected.current = true;
      if (!graph || !project || !c.source || !c.target) return;
      const e = { source: c.source, sourceHandle: c.sourceHandle ?? 'out', target: c.target, targetHandle: c.targetHandle ?? 'in' };
      if (e.source === old.source && e.target === old.target && e.sourceHandle === old.sourceHandle && e.targetHandle === old.targetHandle) return;
      void confirmReplace(project, graph, e, old.id).then((ok) => ok && useEditor.getState().reconnect(graph.id, old.id, e));
    },
    [graph, project],
  );
  // ponta ja ligada arrastada e solta no vazio = desligar
  const onReconnectEnd = useCallback(
    (ev: MouseEvent | TouchEvent, edge: VNEdgeType, __: unknown, st: FinalConnectionState) => {
      const ok = reconnected.current;
      reconnected.current = false;
      // o onConnectEnd do mesmo gesto pode vir depois: so libera no proximo tique
      window.setTimeout(() => (reconnecting.current = false));
      // so desliga se soltou no vazio de verdade (em cima de um node, nao faz nada)
      if (!graph || ok || st.isValid || st.toHandle || !onEmpty(ev.target)) return;
      useEditor.getState().deleteEdges(graph.id, [edge.id]);
    },
    [graph],
  );

  // ---------------------------------------------------------------- arrastar nodes e molduras
  const drag = useRef<{ start: Map<string, XY>; carry: Map<string, string[]>; frameStart: Map<string, XY> } | null>(null);

  const onNodeDragStart = useCallback(
    (_: MouseEvent | TouchEvent, __: AnyNode, dragged: AnyNode[]) => {
      if (!graph) return;
      const all = nodesRef.current;
      const moving = new Set(dragged.map((n) => n.id));
      const carry = new Map<string, string[]>();
      const frameStart = new Map<string, XY>();
      const taken = new Set<string>();
      for (const f of dragged.filter((n) => isFrame(n.id))) {
        const w = f.width ?? f.measured?.width ?? 0;
        const h = f.height ?? f.measured?.height ?? 0;
        // leva junto os nodes inteiros dentro (os ja selecionados o React Flow ja move)
        const inside = all.filter((n) => {
          if (isFrame(n.id) || moving.has(n.id) || taken.has(n.id)) return false;
          const nw = n.measured?.width ?? 200;
          const nh = n.measured?.height ?? 120;
          return n.position.x >= f.position.x && n.position.y >= f.position.y && n.position.x + nw <= f.position.x + w && n.position.y + nh <= f.position.y + h;
        });
        inside.forEach((n) => taken.add(n.id));
        carry.set(f.id, inside.map((n) => n.id));
        frameStart.set(f.id, { ...f.position });
      }
      drag.current = { start: new Map(all.filter((n) => taken.has(n.id)).map((n) => [n.id, { ...n.position }])), carry, frameStart };
    },
    [graph],
  );

  const onNodeDrag = useCallback(
    (ev: MouseEvent | TouchEvent, _: AnyNode, dragged: AnyNode[]) => {
      if (!graph || !project) return;
      const d = drag.current;
      if (d && d.carry.size) {
        const offs = new Map<string, XY>();
        for (const f of dragged) {
          const s0 = d.frameStart.get(f.id);
          if (!s0) continue;
          const dx = f.position.x - s0.x;
          const dy = f.position.y - s0.y;
          for (const id of d.carry.get(f.id) ?? []) offs.set(id, { x: dx, y: dy });
        }
        setNodes((ns) => ns.map((n) => (offs.has(n.id) ? { ...n, position: { x: d.start.get(n.id)!.x + offs.get(n.id)!.x, y: d.start.get(n.id)!.y + offs.get(n.id)!.y } } : n)));
      }
      // um node solto (sem fios) sobre um fio que aceita ele: acende o fio e as portas
      const ui = useUi.getState();
      const only = dragged.length === 1 && !isFrame(dragged[0]!.id) ? dragged[0]! : null;
      let hint: typeof ui.insertHint = null;
      if (only) {
        const pt = 'touches' in ev ? ev.touches[0] : ev;
        const under = !pt ? undefined : document.elementsFromPoint(pt.clientX, pt.clientY).map((el) => el.closest<SVGGElement>('.react-flow__edge')).find((el) => !!el);
        const edgeId = under?.dataset.id;
        const fit = edgeId ? canInsert(project, graph.id, only.id, edgeId) : null;
        if (edgeId && fit) hint = { nodeId: only.id, edgeId, ...fit };
      }
      if (hint?.edgeId !== ui.insertHint?.edgeId || hint?.nodeId !== ui.insertHint?.nodeId) ui.setInsertHint(hint);
    },
    [graph, project],
  );

  const onNodeDragStop = useCallback(
    (_: MouseEvent | TouchEvent, __: AnyNode, dragged: AnyNode[]) => {
      if (!graph) return;
      const d = drag.current;
      drag.current = null;
      const hint = useUi.getState().insertHint;
      useUi.getState().setInsertHint(null);
      const ed = useEditor.getState();
      const moves = dragged.filter((n) => !isFrame(n.id)).map((n) => ({ id: n.id, position: { x: Math.round(n.position.x), y: Math.round(n.position.y) } }));
      const frames = dragged.filter((n) => isFrame(n.id));
      const count = moves.length + [...(d?.carry.values() ?? [])].reduce((m, l) => m + l.length, 0);
      const label = hint ? 'Inserir node no fio' : frames.length ? 'Mover moldura' : count === 1 ? 'Mover node' : `Mover ${count} nodes`;
      ed.transaction(label, () => {
        if (moves.length) ed.moveNodes(graph.id, moves);
        for (const f of frames) ed.moveFrame(graph.id, frameId(f.id), { x: Math.round(f.position.x), y: Math.round(f.position.y) }, d?.carry.get(f.id) ?? []);
        if (hint) ed.insertOnEdge(graph.id, hint.nodeId, hint.edgeId);
      });
    },
    [graph],
  );

  // ---------------------------------------------------------------- menus de contexto
  // botao direito tambem move a vista: so abre menu se o mouse nao andou
  const rdown = useRef<XY | null>(null);
  const stillClick = (e: RMouseEvent | MouseEvent) => {
    const a = rdown.current;
    return !a || Math.hypot(e.clientX - a.x, e.clientY - a.y) < 5;
  };
  const menu = (e: RMouseEvent | MouseEvent, items: (CtxMenuItem | 'sep')[]) => {
    e.preventDefault();
    if (!stillClick(e)) return;
    useUi.getState().openCtxMenu({ x: e.clientX, y: e.clientY, items });
  };
  const flowAt = (e: { clientX: number; clientY: number }) => rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });

  const paneMenu = (e: RMouseEvent | MouseEvent) => {
    const at = flowAt(e);
    const sel = useEditor.getState().selection;
    const hasNodes = sel.nodes.length > 0;
    menu(e, [
      { label: 'Adicionar node aqui…', kbd: 'Espaço', onClick: () => useUi.getState().openQuickAdd({ x: e.clientX, y: e.clientY }) },
      { label: 'Colar', kbd: 'Ctrl+V', onClick: () => void paste(at) },
      'sep',
      { label: 'Emoldurar seleção', kbd: 'Ctrl+G', disabled: !hasNodes, onClick: frameSelection },
      { label: 'Selecionar tudo', kbd: 'Ctrl+A', onClick: selectAll },
    ]);
  };

  const ensureSelected = (kind: 'node' | 'frame' | 'edge', id: string) => {
    if (!graph) return;
    const sel = useEditor.getState().selection;
    const list = kind === 'node' ? sel.nodes : kind === 'frame' ? sel.frames : sel.edges;
    if (sel.graphId === graph.id && list.includes(id)) return;
    useEditor
      .getState()
      .setSelection({ graphId: graph.id, nodes: kind === 'node' ? [id] : [], edges: kind === 'edge' ? [id] : [], frames: kind === 'frame' ? [id] : [] }, kind === 'node' ? id : null);
  };

  const nodeMenu = (e: RMouseEvent, n: AnyNode) => {
    if (!graph) return;
    e.preventDefault();
    if (!stillClick(e)) return;
    const ed = useEditor.getState();
    if (isFrame(n.id)) {
      const fid = frameId(n.id);
      ensureSelected('frame', fid);
      return menu(e, [
        { label: 'Renomear moldura', onClick: () => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(n.id)}"] .vn-frame-head`)?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) },
        {
          label: 'Apagar moldura (mantém os nodes)',
          danger: true,
          onClick: () => {
            ed.setSelection({ graphId: graph.id, frames: [fid] }, null);
            ed.deleteSelection();
          },
        },
      ]);
    }
    ensureSelected('node', n.id);
    const gn = graph.nodes.find((x) => x.id === n.id);
    menu(e, [
      { label: 'Copiar', kbd: 'Ctrl+C', onClick: () => void copy() },
      { label: 'Recortar', kbd: 'Ctrl+X', onClick: cut },
      { label: 'Duplicar', kbd: 'Ctrl+D', onClick: duplicate },
      'sep',
      { label: gn?.collapsed ? 'Expandir' : 'Recolher', onClick: () => ed.setNodeCollapsed({ graphId: graph.id, nodeId: n.id }, !gn?.collapsed) },
      { label: 'Emoldurar seleção', kbd: 'Ctrl+G', onClick: frameSelection },
      'sep',
      { label: 'Apagar', kbd: 'Delete', danger: true, onClick: removeSelection },
    ]);
  };

  const edgeMenu = (e: RMouseEvent, edge: VNEdgeType) => {
    if (!graph) return;
    const ed = useEditor.getState();
    const has = (edge.data?.points.length ?? 0) > 0;
    menu(e, [
      { label: 'Desligar', kbd: 'Alt+clique', danger: true, onClick: () => ed.deleteEdges(graph.id, [edge.id]) },
      { label: 'Inserir node aqui…', onClick: () => useUi.getState().openQuickAdd({ x: e.clientX, y: e.clientY, onEdge: edge.id }) },
      { label: 'Limpar pontos de dobra', disabled: !has, onClick: () => ed.setEdgePoints(graph.id, edge.id, []) },
    ]);
  };

  // ---------------------------------------------------------------- api para comandos (mouse, centro, enquadrar)
  useEffect(() => {
    if (!paneVisible) return;
    canvasApi.mouseFlow = () => {
      const { x, y } = lastMouse;
      if (x === null || y === null) return null;
      const el = document.elementFromPoint(x, y);
      return el && host.current?.contains(el) ? rf.screenToFlowPosition({ x, y }) : null;
    };
    canvasApi.centerFlow = () => {
      const c = centerWant(rf);
      return { x: c.x + 100, y: c.y + 60 };
    };
    canvasApi.fitView = () => void rf.fitView({ duration: 300 });
    // pela medida do React Flow: em capitulo grande, node fora da vista nao esta na pagina
    canvasApi.sizeOf = (id) => {
      const m = rf.getInternalNode(id)?.measured;
      return m?.width && m.height ? { w: m.width, h: m.height } : null;
    };
    return () => {
      canvasApi.mouseFlow = () => null;
      canvasApi.centerFlow = () => null;
      canvasApi.fitView = () => {};
      canvasApi.sizeOf = () => null;
    };
  }, [rf, paneVisible]);

  // enquadrar o capitulo na primeira vez: o fitView do React Flow podia rodar com so o primeiro node medido
  // e abria em zoom maximo sobre ele. Aqui espera todos os nodes terem tamanho e nao passa de 100%.
  const measured = useNodesInitialized();
  const fitted = useRef<string | null>(null);
  useEffect(() => {
    if (!graph || !measured || viewports.has(graph.id) || fitted.current === graph.id) return;
    // logo depois de trocar de capitulo o React Flow ainda pode ter os nodes do anterior
    const have = new Map(rf.getNodes().map((n) => [n.id, n]));
    if (!graph.nodes.every((n) => have.get(n.id)?.measured?.width)) return;
    fitted.current = graph.id;
    void rf.fitView({ padding: 0.12, maxZoom: 1 }).then(() => viewports.set(graph.id, rf.getViewport()));
  }, [graph, measured, rf]);

  // pedido de foco (clique no personagem do preview, aba Problemas, Ctrl+K > Ir para)
  useEffect(() => {
    if (!focusRequest || !graph || focusRequest.ref.graphId !== graph.id) return;
    const n = graph.nodes.find((x) => x.id === focusRequest.ref.nodeId);
    if (n) rf.setCenter(n.position.x + 100, n.position.y + 60, { zoom: 1.1, duration: 400 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest?.n]);

  if (!graph) return <div className="canvas-empty">Nenhum grafo.</div>;

  const pan = dragMode === 'pan';
  return (
    <div
      ref={host}
      className={`canvas tool-${selectTool} drag-${dragMode}`}
      onPointerDownCapture={(e) => {
        if (e.button === 2) rdown.current = { x: e.clientX, y: e.clientY };
      }}
      // o React Flow engole o menu do vazio quando o botao direito tambem move a vista: abrimos aqui
      onContextMenu={(e) => {
        if (onEmpty(e.target)) paneMenu(e);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={(e) => {
        const at = flowAt(e);
        // arquivos do computador: imagem vira Fundo, som vira Tocar audio
        if (e.dataTransfer.files.length) {
          e.preventDefault();
          void useEditor.getState().importFilesAsNodes([...e.dataTransfer.files], at);
          return;
        }
        const type = e.dataTransfer.getData('application/vn-node');
        if (!type) return;
        e.preventDefault();
        useEditor.getState().addNode(type, at);
      }}
    >
      <ReactFlow<AnyNode, VNEdgeType>
        key={graph.id}
        ariaLabelConfig={FLOW_LABELS}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onConnectEnd={onConnectEnd}
        isValidConnection={isValidConnection}
        edgesReconnectable
        onReconnect={onReconnect}
        onReconnectStart={() => {
          reconnected.current = false;
          reconnecting.current = true;
        }}
        onReconnectEnd={onReconnectEnd}
        onNodeClick={(e, n) => {
          lastClicked.current = n.id;
          if (!isFrame(n.id) && !e.shiftKey && !e.ctrlKey && !e.metaKey) useEditor.getState().select({ graphId: graph.id, nodeId: n.id });
        }}
        onNodeDragStart={onNodeDragStart}
        onNodeDrag={onNodeDrag}
        onNodeDragStop={onNodeDragStop}
        onEdgeClick={(e, edge) => {
          if (!e.altKey) return;
          e.preventDefault();
          useEditor.getState().deleteEdges(graph.id, [edge.id]);
        }}
        onNodeContextMenu={nodeMenu}
        onEdgeContextMenu={edgeMenu}
        // capitulo enorme: so desenha o que esta na vista (senao cada letra digitada passa por todos os nodes)
        onlyRenderVisibleElements={graph.nodes.length > MANY}
        deleteKeyCode={null}
        selectionKeyCode={null}
        selectionOnDrag={false}
        multiSelectionKeyCode={keysOn ? ['Shift', 'Control', 'Meta'] : null}
        panOnDrag={pan ? true : [1, 2]}
        panActivationKeyCode={null}
        elevateNodesOnSelect={false}
        zoomOnDoubleClick={false}
        connectionLineType={EDGE_TYPE[edgeShape] as ConnectionLineType}
        defaultViewport={viewports.get(graph.id)}
        onMoveEnd={(_, vp) => viewports.set(graph.id, vp)}
        minZoom={0.15}
        maxZoom={2}
        proOptions={{ hideAttribution: true }}
      >
        {grid === 'lines' && <Background id="minor" variant={BackgroundVariant.Lines} gap={20} patternClassName="grid-minor" />}
        {grid === 'lines' && <Background id="major" variant={BackgroundVariant.Lines} gap={100} patternClassName="grid-major" />}
        {grid === 'dots' && <Background variant={BackgroundVariant.Dots} gap={20} size={1.4} patternClassName="grid-dots" />}
        <Controls />
        <MiniMap pannable zoomable style={{ width: 168, height: 112 }} nodeClassName={(n) => (n.type === 'frame' ? 'mm-frame' : '')} />
        <Panel position="top-left" className="canvas-tools" aria-label="Ferramentas do grafo">
          <button
            className={`icon ${selectTool === 'rect' && !pan ? 'on' : ''}`}
            title="Selecionar por retângulo (arrastar no vazio)"
            aria-pressed={selectTool === 'rect' && !pan}
            onClick={() => usePrefs.getState().set({ selectTool: 'rect', dragMode: 'select' })}
          >
            <SelectionIcon size={16} />
          </button>
          <button
            className={`icon ${selectTool === 'lasso' && !pan ? 'on' : ''}`}
            title="Selecionar por laço (L)"
            aria-pressed={selectTool === 'lasso' && !pan}
            onClick={() => usePrefs.getState().set({ selectTool: 'lasso', dragMode: 'select' })}
          >
            <LassoIcon size={16} />
          </button>
          <button
            className={`icon ${pan ? 'on' : ''}`}
            title="Arrastar no vazio move a vista (Shift+arrastar seleciona)"
            aria-pressed={pan}
            onClick={() => usePrefs.getState().set({ dragMode: pan ? 'select' : 'pan' })}
          >
            <HandIcon size={16} />
          </button>
        </Panel>
      </ReactFlow>
      <GestureLayer
        host={host}
        enabled={keysOn}
        h={{
          onSelect: (ns, fs, additive) => {
            const ed = useEditor.getState();
            const cur = ed.selection.graphId === graph.id ? ed.selection : { nodes: [], edges: [], frames: [] };
            const nodes = additive ? [...new Set([...cur.nodes, ...ns])] : ns;
            const frames = additive ? [...new Set([...cur.frames, ...fs])] : fs;
            ed.setSelection({ graphId: graph.id, nodes, edges: additive ? cur.edges : [], frames }, nodes.length === 1 ? nodes[0]! : null);
          },
          onCutPreview: (ids) => setCutIds((c) => (c.length === ids.length && c.every((x, i) => x === ids[i]) ? c : ids)),
          onCut: (ids) => {
            if (!ids.length) return;
            const ed = useEditor.getState();
            ed.transaction(ids.length === 1 ? 'Cortar fio' : `Cortar ${ids.length} fios`, () => ed.deleteEdges(graph.id, ids));
          },
        }}
      />
    </div>
  );
}
