import { createDemoProject, GraphBuilder } from './demo';
import { advance, newRunState, startGame } from './interpreter';
import { exploreRoutes, followRoute, gameStart, parseRouteFile, routeFile, type Route } from './routes';
import { createMemoryStorage, createRewindSystem, createSaveSystem } from './systems';
import { DEFAULT_REWIND_CONFIG, DEFAULT_SAVE_CONFIG } from './systems/api';
import { refKey } from './types';

function fixture() {
  const p = createDemoProject();
  const g = new GraphBuilder('g', 'História', 'story');
  p.graphs = [g.graph];
  p.variables = [{ id: 'n', name: 'pontos', type: 'number', default: 0, isMemory: false }];
  const ref = (nodeId: string) => ({ graphId: 'g', nodeId });
  return { p, g, ref, start: g.node('start'), end: g.node('end') };
}
const options = (...ids: string[]) => ids.map(id => ({ id, text: id }));
const condition = { all: [{ varId: 'n', op: '>=', value: 5 }] };

it('parte do Novo jogo alcançável e reproduz cada final da demo sem editar o projeto', () => {
  const p = createDemoProject();
  const other = new GraphBuilder('other', 'Outro', 'story');
  other.node('start');
  p.graphs.unshift(other.graph);
  const original = structuredClone(p);
  const menu = startGame(p).state;
  if (menu.blocker?.kind !== 'screen') throw Error();
  const next = advance(p, menu, { kind: 'screen', result: menu.blocker.results[0]!.id });
  expect(gameStart(p)).toEqual(next.state.route!.start);
  const result = exploreRoutes(p).step(Infinity);
  expect(result.status).toBe('done');
  expect(result.endings.length).toBeGreaterThan(0);
  for (const e of result.endings) {
    expect(e.status).toBe('found');
    expect(followRoute(p, e.route!, e.ref)).toMatchObject({ ok: true, at: e.ref, after: { blocker: { kind: 'end' } } });
  }
  expect(p).toEqual(original);
});

it('minimiza escolhas, mesmo com convergência, menu em ciclo, atraso e salto', () => {
  const { p, g, ref, start } = fixture();
  const h = new GraphBuilder('h', 'Capítulo 2', 'story');
  p.graphs.push(h.graph);
  const target = { graphId: 'h', nodeId: h.node('end') };
  const menu = g.node('choice', { options: options('loop', 'longo', 'curto') });
  const extra = g.node('choice', { options: options('x') });
  const jump = g.node('jump', { target });
  const line = g.node('dialogue', { delayBefore: 1 });
  g.link(start, menu);
  g.link(menu, menu, 'out:loop');
  g.link(menu, extra, 'out:longo');
  g.link(extra, jump, 'out:x');
  g.link(menu, line, 'out:curto');
  g.chain(line, g.node('wait'), jump);
  const result = exploreRoutes(p).step(Infinity);
  const route = result.endings[1]!.route!;
  expect(route.picks).toEqual([{ ref: ref(menu), optionId: 'curto' }]);
  expect(result.taken.has(refKey(ref(menu)) + '|out:loop')).toBe(true);
  const replay = followRoute(p, route, target);
  expect(replay.ok).toBe(true);
  expect(replay.trail.map(s => s.type)).toEqual(['start', 'choice', 'dialogue', 'wait', 'jump']);
  expect(replay.trail.at(-1)?.jumpTo).toEqual(target);
  expect(replay.step?.type).toBe('end');
  expect(followRoute(p, route).at).toEqual(ref(line));
});

it('só declara sem caminho depois de concluir e explica o intervalo observado', () => {
  const { p, g, ref, start, end } = fixture();
  const menu = g.node('choice', { options: options('a', 'b') });
  const check = g.node('condition', { cond: condition });
  const set = g.node('setVariable', { varId: 'n', value: 3 });
  g.link(start, menu);
  g.link(menu, check, 'out:a');
  g.link(menu, set, 'out:b');
  g.link(set, check);
  g.link(check, end, 'true');
  g.link(check, g.node('end'), 'false');
  let tick = 0;
  const search = exploreRoutes(p, { maxSteps: 2, now: () => ++tick });
  expect(search.step(1).status).toBe('running');
  expect(search.stop().endings[0]!.status).toBe('unknown');
  search.more(0);
  expect(search.step(Infinity)).toMatchObject({ status: 'limit', endings: [{ status: 'unknown' }, { status: 'unknown' }] });
  search.more(100);
  const result = search.step(Infinity);
  expect(result.status).toBe('done');
  expect(result.endings[0]).toMatchObject({ status: 'none', blocked: [
    { ref: ref(check), exit: 'true', seen: [{ name: 'pontos', min: 0, max: 3 }] },
  ] });
  expect(result.endings[1]!.status).toBe('found');
});

