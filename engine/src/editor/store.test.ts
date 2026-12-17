import { beforeEach, expect, it, vi } from 'vitest';
import { createEmptyProject } from '../core/demo';
import { bareProject } from './edit/testProject';
import { activeGraph, useEditor } from './store';

const state = useEditor.getState;
const graph = () => activeGraph(state())!;
const at = { x: 300, y: 0 };
const add = (type: string) => state().addNode(type, at)!;
const flow = (source: string, target: string) => ({ source, target, sourceHandle: 'out', targetHandle: 'in' });
beforeEach(() => {
  useEditor.setState({ store: useEditor.getInitialState().store });
  state().openProject('teste', bareProject());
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

it('cria ramos, religa e insere só no fio indicado sem mudar a ordem', () => {
  const graphId = graph().id;
  const start = graph().nodes[0]!.id;
  const end = { nodeId: start, handleId: 'out', side: 'source' } as const;
  const a = state().connectNew('dialogue', at, end)!;
  expect(graph().edges[0]).toMatchObject(flow(start, a));
  state().undo();
  expect(graph().nodes).toHaveLength(1);
  state().redo();
  const edge = graph().edges[0]!.id;
  const b = state().connectNew('scene', at, end)!;
  expect(state().replacedBy(graphId, flow(start, b))).toBeNull();
  const same = state();
  state().connect(graphId, flow(start, b));
  state().reconnect(graphId, edge, flow(start, b));
  expect(state()).toBe(same);
  const c = add('dialogue');
  expect(state().reconnect(graphId, edge, flow(start, c))).toBe(edge);
  expect(graph().edges).toMatchObject([flow(start, c), flow(start, b)]);
  state().setEdgePoints(graphId, edge, [at]);
  const before = graph();
  expect(state().insertOnEdge(graphId, a, edge)).toBe(true);
  expect(graph().edges).toMatchObject([flow(start, a), flow(start, b), flow(a, c)]);
  expect(graph().edges.every(e => !e.points)).toBe(true);
  state().undo();
  expect(graph()).toEqual(before);
});

it('a entrada de estilo continua substituindo um único fio', () => {
  const graphId = graph().id;
  const target = add('dialogue');
  const style = (source: string) => ({ source, target, sourceHandle: 'value', targetHandle: 'style' });
  const edge = state().connect(graphId, style(add('textStyle')));
  const second = style(add('textStyle'));
  expect(state().replacedBy(graphId, second)?.id).toBe(edge);
  state().connect(graphId, second);
  expect(graph().edges).toMatchObject([second]);
});

it('apagar corta os fios, sem religar os vizinhos', () => {
  const { id, nodes } = graph();
  const start = nodes[0]!.id;
  const a = add('scene'), b = add('dialogue');
  state().connect(id, flow(start, a));
  state().connect(id, flow(a, b));
  state().deleteNodes(id, [a]);
  expect(graph().edges).toEqual([]);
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
    ({ file: f.name, kind: f.name.split('.')[0] as 'image' | 'audio' | 'video' }) } });
  await state().importFilesAsNodes([new File(['GIF89a'], 'image.gif'), new File(['x'], 'audio.mp3'), new File(['0000ftypmp42'], 'video.mp4')], at);
  expect(state().project!.assets).toHaveLength(3);
  expect(graph().nodes.map(n => n.type)).toEqual(['start', 'background', 'playAudio']);
  expect(graph().nodes[1]!.data.assetId).toBe(state().project!.assets[0]!.id);
  expect(graph().nodes[2]!.position).not.toEqual(at);
  expect(state().status).toContain('video');
  state().undo();
  expect(graph().nodes).toHaveLength(1);
  expect(state().project!.assets).toHaveLength(0);
});
