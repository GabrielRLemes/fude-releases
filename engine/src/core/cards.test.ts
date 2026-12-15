import { expect, it } from 'vitest';
import { assetUses, frameImages, upcomingImages } from './assets';
import { cardOf, validCard } from './cards';
import { getDef } from './catalog';
import { createDemoProject, GraphBuilder } from './demo';
import { advance, frameOf, newRunState } from './interpreter';
import { stateAtNode } from './replay';
import { validateSaveAgainstProject } from './saveValidation';
import { DEFAULT_PROGRESS_CONFIG, DEFAULT_REWIND_CONFIG, SAVE_VERSION, type SaveRecord } from './systems/api';
import { createMemoryStorage, createProgressSystem, createRewindSystem } from './systems/index';
import { refKey, type RunState } from './types';
import { validateProject } from './validate';
import { walkChapter } from './walk';

function story() {
  const project = createDemoProject();
  const g = new GraphBuilder('a', 'Um dia', 'story');
  project.graphs = [g.graph];
  const start = g.node('start');
  const ref = (nodeId: string) => ({ graphId: 'a', nodeId });
  const initial = newRunState(project, ref(start));
  const next = (state = initial) => advance(project, state, { kind: 'continue' });
  const save = (state: RunState, delta = 0): SaveRecord => ({
    saveVersion: SAVE_VERSION, projectId: project.meta.projectId, revision: project.meta.revision + delta,
    meta: { slotId: 'm1', kind: 'manual', savedAt: new Date(0).toISOString(), sceneName: null, progress: 0, lastLine: '' },
    state: JSON.parse(JSON.stringify(state)),
  });
  return { project, g, start, ref, initial, next, save };
}

it('resolve capítulo só no cartão e dá prioridade à variável do autor', () => {
  const { project, g, start, next } = story();
  g.chain(start, g.node('titleCard'), g.node('dialogue', { text: '{capitulo}' }));
  const first = next();
  expect(first.state).toMatchObject({ dialogueCount: 0, log: [], blocker: { kind: 'wait', seconds: 3,
    card: { title: 'Um dia', layout: 'full', back: 'color', backColor: '#0b0d14', textColor: '#ffffff', enter: 'fade', fade: 0.6 } } });
  expect(next(first.state).state.blocker).toMatchObject({ text: '{capitulo}' });
  project.variables.push({ id: 'x', type: 'string', name: 'capitulo', default: 'Meu título', isMemory: false });
  expect(next().state.blocker).toMatchObject({ card: { title: 'Meu título' } });
});

it('preserva o fim antigo e o slot sem cartão', () => {
  const { project, g, start, next, save } = story();
  g.chain(start, g.node('end'));
  g.graph.nodes[1]!.data = { name: 'Casa' };
  const { state, events } = next();
  expect(events).toMatchObject([{ type: 'endingReached', name: 'Casa' }]);
  expect(state.blocker).toMatchObject({ kind: 'end', endingName: 'Casa',
    card: { title: 'FIM', subtitle: 'Casa', back: 'scene', backColor: '#000000', dim: 0.7, enter: 'none' } });
  expect(getDef('end')!.defaults().enter).toBe('fade');
  expect(validateSaveAgainstProject(save(state), project)).toBeNull();
  if (state.blocker?.kind === 'end') delete state.blocker.card;
  for (const delta of [0, 1]) expect(validateSaveAgainstProject(save(state, delta), project)).toBeNull();
});

it('troca páginas sem reexecutar o node e mantém movimento fora do save', () => {
  const { project, g, start, ref, next, save } = story();
  const pages = [{ id: '1', title: 'Arte', text: 'Ana' }, { id: '2', title: 'Som', text: 'Bia' }];
  const credits = g.node('credits', { pages });
  const end = g.node('end', { name: 'Casa', text: 'Até logo' });
  g.chain(start, credits, end);
  const a = next();
  expect(a.events).toEqual([{ type: 'cardShown', ref: ref(credits) }]);
  expect(frameOf(a.state).motion?.card).toEqual({ enter: true, same: false });
  const restored = save(a.state).state;
  expect(frameOf(restored).motion).toBeUndefined();
  expect(JSON.stringify(frameOf(a.state))).not.toContain('"motion"');
  const b = next(restored);
  expect(b).toMatchObject({ steps: 0, path: [], events: [], state: { blocker: {
    seconds: 4, card: { title: 'Som', page: { index: 1, total: 2 } } } } });
  expect(frameOf(b.state).motion?.card).toMatchObject({ enter: true, same: true, out: { title: 'Arte' } });
  expect(frameOf(next(b.state).state).motion?.card).toMatchObject({ enter: true, same: false, out: { title: 'Som' } });
  expect(walkChapter(project, 'a').shots.map(s => s.text)).toEqual(['Arte · Ana', 'Som · Bia', 'FIM · Casa · Até logo']);
  expect(stateAtNode(project, ref(end), { budget: 3 }).mode).toBe('replay');
  pages.pop();
  expect(validateSaveAgainstProject(save(b.state, 1), project)).toBeNull();
  expect(next(b.state).state.blocker?.kind).toBe('end');
  expect(next(a.state).state.blocker?.kind).toBe('end');
  pages.pop();
  expect(next().events.map(e => e.type)).toEqual(['endingReached']);
  expect(validateProject(project).some(i => i.message.includes('sem páginas'))).toBe(true);
});

