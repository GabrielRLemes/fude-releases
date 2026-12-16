import { compareWalks, routeUntil, walkRoute, type RouteWalk } from './compare';
import { createDemoProject, GraphBuilder } from './demo';
import { followRoute } from './routes';
import type { StageCharacter } from './types';

function fixture() {
  const p = createDemoProject();
  const g = new GraphBuilder('g', 'Cena', 'story');
  p.graphs = [g.graph];
  p.variables = [{ id: 'n', name: 'pontos', type: 'number', default: 0, isMemory: false }];
  const ref = (nodeId: string) => ({ nodeId, graphId: 'g' });
  const start = ref(g.node('start')), end = ref(g.node('end'));
  const menu = g.node('choice', { options: ['a', 'b', 'fim'].map(id => ({ id, text: id })) });
  const route = (...ids: string[]) => ({ start, picks: ids.map(optionId => ({ ref: ref(menu), optionId })) });
  return { p, g, start, end, menu, route, ref };
}

it('marca cada diferença só ao nascer e ao acabar, preserva projeto e estados anteriores', () => {
  const { p, g, start, end, menu, route } = fixture();
  const lines = Array.from({ length: 50 }, () => g.node('dialogue'));
  g.link(start.nodeId, menu);
  const set = g.node('setVariable', { varId: 'n', value: 1 });
  g.link(menu, set, 'out:a');
  g.chain(set, g.node('background', { assetId: 'praia' }), lines[0]!);
  g.link(menu, lines[0]!, 'out:b');
  g.chain(...lines, g.node('background', { assetId: 'rua' }), end.nodeId);
  const original = structuredClone(p);
  const a = walkRoute(p, route('a'), end), b = walkRoute(p, route('b'), end);
  expect(a.ok && b.ok).toBe(true);
  expect(a.shots[0]!.vars.n).toBe(0);
  expect(a.shots.every(s => !('motion' in s.frame))).toBe(true);
  const diff = compareWalks(p, a, b);
  expect(diff.splits).toMatchObject([{ row: 1, joins: 1, a: 'out:a', b: 'out:b' }]);
  expect(diff.rows.flatMap(r => r.starts)).toEqual(['background', 'vars']);
  expect(diff.rows.flatMap(r => r.ends)).toEqual(['background']);
  expect(diff.rows.filter(r => r.now.includes('background'))).toHaveLength(50);
  expect(diff.vars).toEqual([{ varId: 'n', name: 'pontos', a: 1, b: 0 }]);
  expect(p).toEqual(original);
});

it('distingue visitas do menu e volta à escolha exata, antes de decidir', () => {
  const { p, g, start, end, menu, route } = fixture();
  g.link(start.nodeId, menu);
  for (const id of ['a', 'b']) {
    const line = g.node('dialogue', { text: id });
    g.link(menu, line, 'out:' + id);
    g.link(line, menu);
  }
  g.link(menu, end.nodeId, 'out:fim');
  const r = route('a', 'b', 'a', 'fim');
  const a = walkRoute(p, r, end), b = walkRoute(p, route('a', 'a', 'b', 'fim'), end);
  const diff = compareWalks(p, a, b);
  expect(diff.splits).toMatchObject([{ row: 3, joins: 5, aStep: { choice: { visit: 2 } } }, { row: 6, joins: 8 }]);
  const clicked = routeUntil(a, r, 2);
  expect(clicked.visit).toBe(2);
  expect(JSON.stringify(clicked.route)).toBe(JSON.stringify(route('a')));
  const replay = followRoute(p, clicked.route, clicked.target);
  expect(replay.trail).toEqual(a.trail.slice(0, a.shots[2]!.trailAt - 1));
  expect(replay.after.blocker).toEqual(a.shots[2]!.frame.blocker);
  const broken = walkRoute(p, route('a', 'missing'), end);
  expect(broken).toMatchObject({ ok: false, why: 'option', brokenAt: 1 });
  expect(broken.shots).toHaveLength(2);
  expect(compareWalks(p, a, broken).splits).toEqual([]);
});