it('contador infinito mantém finais desconhecidos e continua em fatias', () => {
  const { p, g, start, end } = fixture();
  const add = g.node('setVariable', { varId: 'n', op: 'add', value: 1 });
  const check = g.node('condition', { cond: { all: [{ varId: 'n', op: '<', value: 0 }] } });
  g.chain(start, add, g.node('wait'), check);
  g.link(check, end, 'true');
  g.link(check, add, 'false');
  const search = exploreRoutes(p);
  let result;
  let longest = 0;
  do {
    const t = performance.now();
    result = search.step(10);
    longest = Math.max(longest, performance.now() - t);
  } while (result.status === 'running');
  expect(result).toMatchObject({ status: 'limit', steps: 50000, endings: [{ status: 'unknown' }] });
  console.info('Maior fatia do core (ms)', longest);
  search.more(10);
  expect(search.step(Infinity).steps).toBe(50010);
});

it('identifica a primeira escolha alterada, mesmo com fallback', () => {
  const { p, g, start, end, ref } = fixture();
  const menu = g.node('choice', { options: options('x') });
  g.link(start, menu);
  g.link(menu, menu, 'out:x');
  g.link(menu, end, 'fallback');
  const pick = { ref: ref(menu), optionId: 'x' };
  const route: Route = { start: ref(start), picks: [pick, pick] };
  expect(followRoute(p, route).trail.filter(s => s.choice).map(s => s.choice?.visit)).toEqual([1, 2]);
  const node = g.graph.nodes.find(n => n.id === menu)!;
  node.data.options = [{ id: 'x', text: 'X', cond: condition }];
  expect(followRoute(p, route)).toMatchObject({ ok: false, why: 'hidden', brokenAt: 0 });
  node.data.options = [];
  expect(followRoute(p, route)).toMatchObject({ ok: false, why: 'option', brokenAt: 0 });
  g.graph.nodes = g.graph.nodes.filter(n => n !== node);
  expect(followRoute(p, route)).toMatchObject({ ok: false, why: 'node', brokenAt: 0 });
});

it('grava só escolhas aceitas, desfaz, restaura e reinicia a trilha', () => {
  const { p, g, start, end, ref } = fixture();
  const menu = g.node('choice', { options: options('ok') });
  g.link(start, menu);
  g.link(menu, end, 'out:ok');
  const fresh = g.node('newGame', { target: ref(start) });
  const old = newRunState(p, ref(fresh));
  expect(routeFile(p, old, '0.18.0')).toBeNull();
  const first = advance(p, old, { kind: 'continue' });
  expect(advance(p, first.state, { kind: 'choose', optionId: 'no' }).state.route?.picks).toEqual([]);
  const second = advance(p, first.state, { kind: 'choose', optionId: 'ok' });
  const rewind = createRewindSystem(DEFAULT_REWIND_CONFIG);
  rewind.push(first.state, first.events);
  rewind.push(second.state, second.events);
  expect(rewind.rewind()?.route?.picks).toEqual([]);
  expect(second.state.route?.picks).toEqual([{ ref: ref(menu), optionId: 'ok' }]);
  expect(advance(p, { ...second.state, cursor: ref(fresh), blocker: null }, { kind: 'continue' }).state.route?.picks).toEqual([]);
  const saves = createSaveSystem({ projectId: p.meta.projectId, revision: 1, config: DEFAULT_SAVE_CONFIG,
    storage: createMemoryStorage(), validate: () => null, describe: () => ({ sceneName: null, progress: 0, lastLine: '' }) });
  for (const state of [old, second.state, { ...old, route: {} as Route }]) {
    expect(saves.save('m1', state).ok).toBe(true);
    const loaded = saves.load('m1');
    if (!loaded.ok) throw Error(loaded.error.message);
    expect(loaded.value.route).toEqual(state === second.state ? state.route : undefined);
  }
  const file = routeFile(p, second.state, '0.18.0')!;
  const text = JSON.stringify(file);
  expect(parseRouteFile(text)).toEqual({ ok: true, value: file });
  expect(followRoute(p, file.route, file.at!).ok).toBe(true);
  for (const bad of ['{', 'null', text.replace('"graphId"', '"__proto__":{},"graphId"'),
    text.replace('"optionId":"ok"', '"optionId":42'), 'é'.repeat(500001),
    JSON.stringify({ ...file, v: 2 }), JSON.stringify({ ...file, app: 'x'.repeat(257) })])
    expect(parseRouteFile(bad).ok).toBe(false);
});