it.each([0, 1])('valida cartão e ref na revisão +%i', delta => {
  const { project, g, start, next, save, ref } = story();
  g.chain(start, g.node('credits'));
  const slot = save(next().state, delta);
  const b = slot.state.blocker;
  if (b?.kind !== 'wait' || !b.card) throw Error();
  const card = b.card;
  Object.assign(card, { future: true });
  expect(validateSaveAgainstProject(slot, project)).toBeNull();
  for (const bad of [{ page: undefined }, { page: { index: 1, total: 1 } }, { backColor: 'red' }, { fade: Infinity },
    { dim: -1 }, { enter: 'x' }, { title: null }, { manual: 1 }, { layout: 'x' }, { indicator: 'x' }]) {
    Object.assign(b, { card: { ...card, ...bad } });
    expect(validateSaveAgainstProject(slot, project)).toBeTruthy();
  }
  b.card = card;
  b.ref = ref(start);
  expect(validateSaveAgainstProject(slot, project)).toBeTruthy();
});

it('normaliza opções, ignora imagem oculta e antecipa a imagem ativa', () => {
  const { project, g, start, initial, next } = story();
  project.assets.push({ id: 'art', file: 'art.jpg', name: 'Arte', kind: 'image' });
  const image = { back: 'image', bgAssetId: 'art' };
  g.chain(start, g.node('titleCard', { ...image, title: ' ', layout: 'band', corner: '?', backColor: 'red' }),
    g.node('passage', { ...image, manual: true, enter: '?', indicator: '?', textColor: false }), g.node('dialogue'));
  expect(validateProject(project).some(i => i.message.includes('sem texto'))).toBe(true);
  const title = cardOf(g.graph, g.graph.nodes[1]!);
  expect(title).toMatchObject({ assetId: null, corner: 'topLeft', backColor: '#0b0d14' });
  expect(assetUses(project).filter(u => u.assetId === 'art')).toHaveLength(2);
  expect(upcomingImages(project, initial, 1)).toEqual([]);
  expect(upcomingImages(project, initial)).toEqual(['art']);
  const a = next().state;
  const b = next(a).state;
  expect(frameImages(project, b)).toEqual(['art']);
  expect(b.blocker).toMatchObject({ seconds: 3, card: { manual: true, enter: 'fade', indicator: 'dots', textColor: '#ffffff' } });
  expect(b.blocker?.kind === 'wait' && validCard(b.blocker.card)).toBe(true);
  expect(frameOf(next(b).state).motion?.card).toMatchObject({ enter: false, same: false, out: { kind: 'passage' } });
  project.assets = [];
  expect(frameImages(project, b)).toEqual([]);
});

it('volta ao cartão, pula espera comum e registra visto sem aumentar a porcentagem', () => {
  const { g, start, next, ref } = story();
  const card = g.node('passage'), line = g.node('dialogue');
  g.chain(start, card, g.node('wait'), line);
  const a = next(), b = next(a.state), c = next(b.state);
  const history = createRewindSystem(DEFAULT_REWIND_CONFIG);
  for (const r of [a, b, c]) history.push(r.state, r.events);
  expect(history.rewind()).toEqual(a.state);
  const progress = createProgressSystem({ storage: createMemoryStorage(), projectId: 'a', config: DEFAULT_PROGRESS_CONFIG });
  progress.onAdvance(a.events);
  expect(progress.profile().seenDialogues).toEqual([refKey(ref(card))]);
  expect(progress.percent([refKey(ref(line))])).toBe(0);
});
