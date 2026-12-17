import { expect, it } from 'vitest';
import { NODE_DEFS } from '../core/catalog';
import { createDemoProject, createEmptyProject } from '../core/demo';
import { makeFragment, parseFragment, placeFragment, serializeFragment } from './clipboard';
import { bareProject } from './edit/testProject';

function fixture() {
  const p = bareProject();
  const g = p.graphs[0]!;
  const ref = { graphId: g.id, nodeId: 'scene' };
  const external = { graphId: 'outside', nodeId: 'scene' };
  g.nodes.push(
    { id: 'scene', type: 'scene', position: { x: 24, y: 24 }, data: { name: 'Cena' } },
    { id: 'jump', type: 'jump', position: { x: 324, y: 24 }, data: { target: ref, nested: [ref, external] } },
  );
  g.edges.push(
    { id: 'outside', source: g.nodes[0]!.id, sourceHandle: 'out', target: 'scene', targetHandle: 'in' },
    { id: 'e', source: 'scene', sourceHandle: 'out', target: 'jump', targetHandle: 'in', points: [{ x: 250, y: 80 }], order: 3 },
  );
  g.frames = [{ id: 'f', color: '#aaffcc', title: 'Grupo', x: 0, y: 0, w: 600, h: 250 }];
  const f = makeFragment(p, g.id, ['scene', 'jump'], ['f']);
  return { p, g, f, external };
}

it('copia apenas fios internos e desloca a rota junto com nodes e moldura', () => {
  const { p, g, f, external } = fixture();
  expect(f.edges.map(e => e.id)).toEqual(['e']);
  const dest = createEmptyProject();
  const graphId = dest.graphs[0]!.id;
  const { nodes, edges, frames } = placeFragment(dest, graphId, f, { x: -200, y: 100 });
  expect(nodes[0]!.id).not.toBe('scene');
  expect(nodes[0]!.position).toEqual({ x: -176, y: 124 });
  const target = { graphId, nodeId: nodes[0]!.id };
  expect(nodes[1]!.data).toEqual({ target, nested: [target, external] });
  expect(edges[0]).toMatchObject({ source: nodes[0]!.id, target: nodes[1]!.id, order: 3, points: [{ x: 50, y: 180 }] });
  expect(edges[0]!.id).not.toBe('e');
  expect(frames[0]).toMatchObject({ x: -200, y: 100, title: 'Grupo' });
  expect(frames[0]!.id).not.toBe('f');
  expect(placeFragment(p, g.id, f).nodes[0]!.position).toEqual({ x: 56, y: 56 });
  expect(g.nodes[2]!.data.target).toEqual({ graphId: g.id, nodeId: 'scene' });
});

it('pula singletons por grafo e projeto, descartando também seus fios', () => {
  const { p, g } = fixture();
  for (const graph of p.graphs) {
    const f = makeFragment(p, graph.id, graph.nodes.map(n => n.id), []);
    const result = placeFragment(p, graph.id, f);
    expect(result.skipped).toHaveLength(1);
    expect(result.nodes).toHaveLength(graph.nodes.length - 1);
    expect(result.edges).toHaveLength(graph === g ? 1 : 0);
  }
  const system = p.graphs[1]!;
  const f = makeFragment(p, system.id, [system.nodes[0]!.id], []);
  expect(placeFragment(p, g.id, f).nodes).toHaveLength(0);
});

it('não cola no grafo um tipo de node que ele não roda', () => {
  const p = createEmptyProject();
  const [story, system] = p.graphs as [typeof p.graphs[0], typeof p.graphs[0]];
  const talk = makeFragment(p, story.id, story.nodes.filter(n => n.type === 'dialogue').map(n => n.id), []);
  const pasted = placeFragment(p, system.id, talk);
  expect(pasted.nodes).toHaveLength(0);
  expect(pasted.misplaced).toEqual(['Fala']);
  expect(placeFragment(p, story.id, talk).nodes).toHaveLength(1);
});

it('aceita o catálogo inteiro, ambas as partes da demo e uma moldura isolada', () => {
  const p = createDemoProject();
  for (const graph of p.graphs) {
    const f = makeFragment(p, graph.id, graph.nodes.map(n => n.id), []);
    expect(parseFragment(serializeFragment(f))).toEqual(f);
  }
  const { f } = fixture();
  f.edges = [];
  f.nodes = [];
  expect(parseFragment(serializeFragment(f))).toEqual(f);
  f.nodes = NODE_DEFS.map(def => ({ id: def.type, type: def.type, position: { x: 0, y: 0 }, data: def.defaults() }));
  expect(parseFragment(serializeFragment(f))).toEqual(f);
});

it('cola todos os ramos na mesma ordem e recusa fio repetido', () => {
  const { p, g, f } = fixture();
  f.nodes.push({ ...f.nodes[1]!, id: 'other' });
  f.edges.unshift({ ...f.edges[0]!, id: 'first', target: 'other' });
  const parsed = parseFragment(serializeFragment(f))!;
  expect(parsed).toEqual(f);
  const copy = placeFragment(p, g.id, parsed);
  expect(copy.edges.map(e => e.target)).toEqual([copy.nodes[2]!.id, copy.nodes[1]!.id]);
  f.edges.push({ ...f.edges[0]!, id: 'duplicate' });
  expect(parseFragment(serializeFragment(f))).toBeNull();
});

it('recusa JSON truncado, excessivo, incoerente ou com dados inválidos', () => {
  const { f } = fixture();
  expect(parseFragment('{')).toBeNull();
  expect(parseFragment(' '.repeat(2_000_001) + serializeFragment(f))).toBeNull();
  for (const patch of [
    { format: 'fude/nodes@2' }, { nodes: [null] }, { nodes: [...f.nodes, f.nodes[0]] },
    { edges: [{ ...f.edges[0], source: 'missing' }] }, { edges: [{ ...f.edges[0], points: [null] }] },
    { frames: [{ ...f.frames[0], w: -1 }] }, { nodes: [{ ...f.nodes[0], position: {} }], edges: [] },
    { nodes: [{ ...f.nodes[0], type: 'choice', data: { options: [null] } }], edges: [] },
  ]) expect(parseFragment(JSON.stringify({ ...f, ...patch }))).toBeNull();
});
