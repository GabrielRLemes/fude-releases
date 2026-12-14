import { expect, it } from 'vitest';
import { createDemoProject, GraphBuilder } from './demo';
import { advance, newRunState } from './interpreter';
import { refKey } from './types';
import { walkChapter } from './walk';

function fixture() {
  const project = createDemoProject();
  const g = new GraphBuilder('a', 'A', 'story');
  project.graphs = [g.graph];
  const start = g.node('start');
  const ref = (nodeId: string) => ({ graphId: 'a', nodeId });
  const walk = (opts?: Parameters<typeof walkChapter>[2]) => walkChapter(project, 'a', opts);
  return { project, g, start, ref, walk };
}

it('preserva projeto, cena, eventos e fala sem motion', () => {
  const { project, g, start, walk } = fixture();
  g.chain(start, g.node('scene', { name: 'Rua', enterFx: 'none', startDelay: 0 }),
    g.node('dialogue', { text: '[b]Oi[/b]', speed: 2 }), g.node('end'));
  const before = structuredClone(project);
  const { shots } = walk();
  expect(shots).toMatchObject([
    { index: 0, kind: 'dialogue', text: '[b]Oi[/b]', sceneName: 'Rua', speed: 2, events: [{ type: 'sceneEnter' }, { type: 'dialogueShown' }] },
    { index: 1, kind: 'end', events: [{ type: 'endingReached' }] },
  ]);
  expect(shots[0]?.frame).not.toHaveProperty('motion');
  expect(project).toEqual(before);
});

it('segue preferência visível ou primeira opção e conta falas fora do caminho', () => {
  const { g, start, ref, walk } = fixture();
  const options = [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }];
  const choice = g.node('choice', { options });
  const a = g.node('dialogue'), b = g.node('dialogue');
  g.link(start, choice);
  g.link(choice, a, 'out:a');
  g.link(choice, b, 'out:b');
  const branch = (id: string) => walk({ choices: { [refKey(ref(choice))]: id } });
  expect(branch('x').unreached).toEqual([ref(b)]);
  expect(branch('b')).toMatchObject({ shots: [
    { kind: 'choice', options, chosen: 'b' }, { kind: 'dialogue', ref: ref(b) }, { kind: 'end', ref: null },
  ], unreached: [ref(a)] });
});

it('para antes de sair mesmo se o destino salta de volta na mesma chamada', () => {
  const { g, project, start, ref, walk } = fixture();
  const other = new GraphBuilder('b', 'B', 'story');
  project.graphs.push(other.graph);
  const target = { graphId: 'b', nodeId: other.node('jump', { target: ref(g.node('end')) }) };
  const jump = g.node('jump', { target });
  g.link(start, jump);
  const run = newRunState(project, ref(start));
  expect(advance(project, run, { kind: 'continue' }).state.blocker?.kind).toBe('end');
  expect(advance(project, run, { kind: 'continue' }, { stopBeforeLeavingGraph: 'a' }))
    .toMatchObject({ leftTo: target, steps: 2, path: [ref(start), ref(jump)] });
  expect(walk({ maxSteps: 2 }).shots).toMatchObject([{ kind: 'jump', ref: ref(jump), jumpTo: target }]);
});

it('distingue atraso da fala e reconhece retorno real', () => {
  const { g, start, walk } = fixture();
  const line = g.node('dialogue', { delayBefore: 2 });
  g.chain(start, line, line);
  expect(walk().shots).toMatchObject([{ kind: 'wait', seconds: 2 }, { kind: 'dialogue' }, { kind: 'stuck' }]);
});

it.each([
  ['quitGame', 'screen'], ['jump', 'error'], ['showCharacter', 'error'], ['choice', 'stuck'],
])('para em %s', (type, kind) => {
  const { g, start, walk } = fixture();
  g.chain(start, g.node(type, { options: [] }), g.node('dialogue'));
  expect(walk().shots).toMatchObject([{ kind }]);
});

it('limita quadros e soma passos de todas as chamadas', () => {
  const { g, start, walk } = fixture();
  g.chain(start, g.node('dialogue'), g.node('background'), g.node('dialogue'), g.node('end'));
  for (const opts of [{ limit: 1 }, { maxSteps: 3 }]) {
    expect(walk(opts).shots.map(s => s.kind)).toEqual(['dialogue', 'limit']);
  }
  expect(walk({ maxSteps: 5 }).shots.at(-1)?.kind).toBe('end');
  expect(walk({ maxSteps: 3 }).shots.at(-1)?.frame.blocker).toBeNull();
});

it('sem início não executa o boot', () => {
  const { g, walk } = fixture();
  g.graph.nodes = [];
  expect(walk().shots).toEqual([]);
});
