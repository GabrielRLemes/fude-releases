import { expect, it } from 'vitest';
import { createEmptyProject, GraphBuilder } from './demo';
import { nodesOfType, startOf } from './graph';
import { advance, startGame } from './interpreter';
import { projectRefs } from './refs';
import { exploreRoutes, gameStart } from './routes';
import type { Project, RunState } from './types';
import { validateProject } from './validate';

const click = (p: Project, state: RunState, result: string) => advance(p, state, { kind: 'screen', result }).state;

it('o projeto novo abre as cinco ações, joga até o fim e volta ao menu sem fios extras', () => {
  const p = createEmptyProject('Caminho');
  expect(validateProject(p)).toEqual([]);
  const menu = startGame(p).state;
  const b = menu.blocker;
  if (b?.kind !== 'screen') throw Error('Falta o menu');
  expect(b).toMatchObject({ screen: 'mainMenu', data: { title: 'Caminho' } });
  expect(b.results).toHaveLength(5);
  const open = (i: number) => click(p, menu, b.results[i]!.id);
  for (const [i, screen] of ['continue', 'load', 'settings', 'quit'].entries()) {
    const action = open(i + 1);
    expect(action.blocker).toMatchObject({ kind: 'screen', ref: b.ref, screen, buttonId: b.results[i + 1]!.id });
    if (screen !== 'quit') expect(click(p, action, screen === 'continue' ? 'none' : 'back')).toEqual(menu);
  }
  menu.fronts = [startOf(p.graphs[0]!)!];
  menu.dialogueCount = 8;
  const story = open(0);
  expect(story).toMatchObject({ blocker: { kind: 'dialogue' }, dialogueCount: 1, route: { start: gameStart(p) } });
  expect(story).not.toHaveProperty('fronts');
  const end = advance(p, story, { kind: 'continue' }).state;
  expect(end.blocker?.kind).toBe('end');
  expect(advance(p, end, { kind: 'continue' }).state.blocker).toEqual(b);
  expect(exploreRoutes(p).step(Infinity).endings[0]?.status).toBe('found');
});

it('um fio manda mesmo com ação definida; botão antigo solto avisa e mantém o menu', () => {
  const p = createEmptyProject();
  const { graph, node } = nodesOfType(p, 'mainMenu')[0]!;
  node.data.buttons = [{ id: 'old', label: 'Antigo' }, { id: 'new', label: 'Novo', action: 'newGame' }];
  graph.nodes.push({ id: 'load', type: 'loadScreen', data: {}, position: { x: 0, y: 0 } });
  graph.edges.push({ id: 'wire', source: node.id, sourceHandle: 'out:new', target: 'load', targetHandle: 'in' });
  const menu = startGame(p).state;
  expect(click(p, menu, 'old')).toEqual(menu);
  expect(validateProject(p)).toMatchObject([{ severity: 'warning', message: expect.stringContaining('Antigo') }]);
  const load = click(p, menu, 'new');
  expect(load.blocker).toMatchObject({ screen: 'load' });
  expect(click(p, load, 'back')).toEqual(menu);
});

it('botão sem nome solto avisa pela posição, não pelo id interno', () => {
  const p = createEmptyProject();
  const { node } = nodesOfType(p, 'mainMenu')[0]!;
  node.data.buttons = [{ id: 'btn_x1', label: ' ' }];
  expect(validateProject(p)).toMatchObject([{ message: '"Menu principal": a saída não está ligada.' }]);
  node.data.buttons = [{ id: 'btn_x1', label: '' }, { id: 'btn_x2', label: '' }];
  expect(validateProject(p).map(i => i.message)).toEqual(['"Menu principal": saída 1 (sem nome) não está ligada.', '"Menu principal": saída 2 (sem nome) não está ligada.']);
});

it('respeita o capítulo escolhido e acusa destino inválido sem trocar de capítulo por conta própria', () => {
  const p = createEmptyProject();
  const second = new GraphBuilder('other', 'Segundo', 'story');
  second.chain(second.node('start'), second.node('end'));
  p.graphs.push(second.graph);
  const menu = nodesOfType(p, 'mainMenu')[0]!.node;
  menu.data.storyTarget = startOf(second.graph);
  expect(gameStart(p)).toEqual(menu.data.storyTarget);
  expect(projectRefs(p).some(r => r.kind === 'start' && r.ok)).toBe(true);
  const boot = startGame(p).state;
  if (boot.blocker?.kind !== 'screen') throw Error();
  const id = boot.blocker.results[0]!.id;
  expect(click(p, boot, id).blocker?.kind).toBe('end');
  menu.data.storyTarget = { graphId: 'other', nodeId: 'apagado' };
  expect(validateProject(p).some(i => i.severity === 'error' && i.ref?.nodeId === menu.id)).toBe(true);
  expect(click(p, boot, id).blocker?.kind).toBe('error');
  expect(gameStart(p)).toBeNull();
});

it('volta ao menu local, depois ao do projeto, depois ao início do jogo, descartando frentes', () => {
  const p = createEmptyProject();
  const sys = new GraphBuilder('sys', 'Sistema', 'system');
  p.graphs.push(sys.graph);
  const old = p.graphs[1]!;
  old.nodes = old.nodes.filter(n => n.type !== 'gameBoot');
  old.edges = [];
  const boot = sys.node('gameBoot');
  const screen = sys.node('settingsScreen');
  const local = sys.node('mainMenu');
  sys.link(boot, screen);
  const state = startGame(p).state;
  state.fronts = [startOf(p.graphs[0]!)!];
  const back = () => click(p, state, 'back');
  expect(back().cursor?.nodeId).toBe(local);
  expect(back().fronts).toBeUndefined();
  sys.graph.nodes = sys.graph.nodes.filter(n => n.id !== local);
  expect(back().cursor?.graphId).toBe(old.id);
  p.graphs = [sys.graph];
  expect(back().cursor?.nodeId).toBe(screen);
});

it('sem menu nem save, interrompe o retorno automático ao mesmo Continuar', () => {
  const p = createEmptyProject();
  const sys = new GraphBuilder('sys', 'Sistema', 'system');
  p.graphs = [sys.graph];
  sys.link(sys.node('gameBoot'), sys.node('continueGame'));
  const result = click(p, startGame(p).state, 'none');
  expect(result.blocker).toMatchObject({ kind: 'error', message: expect.stringContaining('Sem partida') });
});
