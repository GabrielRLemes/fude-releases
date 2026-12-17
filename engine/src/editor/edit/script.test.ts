import { beforeEach, expect, it } from 'vitest';
import { bareProject } from './testProject';
import { nextOf } from '../../core/graph';
import { textUnits } from '../../core/script';
import { activeGraph, useEditor } from '../store';

const ed = useEditor.getState;
const graph = () => activeGraph(ed())!;
const ref = (nodeId: string) => ({ graphId: graph().id, nodeId });
const start = () => ref(graph().nodes[0]!.id);
const add = (type: string) => ed().addNode(type, { x: 248, y: 0 })!;
const line = { speakerId: null, text: '[b]ab[/b]' };
const char = { id: 'bia', name: 'Bia', color: '#ffffff', expressions: [], defaultExpressionId: null };
const connect = (source: string, target: string, sourceHandle = 'out') =>
  ed().connect(graph().id, { source, target, sourceHandle, targetHandle: 'in' })!;

beforeEach(() => ed().openProject('teste', bareProject()));

it('colar e dividir levam todos os fios para o fim, apagar devolve os destinos em ordem', () => {
  const root = start().nodeId;
  const targets = [add('dialogue'), add('wait'), add('end')];
  const after = (id: string) => graph().edges.filter(e => e.source === id).map(e => e.target);
  for (const target of targets) connect(root, target);
  const [a, b] = ed().insertLines(start(), 'out', [line, line]);
  expect(after(root)).toEqual([a!.nodeId]);
  expect(after(a!.nodeId)).toEqual([b!.nodeId]);
  expect(after(b!.nodeId)).toEqual(targets);
  const c = ed().splitDialogue(b!, 4)!;
  expect(after(c.nodeId)).toEqual(targets);
  expect(after(b!.nodeId)).toEqual([c.nodeId]);
  ed().removeLine(c);
  expect(after(b!.nodeId)).toEqual(targets);
  ed().removeLine(b!);
  ed().removeLine(a!);
  expect(after(root)).toEqual(targets);
});

it.each(['choice', 'condition'])('insere antes de %s, mantém dobras e desfaz a divisão inteira', type => {
  const end = add(type);
  const edge = connect(start().nodeId, end);
  const points = [{ x: 80, y: 20 }];
  ed().setEdgePoints(graph().id, edge, points);
  const a = ed().insertLines(start(), 'out', [{ ...line, speakerId: char.id }], [char])[0]!;
  expect(graph().edges.find(e => e.id === edge)).toMatchObject({ points, target: a.nodeId });
  expect(graph().edges.find(e => e.source === a.nodeId)?.points).toBeUndefined();
  const before = ed();
  const b = ed().splitDialogue(a, 4)!;
  expect(ed().editVersion).toBe(before.editVersion + 1);
  expect(nextOf(graph(), a.nodeId, 'out')).toEqual(b);
  expect(nextOf(graph(), b.nodeId, 'out')).toEqual(ref(end));
  expect(graph().nodes.slice(-2).map(n => n.data)).toMatchObject([
    { text: '[b]a[/b]', speakerId: char.id }, { text: '[b]b[/b]', speakerId: char.id },
  ]);
  ed().undo();
  expect(ed().project).toEqual(before.project);
  expect(ed().removeLine(a)).toEqual(start());
  expect(nextOf(graph(), start().nodeId, 'out')).toEqual(ref(end));
});

it('religa duas entradas em ciclo e remove o estilo junto com a fala', () => {
  const branch = add('condition');
  const style = add('textStyle');
  const a = ed().insertLines(ref(branch), 'true', [line])[0]!;
  connect(branch, a.nodeId, 'false');
  connect(a.nodeId, branch);
  ed().connect(graph().id, { source: style, sourceHandle: 'value', target: a.nodeId, targetHandle: 'style' });
  const before = graph();
  expect(before.edges).toHaveLength(4);
  expect(ed().removeLine(a)).toEqual(ref(branch));
  expect(graph().edges).toHaveLength(2);
  for (const handle of ['true', 'false']) expect(nextOf(graph(), branch, handle)).toEqual(ref(branch));
  ed().undo();
  expect(graph()).toEqual(before);
});

