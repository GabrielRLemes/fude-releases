import { createDemoProject, GraphBuilder } from './demo';
import { advance, newRunState } from './interpreter';
import { stateAtNode } from './replay';
import { projectRefs, usesOf } from './refs';
import { followOption, pickAt, type ChoicePicks } from './trail';
import { refKey } from './types';
import { validateProject } from './validate';
import { walkChapter } from './walk';

function fixture() {
  const p = createDemoProject();
  const g = new GraphBuilder('g', 'Teste', 'story');
  p.graphs = [g.graph];
  p.variables = [
    { id: 'n', name: 'pontos', type: 'number', default: 0, isMemory: false },
    { id: 's', name: 'nome', type: 'string', default: 'Lua', isMemory: false },
    { id: 'b', name: 'viu', type: 'bool', default: false, isMemory: true },
  ];
  const ref = (nodeId: string) => ({ graphId: 'g', nodeId });
  return { p, g, ref, start: g.node('start'), end: g.node('end') };
}

it('visitas A e B atravessam o mesmo estado e descartam desvios sem saída', () => {
  const { p, g, ref, start, end } = fixture();
  const choice = g.node('choice', { options: ['x', 'a', 'b'].map(id => ({ id, text: id })) });
  const wait = g.node('wait');
  g.chain(start, wait, choice);
  g.link(choice, g.node('end'), 'out:x');
  g.link(choice, wait, 'out:a');
  g.link(choice, end, 'out:b');
  const key = refKey(ref(choice));
  const picks = { [key]: ['a', 'b'] };
  expect(pickAt(picks, key, 3)).toBe('b');
  const replay = stateAtNode(p, ref(end), { preferredChoices: picks });
  expect(replay.trail.map(s => s.ref.nodeId)).toEqual([start, wait, choice, wait, choice]);
  expect(replay.trail.filter(s => s.choice)).toMatchObject([
    { choice: { chosen: 'a', visit: 1 }, exit: 'out:a' }, { choice: { chosen: 'b', visit: 2 }, exit: 'out:b' },
  ]);
  expect(walkChapter(p, 'g', { choices: picks }).shots).toMatchObject([
    { kind: 'wait' }, { visit: 1, chosen: 'a' }, { kind: 'wait' }, { visit: 2, chosen: 'b' }, { kind: 'end' },
  ]);
  expect(stateAtNode(p, ref(end)).trail.map(s => s.ref.nodeId)).toEqual([start, wait, choice]);
});

it('distingue busca completa, orçamento esgotado, destino e início ausentes', () => {
  const { p, g, ref, start, end } = fixture();
  const loop = g.node('background');
  g.chain(start, loop, loop);
  expect(stateAtNode(p, ref(end), { budget: 2 })).toMatchObject({ why: 'unreachable', trail: [] });
  expect(stateAtNode(p, ref(end), { budget: 1 }).why).toBe('budget');
  expect(stateAtNode(p, ref('missing')).why).toBe('missing');
  g.graph.nodes = g.graph.nodes.filter(n => n.id !== start);
  expect(stateAtNode(p, ref(end)).why).toBe('noStart');
});

it('não poda retomada de fala e sinaliza profundidade antes de declarar impossível', () => {
  const { p, g, ref, start, end } = fixture();
  const line = g.node('dialogue', { delayBefore: 1 });
  g.chain(start, line, end);
  expect(stateAtNode(p, ref(end)).trail.map(s => s.ref.nodeId)).toEqual([start, line]);
  g.graph.edges = [];
  g.chain(start, ...Array.from({ length: 502 }, () => g.node('wait')), end);
  expect(stateAtNode(p, ref(end)).why).toBe('depth');
});

it('captura as decisões e os valores da execução sem modificar a partida', () => {
  const { p, g, ref, start } = fixture();
  const set = g.node('setVariable', { varId: 'n', op: 'add', value: 2 });
  const test = g.node('condition', { cond: { all: [
    { varId: 'n', op: '>=', value: 2 }, { varId: 'b', op: 'is', value: false },
    { varId: 's', op: 'contains', value: 'ua' },
  ] } });
  const hit = g.node('switch', { varId: 'n', cases: [{ id: 'ok', value: 2 }] });
  const miss = g.node('switch', { varId: 'n', cases: [] });
  const choice = g.node('choice', { options: [
    { id: 'x', text: 'X', cond: { any: [{ varId: 'apagada', op: 'is', value: true }] } },
    { id: 'y', text: '{nome}' },
  ] });
  g.chain(start, set, test);
  g.link(test, hit, 'true');
  g.link(hit, miss, 'out:ok');
  g.link(miss, choice, 'default');
  const prev = newRunState(p, ref(start));
  const { trail, ...rest } = advance(p, prev, { kind: 'continue' }, { trace: true });
  const plain = advance(p, prev, { kind: 'continue' });
  expect(plain).not.toHaveProperty('trail');
  expect(rest).toStrictEqual(plain);
  expect(trail).toMatchObject([
    { exit: 'out' }, { changes: [{ from: 0, to: 2 }] },
    { cond: { ok: true, mode: 'all', clauses: [{ have: 2 }, { have: false }, { have: 'Lua' }] } },
    { cases: { hit: 'ok' } }, { cases: { hit: null }, exit: 'default' },
    { exit: null, choice: { options: [
      { visible: false, cond: { mode: 'any', ok: false, clauses: [{ ok: false }] } }, { visible: true, text: 'Lua' },
    ] } },
  ]);
});