it('compara capítulos por condição, mesmo sem escolhas, e reconhece prefixo', () => {
  const { p, g, start, end, route, ref } = fixture();
  const other = ref(g.node('start'));
  const check = g.node('condition', { cond: { all: [{ varId: 'n', op: '==', value: 1 }] } });
  g.link(start.nodeId, check);
  g.chain(other.nodeId, g.node('setVariable', { varId: 'n', value: 1 }), check);
  for (const id of ['true', 'false']) {
    const h = new GraphBuilder(id, id, 'story');
    p.graphs.push(h.graph);
    const first = h.node('dialogue');
    g.link(check, g.node('jump', { target: { graphId: id, nodeId: first } }), id);
    h.chain(first, h.node('wait'), h.node('jump', { target: end }));
  }
  const a = walkRoute(p, route(), end), b = walkRoute(p, { start: other, picks: [] }, end);
  expect(compareWalks(p, a, b).splits).toMatchObject([
    { row: 0, at: ref(check), a: 'false', b: 'true', aStep: { cond: { ok: false } }, joins: 4 },
  ]);
  const prefix = walkRoute(p, route());
  expect(compareWalks(p, prefix, a)).toMatchObject({ splits: [], rows: [{ a: 0, b: 0 }, { b: 1 }, { b: 2 }] });
  expect(compareWalks(p, a, a).rows.every(r => !r.now.length && r.a === r.b)).toBe(true);
});

it('reproduz a segunda visita automática com atraso e limita no último quadro válido', () => {
  const { p, g, start, end, route } = fixture();
  const line = g.node('dialogue', { delayBefore: 1 });
  const check = g.node('condition', { cond: { all: [{ varId: 'n', op: '<', value: 2 }] } });
  g.chain(start.nodeId, line, g.node('setVariable', { varId: 'n', op: 'add', value: 1 }), check);
  g.link(check, line, 'true');
  g.link(check, end.nodeId, 'false');
  const walk = walkRoute(p, route(), end, { maxShots: 2 });
  expect(walk.limited).toBe(true);
  expect(walk.shots.map(s => s.kind)).toEqual(['dialogue', 'dialogue']);
  expect(walk.trail).toHaveLength(walk.shots[1]!.trailAt);
  const click = routeUntil(walk, route(), 1);
  expect(followRoute(p, click.route, click.target).after).toMatchObject({ vars: { n: 1 }, blocker: { kind: 'dialogue' } });
});

it('ignora origem, transição, fase e duração, mas detecta sobreposição e efeitos persistentes', () => {
  const { p, g, start, end, route } = fixture();
  g.link(start.nodeId, end.nodeId);
  const a = walkRoute(p, route(), end), b = structuredClone(a);
  function actor(characterId: string, x: number): StageCharacter {
    return { characterId, x, y: 100, scale: 1, flip: false, effects: [], expressionId: null,
      source: start, enter: { kind: 'none', duration: 0 } };
  }
  const x = a.shots[0]!.frame, y = b.shots[0]!.frame;
  x.characters = [actor('a', 20), actor('b', 80)];
  y.characters = [actor('b', 80), actor('a', 20)];
  y.characters[0]!.enter = { kind: 'fade', duration: 2 };
  x.particles = { kind: 'rain', density: 1, wind: 1, size: 1, color: 'red', behind: true,
    speed: 1, seed: 1, duration: 1, source: start, untilScene: false };
  y.particles = { ...x.particles, seed: 99, duration: 4, source: end };
  const now = () => compareWalks(p, a, b).rows[0]!.now;
  expect(now()).toEqual([]);
  x.characters[0]!.x = y.characters[1]!.x = 80;
  expect(now()).toEqual(['actors']);
  y.characters.reverse();
  y.characters[0]!.effects.push({ kind: 'blur', intensity: 1, speed: 1 });
  y.particles.kind = 'snow';
  expect(now()).toEqual(['actors', 'mood']);
});

it('alinha 5000 por 5000 com deslocamento no primeiro quadro', () => {
  const { p, g, start, end, route, ref } = fixture();
  g.link(start.nodeId, end.nodeId);
  const base = walkRoute(p, route(), end);
  function make(offset: number): RouteWalk {
    const shots = Array.from({ length: 5000 }, (_, i) => ({
      ...base.shots[0]!, ref: ref(String((i + offset) % 2)), visit: 1 + Math.floor(i / 2), trailAt: i + 1,
    }));
    return { ...base, shots, trail: shots.map(({ ref }) => ({ ref, type: 'dialogue', exit: 'out' })) };
  }
  const a = make(0), b = make(1);
  const t = performance.now();
  const result = compareWalks(p, a, b);
  console.info('Comparação 5000 x 5000 (ms)', performance.now() - t);
  expect(result.rows).toHaveLength(5001);
});