it('respeita opção, fala sem saída e operações inválidas', () => {
  const id = add('choice');
  const handle = 'out:' + (graph().nodes.at(-1)!.data.options as { id: string }[])[0]!.id;
  const a = ed().insertLines(ref(id), handle, [line])[0]!;
  expect(nextOf(graph(), id, handle)).toEqual(a);
  ed().removeLine(a);
  expect(graph().edges).toEqual([]);
  const before = ed();
  expect(ed().insertLines(ref(id), 'out', [line], [char])).toEqual([]);
  expect(ed().removeLine(start())).toBeNull();
  expect(ed().splitDialogue(start(), 1)).toBeNull();
  expect(ed()).toBe(before);
});

it('500 falas e personagem em um passo, sem mover ou sobrepor nodes', () => {
  add('scene');
  const before = ed();
  const old = graph().nodes;
  const refs = ed().insertLines(start(), 'out', Array(500).fill({ ...line, speakerId: char.id }), [char]);
  expect(refs).toHaveLength(500);
  expect(ed().editVersion).toBe(before.editVersion + 1);
  expect(ed().project!.characters).toEqual([char]);
  expect(graph().nodes.slice(0, old.length)).toEqual(old);
  const positions = graph().nodes.map(n => n.position);
  expect(positions.some((a, i) => positions.slice(i + 1).some(b =>
    Math.abs(a.x - b.x) < 200 && Math.abs(a.y - b.y) < 128))).toBe(false);
  ed().undo();
  expect(ed().project).toEqual(before.project);
});

it('mantém ID ao editar e gera novos IDs nas cópias', () => {
  const a = ed().insertLines(start(), 'out', [line])[0]!;
  const ids = () => textUnits(ed().project!).map(u => u.id);
  const first = ids()[0];
  ed().updateNodeData(a, { text: 'editado' });
  expect(ids()).toEqual([first]);
  ed().select(a);
  ed().duplicateSelection();
  ed().duplicateGraph(a.graphId, 'cópia');
  expect(new Set(ids()).size).toBe(4);
});

it('dividir mantém aparência e estilo nas duas metades; o atraso fica só na primeira', () => {
  const style = add('textStyle');
  const a = ed().insertLines(start(), 'out', [{ speakerId: null, text: 'ab' }])[0]!;
  ed().connect(graph().id, { source: style, sourceHandle: 'value', target: a.nodeId, targetHandle: 'style' });
  ed().updateNodeData(a, { speed: 2, reveal: 'word', place: 'center', delayBefore: 3 });
  const b = ed().splitDialogue(a, 1)!;
  const made = graph().nodes.find(n => n.id === b.nodeId)!;
  expect(made.data).toMatchObject({ text: 'b', speed: 2, reveal: 'word', place: 'center', delayBefore: 0 });
  expect(graph().edges.filter(e => e.source === style).map(e => e.target)).toEqual([a.nodeId, b.nodeId]);
});

it('muitas falas formam fileiras, coladas de uma vez ou escritas uma a uma', () => {
  const shape = () => graph().nodes.slice(1).map(n => n.position);
  ed().insertLines(start(), 'out', Array.from({ length: 30 }, () => line));
  const pasted = shape();
  expect(new Set(pasted.map(p => p.y)).size).toBe(4);
  expect(new Set(pasted.map(p => `${p.x},${p.y}`)).size).toBe(30);
  ed().undo();
  let at = start();
  for (let i = 0; i < 30; i++) at = ed().insertLines(at, 'out', [line])[0]!;
  expect(shape()).toEqual(pasted);
});