it('indexa referências do catálogo, inclusive itens, botões, sistema e personagens', () => {
  const { p, g, start, ref } = fixture();
  const scene = g.node('scene');
  g.node('jump', { target: ref(scene) });
  const ch = p.characters[0]!;
  ch.expressions[0]!.assetId = 'ausente';
  const actor = g.node('showCharacter', { characterId: ch.id, expressionId: 'errada' });
  g.node('credits', { pages: [{ id: 'a', title: '{nome}', text: '{capitulo}' }] });
  const choice = g.node('choice', { options: [{ id: 'a', text: '{x} {x}', cond: { any: [
    { varId: 'n', op: '==', value: 1 }, { varId: 'z', op: 'is', value: true },
  ] } }] });
  const sys = new GraphBuilder('sys', 'Sistema', 'system');
  p.graphs.push(sys.graph);
  sys.node('newGame', { target: ref(start) });
  sys.node('mainMenu', { buttons: [{ id: 'a', label: '{nome}' }], backgroundAssetId: 'som' });
  p.assets.push({ id: 'som', kind: 'audio', name: 'Som', file: 'a.wav' });
  const uses = projectRefs(p);
  expect(usesOf(uses, 'character', ch.id)).toMatchObject([{ ref: ref(actor), ok: true }]);
  expect(usesOf(uses, 'expression', 'errada')).toMatchObject([{ ok: false }]);
  expect(usesOf(uses, 'scene', refKey(ref(scene)))).toMatchObject([{ ok: true }]);
  expect(usesOf(uses, 'start', refKey(ref(start)))).toMatchObject([{ ok: true }]);
  expect(usesOf(uses, 'variable', 's')).toHaveLength(2);
  expect(usesOf(uses, 'variable', 'n')).toMatchObject([{ ref: ref(choice) }]);
  expect(usesOf(uses, 'asset', 'som')).toMatchObject([{ ok: false }]);
  expect(usesOf(uses, 'asset', 'ausente')).toMatchObject([{ ref: null, ok: false }]);
  const issues = validateProject(p);
  expect(issues.filter(i => i.message.includes('variável {x}'))).toMatchObject([{ severity: 'warning' }]);
  expect(issues.filter(i => i.message.includes('condição usa'))).toMatchObject([{ severity: 'error' }]);
  expect(issues.some(i => i.message.includes('capitulo'))).toBe(false);
});

it('segue a opção pedida; sem pedido, passa pelas ainda não tomadas', () => {
  const ids = ['a', 'b', 'c'];
  expect(followOption({ k: ['b', 'a'] }, 'k', 1, ids, new Set())).toBe('b');
  expect(followOption({ k: ['b', 'a'] }, 'k', 3, ids, new Set(['a', 'b']))).toBe('c');
  expect(followOption({ k: ['b'] }, 'k', 4, ids, new Set(ids))).toBe('b');
  expect(followOption(undefined, 'k', 2, ids, new Set(['a']))).toBe('b');
  expect(followOption({ k: ['x'] }, 'k', 1, ids, new Set())).toBe('a'); // opcao escondida agora
});

it('menu que volta a si mesmo: o storyboard passa por todas as opções e chega ao fim', () => {
  const g = new GraphBuilder('hub', 'Hub', 'story');
  const start = g.node('start');
  const hub = g.node('choice', { options: ['a', 'b', 'c'].map(id => ({ id, text: id })) });
  const a = g.node('dialogue', { text: 'A' }), b = g.node('dialogue', { text: 'B' }), end = g.node('end');
  g.link(start, hub); g.link(hub, a, 'out:a'); g.link(a, hub); g.link(hub, b, 'out:b'); g.link(b, hub); g.link(hub, end, 'out:c');
  const project = createDemoProject();
  project.graphs = [g.graph];
  const key = 'hub:' + hub;
  const told = (choices?: ChoicePicks) => walkChapter(project, 'hub', { choices }).shots.map(s => s.chosen ?? s.kind);
  expect(told()).toEqual(['a', 'dialogue', 'b', 'dialogue', 'c', 'end']);
  expect(told({ [key]: ['b', 'c'] })).toEqual(['b', 'dialogue', 'c', 'end']);
  // pedir a volta vale tambem na busca da previa
  const path = (picks: ChoicePicks) => stateAtNode(project, { graphId: 'hub', nodeId: end }, { preferredChoices: picks }).trail.flatMap(s => s.choice?.chosen ?? []);
  expect(path({})).toEqual(['c']);
  expect(path({ [key]: ['a'] })).toEqual(['a', 'c']);
  expect(path({ [key]: ['b', 'a'] })).toEqual(['b', 'a', 'c']);
});