it('um ramo infinito não esconde o final vizinho com o mesmo custo', () => {
  const { p, g, start, end } = fixture();
  const menu = g.node('choice', { options: options('loop', 'fim') });
  const add = g.node('setVariable', { varId: 'n', op: 'add', value: 1 });
  g.link(start, menu);
  g.link(menu, add, 'out:loop');
  g.chain(add, g.node('wait'), add);
  g.link(menu, end, 'out:fim');
  const result = exploreRoutes(p, { maxSteps: 20 }).step(Infinity);
  expect(result.status).toBe('limit');
  expect(result.endings[0]?.status).toBe('found');
});

it('sem início não prova ausência de caminho e uma pausa em ciclo interrompe a reprodução', () => {
  const { p, g, ref, start, end } = fixture();
  const wait = g.node('wait');
  g.chain(start, wait, wait);
  expect(followRoute(p, { start: ref(start), picks: [] }, ref(end))).toMatchObject({ ok: false, why: 'stuck' });
  g.graph.nodes = g.graph.nodes.filter(n => n.id !== start);
  expect(exploreRoutes(p).step(Infinity).endings[0]?.status).toBe('unknown');
  expect(followRoute(p, { start: ref(start), picks: [] }).why).toBe('start');
});

it('final sem fio nenhum é sem caminho mesmo com a busca no limite; atrás de condição continua desconhecido', () => {
  const { p, g, ref, start, end } = fixture();
  const loose = g.node('end');
  const add = g.node('setVariable', { varId: 'n', op: 'add', value: 1 });
  const menu = g.node('choice', { options: options('mais') });
  const check = g.node('condition', { cond: { all: [{ varId: 'n', op: '<', value: 0 }] } });
  g.chain(start, add, check);
  g.link(check, end, 'true');
  g.link(check, menu, 'false');
  g.link(menu, add, 'out:mais');
  const r = exploreRoutes(p, { maxSteps: 500 }).step(Infinity);
  expect(r.status).toBe('limit');
  expect(r.endings.map(e => [refKey(e.ref), e.status])).toEqual([[refKey(ref(end)), 'unknown'], [refKey(ref(loose)), 'none']]);
});

it('passagem automática por uma escolha não gasta a escolha da trilha', () => {
  const { p, g, ref, start, end } = fixture();
  const menu = g.node('choice', { options: [{ id: 'a', text: 'a', cond: { all: [{ varId: 'n', op: '>=', value: 1 }] } }] });
  const set = g.node('setVariable', { varId: 'n', op: 'set', value: 1 });
  g.chain(start, menu);
  g.link(menu, set, 'fallback');
  g.link(set, menu);
  g.link(menu, end, 'out:a');
  const e = exploreRoutes(p).step(Infinity).endings[0]!;
  expect(e.route!.picks).toHaveLength(1);
  const r = followRoute(p, e.route!, e.ref);
  expect(r).toMatchObject({ ok: true, at: ref(end) });
  expect(r.trail.filter(s => s.type === 'choice').map(s => s.exit)).toEqual(['fallback', 'out:a']);
  // sem voltar a aparecer, a opção está mesmo escondida e a trilha para na escolha
  g.graph.edges = g.graph.edges.filter(x => !(x.source === set && x.target === menu));
  const broken = followRoute(p, e.route!, e.ref);
  expect(broken).toMatchObject({ ok: false, why: 'hidden', brokenAt: 0, at: ref(menu) });
  expect(broken.trail.map(s => s.type)).toEqual(['start']);
});
