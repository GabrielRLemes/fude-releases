import { expect, it } from 'vitest';
import { createDemoProject, GraphBuilder } from '../demo';
import { advance, frameOf, newRunState } from '../interpreter';
import { validateSaveAgainstProject } from '../saveValidation';
import { DEFAULT_REWIND_CONFIG, SAVE_VERSION, type SaveRecord } from '../systems/api';
import { createRewindSystem } from '../systems/rewind';
import type { RunState } from '../types';
import { validateProject } from '../validate';
import { normalizeLook } from './look';

function story() {
  const project = createDemoProject();
  const g = new GraphBuilder('story', 'Cena', 'story');
  project.graphs = [g.graph];
  const start = g.node('start');
  const next = (state = newRunState(project, { graphId: 'story', nodeId: start })) =>
    advance(project, state, { kind: 'continue' }).state;
  const save = (state: RunState): SaveRecord => ({
    saveVersion: SAVE_VERSION, projectId: project.meta.projectId, revision: project.meta.revision,
    meta: { slotId: 'm1', kind: 'manual', savedAt: new Date(0).toISOString(), sceneName: null, progress: 0, lastLine: '' },
    state: JSON.parse(JSON.stringify(state)),
  });
  return { project, g, start, next, save };
}

it.each(['wipe', 'push', 'iris', 'zoom', 'blur', 'color'])('espera %s uma vez e retoma pela saída', kind => {
  const { project, g, start, next, save } = story();
  const transition = { kind, duration: 1.2, side: 'top', color: '#AbC' };
  const bg = g.node('background', { transition, waitTransition: true });
  g.chain(start, g.node('background'), bg,
    g.node('showCharacter', { characterId: project.characters[0]!.id, transition }), g.node('end'));
  const state = next();
  expect(state.blocker).toStrictEqual({ kind: 'wait', seconds: 1.2, ref: { graphId: 'story', nodeId: bg } });
  expect(state.background?.transition).toStrictEqual({
    kind, duration: 1.2, ...(['wipe', 'push'].includes(kind) && { side: 'top' }), ...(kind === 'color' && { color: '#AbC' }),
  });
  const slot = save(state);
  slot.revision--;
  expect(validateSaveAgainstProject(slot, project)).toBeNull();
  const resumed = next(slot.state);
  expect(resumed.blocker?.kind).toBe('end');
  expect(resumed.characters[0]?.enter).toStrictEqual({ kind: 'none', duration: 1.2 });
  expect(frameOf(resumed).motion).not.toHaveProperty('background');
  expect(state).not.toHaveProperty('look');
  expect(frameOf(state)).not.toHaveProperty('look');
  expect(frameOf(state).motion).not.toHaveProperty('look');
});

it('o primeiro fundo tambem espera: a transicao dele aparece sobre o preto', () => {
  const { g, start, next } = story();
  g.chain(start, g.node('background', { waitTransition: true, transition: { kind: 'fade', duration: 0.7 } }), g.node('end'));
  expect(next().blocker).toMatchObject({ kind: 'wait', seconds: 0.7 });
});

it('ignora transições desconhecidas e duração zero, substitui cor inválida', () => {
  const { project, g, start, next } = story();
  const bg = (kind: string, duration: number) =>
    g.node('background', { waitTransition: true, transition: { kind, duration, color: 'url(x)' } });
  g.chain(start, bg('slide', 0), bg('future', 1), bg('color', 0), g.node('end'));
  const state = next();
  expect(state.blocker?.kind).toBe('end');
  expect(state.background?.transition).toStrictEqual({ kind: 'color', duration: 0, color: '#000000' });
  expect(validateProject(project)).toContainEqual(expect.objectContaining({
    severity: 'warning', message: expect.stringContaining('transição desconhecida'),
  }));
});

it('preserva vagas entre capítulos, salva valores, volta sem fade e limpa por vaga', () => {
  const { g, start, next, save, project } = story();
  const chapter = new GraphBuilder('chapter', 'Outra', 'story');
  project.graphs.push(chapter.graph);
  const scene = chapter.node('scene', { enterFx: 'none', bgAssetId: 'outro' });
  g.chain(start, g.node('colorLook', { preset: 'night', fade: 1 }),
    g.node('colorLook', { preset: 'mono', fade: 0 }),
    g.node('colorLook', { preset: 'blur', target: 'background', fade: 2 }), g.node('dialogue'),
    g.node('jump', { target: { graphId: 'chapter', nodeId: scene } }));
  chapter.chain(scene, chapter.node('background'), chapter.node('colorLook', { preset: 'future' }),
    chapter.node('dialogue'), chapter.node('colorLook', { preset: 'normal' }), chapter.node('dialogue'),
    chapter.node('colorLook', { preset: 'normal', target: 'background' }), chapter.node('end'));
  const first = next();
  expect(first.look).toMatchObject({ world: { saturation: 0 }, background: { blur: 6 } });
  expect(frameOf(first).motion?.look).toEqual({ world: 0, background: 2 });
  const slot = save(first);
  expect(validateSaveAgainstProject(slot, project)).toBeNull();
  expect(frameOf(slot.state).motion).toBeUndefined();
  expect(frameOf(slot.state).look).toEqual(first.look);
  const second = next(slot.state);
  expect(second.look).toEqual(first.look);
  expect(frameOf(second).motion).not.toHaveProperty('look');
  expect(validateProject(project)).toContainEqual(expect.objectContaining({
    severity: 'warning', message: expect.stringContaining('Clima de cor desconhecido'),
  }));
  const third = next(second);
  expect(third.look).toStrictEqual({ background: first.look!.background });
  expect(second.look).toEqual(first.look);
  expect(next(third)).not.toHaveProperty('look');
  const history = createRewindSystem(DEFAULT_REWIND_CONFIG);
  history.push(first, []);
  history.push(third, []);
  const back = frameOf(history.rewind()!);
  expect(back.look).toEqual(first.look);
  expect(back.motion).toBeUndefined();
  for (const look of [null, [], {}, { world: {} }, { world: { ...first.look!.world, tint: 'red' } },
    { world: { ...first.look!.world, saturation: 3 } }]) {
    Object.assign(slot.state, { look });
    expect(validateSaveAgainstProject(slot, project)).toMatch(/Clima/);
  }
});

it('novo jogo remove o clima e o fade do trecho', () => {
  const { g, start, next } = story();
  const target = g.node('start');
  g.chain(start, g.node('colorLook'), g.node('newGame', { target: { graphId: 'story', nodeId: target } }));
  g.chain(target, g.node('end'));
  const state = next();
  expect(state.blocker?.kind).toBe('end');
  expect(state).not.toHaveProperty('look');
  expect(frameOf(state).motion).not.toHaveProperty('look');
});

it('mistura, limita e limpa o neutro mesmo com tinta sem intensidade', () => {
  expect(normalizeLook({ preset: 'mono', intensity: 0.25 }).value?.saturation).toBe(0.75);
  expect(normalizeLook({ preset: 'night', intensity: 0 }).value).toBeNull();
  expect(normalizeLook({ preset: 'custom', tint: '#abc' }).value).toBeNull();
  expect(normalizeLook({ preset: 'custom', intensity: 0, tint: 'url(x)', blur: 22, brightness: -1, fade: -1 }))
    .toMatchObject({ target: 'world', value: { tint: '#ffffff', brightness: 0.2, blur: 20 }, fade: 0 });
});
