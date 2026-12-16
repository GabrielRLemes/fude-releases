import { expect, it } from 'vitest';
import { GraphBuilder, createDemoProject } from '../../core/demo';
import { validateProject } from '../../core/validate';
import { buildScript } from './ScriptPanel';

const kinds = (g: GraphBuilder, open = false) => {
  const p = createDemoProject();
  p.graphs = [g.graph];
  return buildScript(p, g.graph, open).map((l) => `${l.kind}:${l.raw ?? ''}`);
};

it('fala solta com fio de estilo e trecho em ciclo aparecem fora do caminho', () => {
  const g = new GraphBuilder('g', 'G', 'story');
  g.node('start');
  const style = g.node('textStyle');
  const [a, b] = [g.node('dialogue', { text: 'A' }), g.node('dialogue', { text: 'B' })];
  g.graph.edges.push({ id: 'e', source: style, sourceHandle: 'value', target: a, targetHandle: 'style' });
  g.link(a, b);
  expect(kinds(g)).toEqual(['scene:', 'loose:', 'say:A', 'say:B']);
  g.link(b, a);
  expect(kinds(g)).toEqual(['scene:', 'loose:', 'say:A', 'say:B', 'merge:']);
});

it('node solto que nao leva a fala nenhuma nao entra', () => {
  const g = new GraphBuilder('g', 'G', 'story');
  g.node('start');
  g.node('background');
  expect(kinds(g, true)).toEqual(['scene:']);
});

it('id repetido: o ciclo de dados continua achado pelo primeiro node', () => {
  const g = new GraphBuilder('g', 'G', 'story');
  const s = g.node('textStyle');
  g.graph.nodes.push({ id: s, type: 'dialogue', position: { x: 0, y: 0 }, data: {} });
  g.graph.edges.push({ id: 'e', source: s, sourceHandle: 'value', target: s, targetHandle: 'style' });
  const p = createDemoProject();
  p.graphs = [g.graph];
  expect(validateProject(p).map((i) => i.message)).toContain('Ciclo entre nodes de dados.');
});
