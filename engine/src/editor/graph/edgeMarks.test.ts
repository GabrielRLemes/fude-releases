import { expect, it } from 'vitest';
import { GraphBuilder } from '../../core/demo';
import { edgeMarks } from './edgeMarks';

it('numera por saída e realça os ramos tomados mesmo se outra saída leva ao mesmo lugar', () => {
  const g = new GraphBuilder('g', 'G', 'story');
  const test = g.node('condition'), a = g.node('showCharacter'), b = g.node('showCharacter'), say = g.node('dialogue');
  g.link(test, a, 'true');
  g.link(test, b, 'false');
  g.link(test, b, 'true');
  g.link(a, say);
  g.link(b, say);
  g.link(g.node('textStyle'), say, 'value', 'style');
  g.link(g.node('fxGlow'), a, 'value', 'effects', 2);
  const marks = edgeMarks(g.graph, [
    { ref: { graphId: 'g', nodeId: test }, type: 'condition', exit: 'true' },
    { ref: { graphId: 'g', nodeId: a }, type: 'showCharacter', exit: 'out' },
    { ref: { graphId: 'g', nodeId: b }, type: 'showCharacter', exit: 'out' },
    { ref: { graphId: 'g', nodeId: say }, type: 'dialogue', exit: null },
  ]);
  expect(marks.map(m => m.order)).toEqual([1, undefined, 2, undefined, undefined, undefined, 3]);
  expect(marks.map(m => m.onPath)).toEqual([true, false, true, true, true, true, true]);
});
