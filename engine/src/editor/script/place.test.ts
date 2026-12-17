import { expect, it } from 'vitest';
import { GraphBuilder } from '../../core/demo';
import { before, tailOf } from './place';

it('acha o fim do trecho: para na escolha, no fim e no ciclo', () => {
  const g = new GraphBuilder('g', 'G', 'story');
  const [start, a, b] = [g.node('start'), g.node('dialogue'), g.node('dialogue')];
  const at = (nodeId: string) => ({ after: { graphId: 'g', nodeId }, handle: 'out' });
  expect(tailOf(g.graph)).toEqual(at(start));
  g.chain(start, a, b);
  expect(tailOf(g.graph)).toEqual(at(b));
  const menu = g.node('choice');
  g.link(b, menu);
  expect(tailOf(g.graph)).toEqual(at(b));
  expect(tailOf(g.graph, menu)).toBeNull();
  g.graph.edges = g.graph.edges.filter((e) => e.target !== menu);
  g.link(b, a);
  expect(tailOf(g.graph)).toEqual(at(b));
  expect(before(g.graph, b)).toEqual(at(a));
  expect(before(g.graph, a)).toBeNull(); // duas entradas
  expect(before(g.graph, start)).toBeNull();
  g.link(a, menu);
  expect(tailOf(g.graph)).toEqual(at(a));
});
