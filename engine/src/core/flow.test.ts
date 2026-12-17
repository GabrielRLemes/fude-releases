import { describe, expect, it } from 'vitest';
import { createDemoProject, GraphBuilder } from './demo';
import { walkRoute, compareWalks } from './compare';
import { nextOf, targetsOf } from './graph';
import { advance, newRunState, startGame } from './interpreter';
import { stateAtNode } from './replay';
import { exploreRoutes, followRoute } from './routes';
import { validateSaveAgainstProject } from './saveValidation';
import { SAVE_VERSION, type SaveRecord } from './systems/api';
import type { RunState } from './types';
import { validateProject } from './validate';
import { walkChapter } from './walk';

function story() {
  const p = createDemoProject();
  const g = new GraphBuilder('g', 'História', 'story');
  p.graphs = [g.graph];
  const start = g.node('start');
  const ref = (nodeId: string) => ({ graphId: g.graph.id, nodeId });
  const run = (state = newRunState(p, ref(start))) => advance(p, state, { kind: 'continue' }, { trace: true });
  return { p, g, ref, start, run };
}

it('depois do fim, o menu abre com o palco vazio', () => {
  const p = createDemoProject();
  const s = newRunState(p);
  s.characters = [{ characterId: 'x', expressionId: 'y', x: 50, y: 100, scale: 1, flip: false, z: 0 } as never];
  s.background = { assetId: 'a', name: '', transition: { kind: 'none', duration: 0 } };
  s.blocker = { kind: 'end', ref: s.cursor!, endingName: 'Final', card: { title: 'Final' } as never };
  const { state, events } = advance(p, s, { kind: 'continue' });
  expect(events).toContainEqual({ type: 'audio', action: 'stop', channel: 'music' });
  expect(state.blocker).toMatchObject({ kind: 'screen', screen: 'mainMenu' });
  expect([state.characters, state.background, state.music]).toEqual([[], null, null]);
});

