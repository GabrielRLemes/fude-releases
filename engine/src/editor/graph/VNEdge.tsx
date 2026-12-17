// Fio do grafo: forma escolhida nas preferencias, pontos de dobra arrastaveis (persistidos no projeto),
// estilo por tipo (fluxo, efeito, estilo de texto, transicao, audio) e animacao so quando "tocando".
//
// Pontos de dobra ("como fio de eletricidade"): puxar o fio cria um ponto ali e ja arrasta; as bolinhas "+"
// no meio de cada trecho (aparecem ao passar o mouse) fazem o mesmo; duplo-clique no fio tambem cria.
// Arrastar a bolinha move; duplo-clique ou botao direito nela remove.

import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  getSmoothStepPath,
  getStraightPath,
  Position,
  useReactFlow,
  type Edge,
  type EdgeProps,
} from '@xyflow/react';
import { memo, useState, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from 'react';
import { useEditor } from '../store';
import { insertIndex, routedPath, type EdgeShapeName, type Pt } from './edgePath';

export type EdgeKind = 'flow' | 'effect' | 'style' | 'transition' | 'audio' | 'data';

export type VNEdgeData = {
  graphId: string;
  kind: EdgeKind;
  shape: EdgeShapeName;
  points: Pt[];
  /** fio no caminho que a previa acabou de tocar (ou "animar todos") */
  live: boolean;
  /** ordem nas saídas de fluxo ou em entradas múltiplas de dados (1, 2, ...) */
  order?: number;
  /** a faca esta passando por cima (sera cortado ao soltar) */
  cut?: boolean;
  /** um node solto aqui sera inserido neste fio */
  insert?: boolean;
};

export type VNEdgeType = Edge<VNEdgeData, 'vn'>;

/** limite do projeto (core/graph.ts edgePoints) */
const MAX_POINTS = 64;

function directPath(shape: EdgeShapeName, p: EdgeProps<VNEdgeType>): [string, number, number] {
  const base = {
    sourceX: p.sourceX,
    sourceY: p.sourceY,
    targetX: p.targetX,
    targetY: p.targetY,
    sourcePosition: p.sourcePosition ?? Position.Right,
    targetPosition: p.targetPosition ?? Position.Left,
  };
  if (shape === 'bezier') {
    const [d, x, y] = getBezierPath(base);
    return [d, x, y];
  }
  if (shape === 'straight') {
    const [d, x, y] = getStraightPath(base);
    return [d, x, y];
  }
  const [d, x, y] = getSmoothStepPath({ ...base, borderRadius: shape === 'step' ? 0 : 8 });
  return [d, x, y];
}

export const VNEdge = memo(function VNEdge(props: EdgeProps<VNEdgeType>) {
  const { id, data, selected, markerEnd, interactionWidth } = props;
  const rf = useReactFlow();
  const [drag, setDrag] = useState<Pt[] | null>(null);
  if (!data) return null;
  const shape = data.shape;
  const points = drag ?? data.points;
  const src = { x: props.sourceX, y: props.sourceY };
  const dst = { x: props.targetX, y: props.targetY };

  let d: string;
  let mid: Pt;
  if (points.length === 0) {
    const [pd, x, y] = directPath(shape, props);
    d = pd;
    mid = { x, y };
  } else {
    ({ d, mid } = routedPath(shape, src, dst, points));
  }

  const save = (pts: Pt[]) => useEditor.getState().setEdgePoints(data.graphId, id, pts);
  const toFlow = (e: { clientX: number; clientY: number }) => {
    const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    return { x: Math.round(p.x), y: Math.round(p.y) };
  };

  const addPoint = (e: RMouseEvent) => {
    e.stopPropagation();
    if (data.points.length >= MAX_POINTS) return;
    const p = toFlow(e);
    const i = insertIndex(shape, src, dst, data.points, p);
    save([...data.points.slice(0, i), p, ...data.points.slice(i)]);
  };

  const removePoint = (i: number) => save(data.points.filter((_, k) => k !== i));

  /**
   * Cria um ponto em `index` e arrasta. Com `at` (bolinha "+") cria na hora; sem `at` (puxar o fio) so cria
   * depois de 4 px de movimento, para um clique simples continuar selecionando o fio.
   */
  const pull = (e: RPointerEvent<SVGElement>, index: number | null, at?: Pt) => {
    if (e.button !== 0 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (data.points.length >= MAX_POINTS) return;
    // preventDefault no pointerdown impede o mousedown: o React Flow nao move a vista; o clique continua
    e.preventDefault();
    e.stopPropagation();
    // A bolinha sai do DOM durante o arrasto. O grupo permanece até o pointerup.
    const el = e.currentTarget.closest<SVGGElement>('.vn-edge') ?? e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const sx = e.clientX;
    const sy = e.clientY;
    const start = at ?? toFlow(e);
    let cur: Pt[] | null = null;
    let idx = -1;
    const begin = () => {
      idx = index ?? insertIndex(shape, src, dst, data.points, start);
      cur = [...data.points.slice(0, idx), start, ...data.points.slice(idx)];
    };
    if (at) begin();
    const move = (ev: PointerEvent) => {
      if (!cur) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
        begin();
      }
      cur = cur!.map((p, k) => (k === idx ? toFlow(ev) : p));
      setDrag(cur);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      if (cur) save(cur);
      setDrag(null);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  // meio de cada trecho (entre saida, pontos e entrada): onde aparecem as bolinhas "+"
  const anchors = [src, ...points, dst];
  const legMids = drag ? [] : anchors.slice(1).map((b, k) => routedPath(shape, anchors[k]!, b, []).mid);

  const startDrag = (i: number) => (e: RPointerEvent<SVGCircleElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    let cur = data.points.slice();
    let moved = false;
    const move = (ev: PointerEvent) => {
      moved = true;
      cur = cur.map((p, k) => (k === i ? toFlow(ev) : p));
      setDrag(cur);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      if (moved) save(cur);
      setDrag(null);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const cls = `vn-edge k-${data.kind}${data.live ? ' is-live' : ''}${selected ? ' is-selected' : ''}${data.cut ? ' is-cut' : ''}${data.insert ? ' is-insert' : ''}`;
  return (
    <g className={cls} onDoubleClick={addPoint}>
      <g
        className="vn-edge-pull"
        onPointerDown={(e) => {
          // so o fio em si (nao as bolinhas nem as pontas de religar)
          if ((e.target as Element).closest('.vn-bend, .vn-bend-add, .react-flow__edgeupdater')) return;
          pull(e, null);
        }}
      >
        <BaseEdge id={id} path={d} markerEnd={markerEnd} interactionWidth={interactionWidth ?? 18} className="vn-edge-base" />
      </g>
      {/* camada do tipo (padrao estatico + animacao quando tocando); so visual, nao recebe clique */}
      <path d={d} className="vn-edge-fx" fill="none" pointerEvents="none" />
      {points.map((p, i) => (
        <circle
          key={i}
          className={`vn-bend nodrag nopan${selected ? ' on' : ''}`}
          cx={p.x}
          cy={p.y}
          r={5}
          onPointerDown={startDrag(i)}
          onDoubleClick={(e) => {
            e.stopPropagation();
            removePoint(i);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            removePoint(i);
          }}
        >
          <title>Ponto de dobra: arraste para mover; duplo-clique ou botão direito remove</title>
        </circle>
      ))}
      {legMids.map((m, k) => (
        <circle key={`add${k}`} className={`vn-bend-add nodrag nopan${selected ? ' on' : ''}`} cx={m.x} cy={m.y} r={4} onPointerDown={(e) => pull(e, k, { x: Math.round(m.x), y: Math.round(m.y) })}>
          <title>Puxe para dobrar o fio aqui</title>
        </circle>
      ))}
      {data.order !== undefined && (
        <EdgeLabelRenderer>
          <div className="vn-edge-label nodrag nopan" style={{ transform: `translate(-50%, -50%) translate(${mid.x}px, ${mid.y}px)` }}>
            {data.order}
          </div>
        </EdgeLabelRenderer>
      )}
    </g>
  );
});
