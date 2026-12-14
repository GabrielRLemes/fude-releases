import { beforeEach, expect, it, vi } from 'vitest';
import { createEmptyProject } from '../core/demo';
import { activeGraph, useEditor } from './store';

const state = useEditor.getState;
const graph = () => activeGraph(state())!;
const at = { x: 300, y: 0 };
const add = (type: string) => state().addNode(type, at)!;
const flow = (source: string, target: string) => ({ source, target, sourceHandle: 'out', targetHandle: 'in' });
beforeEach(() => {
  useEditor.setState({ store: useEditor.getInitialState().store });
  state().openProject('teste', createEmptyProject());
});

it('apagar e desfazer restaura a ordem das entradas multi, fios incidentes e explícitos', () => {
  const graphId = graph().id;
  const target = add('showCharacter');
  const sources = ['fxShake', 'fxPulse', 'fxGlow'].map(add);
  const edges = sources.map(source => state().connect(graphId, { source, target, sourceHandle: 'value', targetHandle: 'effects' })!);
  state().setEdgeOrder(graphId, [...edges].reverse());
  const before = graph();
  expect(before.edges.map(e => e.order)).toEqual([2, 1, 0]);
  state().setSelection({ graphId, nodes: [sources[1]!], edges: [edges[2]!] });
  state().deleteSelection();
  expect(graph().edges.map(e => e.order)).toEqual([2]);
  expect(state().selected).toBeNull();
  state().undo();
  expect(graph()).toEqual(before);
  state().redo();
  expect(graph().edges.map(e => e.order)).toEqual([2]);
});

it('transações aninhadas revertem seleção, projeto e contadores em caso de erro', () => {
  const before = state();
  expect(() => state().transaction('Lote', () => {
    add('scene');
    state().transaction('Dentro', () => add('dialogue'));
    throw new Error('cancelar');
  })).toThrow('cancelar');
  expect(state()).toEqual(before);
  const id = state().transaction('Lote', () => {
    add('scene');
    return state().transaction('Dentro', () => add('dialogue'));
  });
  expect(state().selected?.nodeId).toBe(id);
  expect(state().undoLabel).toBe('Lote');
  expect(state().changes).toBe(before.changes + 1);
  state().undo();
  expect(state().project).toEqual(before.project);
  expect(state().canUndo).toBe(false);
  state().openProject('outro', createEmptyProject());
  expect(state().canRedo).toBe(false);
});

it('moldura leva só os nodes indicados e não invalida a prévia', () => {
  const { id: graphId, nodes } = graph();
  expect(graph()).not.toHaveProperty('frames');
  const id = state().addFrame(graphId, { x: 0, y: 0, w: 300, h: 300 });
  state().moveFrame(graphId, id, at, [nodes[0]!.id]);
  expect(graph().nodes[0]!.position).toEqual(at);
  state().undo();
  expect(graph().nodes).toEqual(nodes);
  state().setSelection({ graphId, frames: [id] });
  state().deleteSelection();
  expect(graph().nodes).toEqual(nodes);
  expect(graph().frames).toEqual([]);
  state().undo();
  expect(graph().frames?.[0]?.title).toBe('Grupo');
  expect(state().editVersion).toBe(0);
});

it('cria, troca, religa e insere no fio sem deixar passos intermediários', () => {
  const graphId = graph().id;
  const start = graph().nodes[0]!.id;
  const end = { nodeId: start, handleId: 'out', side: 'source' } as const;
  const a = state().connectNew('dialogue', at, end)!;
  expect(graph().edges[0]).toMatchObject(flow(start, a));
  state().undo();
  expect(graph().nodes).toHaveLength(1);
  state().redo();
  const b = add('scene');
  expect(state().replacedBy(graphId, flow(start, b))).toEqual(graph().edges[0]);
  const edge = state().connect(graphId, flow(start, b))!;
  expect(graph().edges).toHaveLength(1);
  expect(state().reconnect(graphId, edge, flow(start, a))).toBe(edge);
  state().setEdgePoints(graphId, edge, [at]);
  const before = graph();
  expect(state().insertOnEdge(graphId, b, edge)).toBe(true);
  expect(graph().edges).toEqual(expect.arrayContaining([expect.objectContaining(flow(start, b)), expect.objectContaining(flow(b, a))]));
  expect(graph().edges.every(e => !e.points)).toBe(true);
  state().undo();
  expect(graph()).toEqual(before);
});

it('cola em outro capítulo e desfaz após salvar sem voltar a revisão', async () => {
  const nodeId = add('scene');
  const ref = { graphId: graph().id, nodeId };
  const before = graph();
  state().updateNodeData(ref, { name: 'a' });
  state().updateNodeData(ref, { name: 'ab' });
  state().undo();
  expect(graph()).toEqual(before);
  const fragment = state().copySelection()!;
  state().addGraph('story', 'Outro');
  const id = graph().id;
  state().pasteFragment(fragment);
  expect(graph().nodes).toHaveLength(2);
  useEditor.setState({ store: { ...state().store, save: vi.fn(async () => {}) } });
  await state().saveNow();
  state().setActiveGraph(ref.graphId);
  state().undo();
  expect(graph().id).toBe(id);
  expect(graph().nodes).toHaveLength(1);
  expect(state().project!.meta.revision).toBe(2);
});

it('importa imagem, áudio e vídeo juntos e desfaz em um passo', async () => {
  useEditor.setState({ store: { ...state().store, uploadAsset: async (_, f) =>
    ({ file: f.name, kind: f.name as 'image' | 'audio' | 'video' }) } });
  await state().importFilesAsNodes(['image', 'audio', 'video'].map(name => ({ name } as File)), at);
  expect(state().project!.assets).toHaveLength(3);
  expect(graph().nodes.map(n => n.type)).toEqual(['start', 'background', 'playAudio']);
  expect(graph().nodes[1]!.data.assetId).toBe(state().project!.assets[0]!.id);
  expect(graph().nodes[2]!.position).not.toEqual(at);
  expect(state().status).toContain('video');
  state().undo();
  expect(graph().nodes).toHaveLength(1);
  expect(state().project!.assets).toHaveLength(0);
});