describe('vários fios', () => {
  it('ramo paralelo pode terminar solto; se nenhum ramo chega ao fim, o aviso fica', () => {
    const { p, g, start } = story();
    const line = g.node('dialogue', { text: 'Oi' });
    const end = g.node('end');
    const side = g.node('wait');
    g.link(start, line); g.link(start, side); g.link(line, end);
    const loose = () => validateProject(p).filter(i => i.message.includes('não está ligada')).map(i => i.ref?.nodeId);
    expect(loose()).toEqual([]);
    g.graph.edges = g.graph.edges.filter(e => e.target !== end);
    expect(loose()).toEqual([line, side]);
    g.link(line, line); // um laço nunca chega ao fim
    expect(loose()).toEqual([side]);
  });

  it('5000 nodes com uma divisão a cada dois conferem rápido', () => {
    const { p, g, start } = story();
    let last = start;
    for (let i = 0; i < 2499; i++) {
      const line = g.node('wait');
      g.link(last, line); g.link(last, g.node('wait'));
      last = line;
    }
    g.link(last, g.node('end'));
    const t = performance.now();
    expect(validateProject(p).filter(i => i.message.includes('não está ligada'))).toEqual([]);
    console.info('Validar 5000 nodes divididos (ms)', performance.now() - t);
  });

  it('espera o outro ramo mesmo depois da pausa e do salto; executa a cena uma vez', () => {
    const { p, g, ref, start, run } = story();
    const scene = g.node('scene', { enterFx: 'none' });
    const wait = g.node('wait');
    const jump = g.node('jump', { target: ref(scene) });
    const line = g.node('dialogue');
    g.chain(start, scene, line, g.node('end'));
    g.chain(start, wait, jump);
    g.link(start, scene);
    expect(targetsOf(g.graph, start, 'out')).toEqual([ref(scene), ref(wait)]);
    expect(nextOf(g.graph, start, 'out')).toEqual(ref(scene));
    const first = run();
    expect(first.path).toEqual([ref(start), ref(wait)]);
    expect(first.state.fronts).toEqual([ref(scene)]);
    const restored: RunState = JSON.parse(JSON.stringify(first.state));
    const save: SaveRecord = {
      saveVersion: SAVE_VERSION, projectId: p.meta.projectId, revision: p.meta.revision, state: restored,
      meta: { slotId: 'm1', kind: 'manual', savedAt: '', sceneName: null, progress: 0, lastLine: '' },
    };
    expect(validateSaveAgainstProject(save, p)).toBeNull();
    for (const fronts of [[], [ref('ausente')], [ref(scene), ref(scene)], [ref(wait)]])
      expect(validateSaveAgainstProject({ ...save, state: { ...restored, fronts } }, p)).toMatch(/pendente/);
    const second = run(restored);
    expect(second.path).toEqual([jump, scene, line].map(ref));
    expect(second.events.map(e => e.type)).toEqual(['sceneEnter', 'dialogueShown']);
    expect(second.state).not.toHaveProperty('fronts');
    expect(stateAtNode(p, ref(line)).trail.map(s => s.ref)).toEqual([start, wait, jump, scene].map(ref));
  });

  it('mantém frentes diferentes como estados distintos mesmo quando a primeira fala é a mesma', () => {
    const { p, g, ref, start } = story();
    const choice = g.node('choice', { options: ['a', 'b'].map(id => ({ id, text: id })) });
    const line = g.node('dialogue');
    g.link(start, choice);
    for (const id of ['a', 'b']) {
      g.link(choice, line, 'out:' + id);
      g.link(choice, g.node('end', { name: id }), 'out:' + id);
    }
    for (const ending of exploreRoutes(p).step(Infinity).endings) {
      expect(ending.route?.picks).toEqual([{ ref: ref(choice), optionId: ending.name }]);
      expect(stateAtNode(p, ending.ref).mode).toBe('replay');
    }
  });

  it('troca só a frente do salto entre capítulos e preserva a outra até o encontro', () => {
    const { p, g, ref, start, run } = story();
    const other = new GraphBuilder('h', 'Outra', 'story');
    p.graphs.push(other.graph);
    const scene = { graphId: 'h', nodeId: other.node('scene', { enterFx: 'none' }) };
    other.link(scene.nodeId, other.node('end'));
    const jump = g.node('jump', { target: scene });
    const line = g.node('dialogue');
    g.link(start, jump);
    g.chain(start, line, g.node('jump', { target: scene }));
    const r = run();
    expect(r.path).toEqual([start, jump, line].map(ref));
    expect(r.state.fronts).toEqual([scene]);
    expect(run(r.state).state.blocker?.kind).toBe('end');
  });

  it('executa instantâneos antes das falas, preserva a ordem e descarta só a saída solta', () => {
    const { p, g, ref, start, run } = story();
    const first = g.node('dialogue', { delayBefore: 1 });
    const second = g.node('dialogue');
    const bg = g.node('background');
    const loose = g.node('screenEffect');
    g.link(start, first);
    g.chain(start, bg, second, g.node('end'));
    g.link(start, loose);
    const r = run();
    expect(r.path).toEqual([start, bg, loose, first].map(ref));
    expect(r.state.fronts).toEqual([ref(second)]);
    const say = run(r.state);
    expect(say.state.blocker).toMatchObject({ kind: 'dialogue', ref: ref(first) });
    expect(run(say.state).state.blocker).toMatchObject({ kind: 'dialogue', ref: ref(second) });
    expect(validateProject(p)).toContainEqual(expect.objectContaining({
      severity: 'warning', ref: ref(start), message: expect.stringContaining('Dois fios'),
    }));
    expect(walkChapter(p, 'g').shots.map(s => s.kind)).toEqual(['wait', 'dialogue', 'dialogue', 'end']);
    const replay = stateAtNode(p, ref(bg));
    expect(replay.mode).toBe('replay');
    expect(run(replay.after).state.blocker?.ref).toEqual(ref(first));
  });

  it('uma saída solta só interrompe o fluxo quando é a última', () => {
    const { g, start, run } = story();
    g.link(start, g.node('background'));
    g.link(start, g.node('screenEffect'));
    expect(run().state.blocker).toMatchObject({ kind: 'error', message: expect.stringContaining('Efeito de tela') });
  });

  it('fala ou opção sem fio mostra o motivo em vez de congelar', () => {
    const { g, p, start, run } = story();
    const choice = g.node('choice', { options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }] });
    const line = g.node('dialogue', { text: 'Última' });
    g.link(start, choice); g.link(choice, line, 'out:a');
    const at = run().state;
    const lost = advance(p, at, { kind: 'choose', optionId: 'b' }).state;
    expect(lost.blocker).toMatchObject({ kind: 'error', ref: { nodeId: choice }, message: expect.stringContaining('Escolha') });
    const last = advance(p, at, { kind: 'choose', optionId: 'a' }).state;
    expect(advance(p, last, { kind: 'continue' }).state.blocker).toMatchObject({ kind: 'error', ref: { nodeId: line } });
  });

  it('desempata um ciclo na ordem dos fios sem esconder repetições nem exceder o limite', () => {
    const { p, g, ref, start } = story();
    const a = g.node('background'), b = g.node('background');
    g.chain(start, a, b, a);
    g.link(start, b);
    const r = advance(p, newRunState(p, ref(start)), { kind: 'continue' }, { maxSteps: 6 });
    expect(r.path).toEqual([start, a, b, a, b, a].map(ref));
    expect(r.stepLimitReached).toBe(true);
  });

  it('distingue espera real, duração zero, ator ausente e escolha que passa direto', () => {
    const { p, g, ref, start, run } = story();
    const line = g.node('dialogue');
    const show = g.node('showCharacter', { characterId: p.characters[0]!.id });
    const move = g.node('moveCharacter', { characterId: p.characters[0]!.id, waitMove: true, duration: 1 });
    const missing = g.node('animate', { characterId: 'sumiu', waitMove: true, keys: [{ id: 'k', t: 1, x: 25 }] });
    const camera = g.node('camera', { mode: 'reset', waitMove: true, duration: 0 });
    const option = g.node('choice', { options: [] });
    const bg = g.node('background');
    g.link(start, line);
    g.chain(start, show, move);
    g.chain(start, missing, camera, option);
    g.link(option, bg, 'fallback');
    const first = run();
    expect(first.path).toEqual([start, show, missing, camera, option, bg, line].map(ref));
    expect(first.events.filter(e => e.type === 'error')).toHaveLength(1);
    expect(run(first.state).state.blocker).toMatchObject({ kind: 'wait', ref: ref(move) });
  });

  it('não perde frentes nos créditos, na exploração, na comparação nem na retomada da escolha', () => {
    const { p, g, ref, start, run } = story();
    const credits = g.node('credits', { pages: [{ title: 'I' }, { title: 'II' }] });
    const choice = g.node('choice', { options: ['a', 'b'].map(id => ({ id, text: id })) });
    const common = g.node('dialogue');
    const end = g.node('end');
    g.chain(start, credits, choice);
    g.chain(start, common, end);
    for (const id of ['a', 'b']) {
      g.link(choice, g.node('background', { assetId: id }), 'out:' + id);
      g.link(choice, common, 'out:' + id);
    }
    const page = run(run().state);
    expect(page.state.fronts).toEqual([ref(common)]);
    expect(page.path).toEqual([]);
    const result = exploreRoutes(p).step(Infinity).endings[0]!;
    expect(result.status).toBe('found');
    expect(followRoute(p, result.route!, ref(end)).ok).toBe(true);
    const walks = ['a', 'b'].map(optionId => walkRoute(p, {
      start: ref(start), picks: [{ ref: ref(choice), optionId }],
    }, ref(end)));
    for (const walk of walks) {
      expect(walk.ok).toBe(true);
      expect(walk.shots.map(s => s.kind)).toEqual(['wait', 'choice', 'dialogue', 'end']);
    }
    expect(compareWalks(p, walks[0]!, walks[1]!).splits[0]?.at).toEqual(ref(choice));
    expect(stateAtNode(p, ref(end)).after.background?.assetId).toBe('a');
  });

  it('sem Início do jogo, o Jogar explica em vez de abrir tela preta', () => {
    const p = createDemoProject();
    for (const g of p.graphs) g.nodes = g.nodes.filter(n => n.type !== 'gameBoot');
    expect(startGame(p).state.blocker).toMatchObject({ kind: 'error', message: expect.stringContaining('Início do jogo') });
  });

  it('30 nodes instantâneos ligados entre si avisam do ciclo sem congelar', () => {
    const p = createDemoProject();
    const g = new GraphBuilder('g', 'Cena', 'story');
    p.graphs = [g.graph];
    p.variables = [{ id: 'n', name: 'pontos', type: 'number', default: 0, isMemory: false }];
    const start = g.node('start');
    const all = Array.from({ length: 30 }, () => g.node('setVariable', { varId: 'n', op: 'add', value: 1 }));
    for (const a of all) { g.link(start, a); for (const b of all) if (b !== a) g.link(a, b); }
    const t0 = performance.now();
    const r = advance(p, newRunState(p, { graphId: 'g', nodeId: start }), { kind: 'continue' });
    expect(performance.now() - t0).toBeLessThan(3000); // antes: ~30 s
    expect(r.state.blocker).toMatchObject({ kind: 'error', message: expect.stringContaining('ciclo sem fala') });
  });

  it('variável numérica nunca vira Infinity nem NaN', () => {
    const p = createDemoProject();
    const g = new GraphBuilder('g', 'Cena', 'story');
    p.graphs = [g.graph];
    p.variables = [{ id: 'n', name: 'pontos', type: 'number', default: 0, isMemory: false }];
    const start = g.node('start'), talk = g.node('dialogue');
    g.chain(start, g.node('setVariable', { varId: 'n', op: 'add', value: 1e308 }), g.node('setVariable', { varId: 'n', op: 'add', value: 1e308 }), talk);
    const state = newRunState(p, { graphId: 'g', nodeId: start });
    expect(advance(p, state, { kind: 'continue' }).state.vars.n).toBe(Number.MAX_VALUE);
    const old = { ...newRunState(p, { graphId: 'g', nodeId: start }), vars: { n: 'texto de um save antigo' } };
    expect(advance(p, old, { kind: 'continue' }).state.vars.n).toBe(Number.MAX_VALUE);
  });

  it('Fim e Novo jogo descartam os outros caminhos', () => {
    const { p, g, ref, start, run } = story();
    g.link(start, g.node('end'));
    g.link(start, g.node('dialogue'));
    expect(run().state).not.toHaveProperty('fronts');
    const sys = new GraphBuilder('sys', 'Sistema', 'system');
    p.graphs.push(sys.graph);
    const boot = sys.node('gameBoot');
    sys.link(boot, sys.node('settingsScreen'));
    sys.link(boot, sys.node('newGame', { target: ref(start) }));
    g.graph.edges.shift();
    const fresh = run(newRunState(p));
    expect(fresh.state.blocker?.kind).toBe('dialogue');
    expect(fresh.state).not.toHaveProperty('fronts');
  });
});
