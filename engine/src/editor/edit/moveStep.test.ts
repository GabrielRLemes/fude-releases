import { expect, it } from 'vitest';
import { createDemoProject, GraphBuilder } from '../../core/demo';
import { nextOf } from '../../core/graph';
import { useEditor } from '../store';

const ed = useEditor.getState;
const ref = (nodeId: string) => ({ graphId: 'a', nodeId });
function setup() {
  const p = createDemoProject();
  const g = new GraphBuilder('a', 'A', 'story');
  p.graphs = [g.graph];
  const start = g.node('start'), line = g.node('dialogue'), show = g.node('showCharacter');
  const wait = g.node('wait'), end = g.node('end');
  g.chain(start, line, show, wait, end);
  const data = g.link(g.node('fxFloat'), show, 'value', 'effects', 0);
  g.graph.edges[1]!.points = [{ x: 1, y: 2 }];
  return { p, g, start, line, show, wait, end, data };
}

it('move nos dois sentidos, mantém efeito e desfaz a operação inteira', () => {
  const { p, start, line, show, wait, end, data } = setup();
  ed().openProject('teste', p);
  const before = ed();
  for (const [anchor, order] of [[start, [start, show, line, wait, end]], [wait, [start, line, wait, show, end]]] as const) {
    expect(ed().moveStep(ref(show), ref(anchor), 'out')).toBe(true);
    const graph = ed().project!.graphs[0]!;
    expect(graph.edges).toContainEqual(data);
    expect(graph.edges.map(e => e.id)).toEqual(before.project!.graphs[0]!.edges.map(e => e.id));
    expect(graph.edges.some(e => e.points)).toBe(false);
    order.slice(1).forEach((id, i) => expect(nextOf(graph, order[i]!, 'out')).toEqual(ref(id)));
    ed().undo();
    expect(ed().project).toEqual(before.project);
  }
});

it('recusa o próprio lugar, outra saída, junção ou escolha sem tocar no estado', () => {
  const { p, g, start, line, show, wait, end } = setup();
  const choice = g.node('choice', { options: [{ id: 'x', text: 'x' }] });
  g.graph.edges.find(e => e.source === wait)!.target = choice;
  g.link(choice, end, 'out:x');
  g.link(g.node('dialogue'), line);
  ed().openProject('teste', p);
  const before = ed();
  for (const [node, anchor, handle] of [[show, line, 'out'], [show, show, 'out'], [show, start, 'x'],
    [line, wait, 'out'], [show, choice, 'out:x']] as const) {
    expect(ed().moveStep(ref(node), ref(anchor), handle)).toBe(false);
    expect(ed()).toBe(before);
  }
});
