import { expect, it } from 'vitest';
import { createDemoProject, GraphBuilder } from '../demo';
import { advance, frameOf, newRunState } from '../interpreter';
import { validateSaveAgainstProject } from '../saveValidation';
import { SAVE_VERSION, type SaveRecord } from '../systems/api';
import type { RunState } from '../types';
import { validateProject } from '../validate';
import { stateAtNode } from '../replay';
import { walkChapter } from '../walk';
import { particleClock, travelAt, advanceTravel, PARTICLE_PRESETS, particleAt, particleCount, stageParticles } from './particles';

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

it('Animar guarda o destino ao pular, preserva o emissor e aceita saves sem os campos novos', () => {
  const { g, project, start, next, save } = story();
  const weather = g.node('particles');
  const light = g.node('light', { x: 17, color: '#000' });
  const mask = g.node('sceneMask', { size: 9 });
  const animate = (target: string, pose: object, waitMove = false) =>
    g.node('animate', { target, keys: [{ t: 2, ease: 'linear', ...pose }], waitMove });
  g.chain(start, weather, light, mask, g.node('background'), g.node('dialogue'),
    animate('light', { x: 83, color: '#fff' }), animate('particles', { speed: 2, wind: -1, opacity: 0.3 }),
    animate('mask', { bottom: 4, left: 20, opacity: 0.4 }), animate('background', { angle: 90, zoom: 2, opacity: 0.5 }, true),
    g.node('dialogue'), g.node('background'), g.node('end'));
  const old = save(next());
  expect(old.state.particles).not.toHaveProperty('opacity');
  expect(old.state.mask).not.toHaveProperty('top');
  expect(validateSaveAgainstProject(old, project)).toBeNull();
  const waiting = next(old.state);
  expect(waiting.blocker).toMatchObject({ kind: 'wait', seconds: 2 });
  expect(frameOf(waiting).motion?.tracks?.light?.from).toMatchObject({ x: 17, color: '#000' });
  const slot = save(waiting);
  expect(validateSaveAgainstProject(slot, project)).toBeNull();
  const skipped = next(waiting);
  expect(skipped.background).toMatchObject({ angle: 90, zoom: 2, opacity: 0.5 });
  expect(skipped.light).toMatchObject({ source: { nodeId: light }, x: 83, color: '#fff' });
  expect(skipped.particles).toMatchObject({ source: { nodeId: weather }, speed: 2, wind: -1, opacity: 0.3, seed: old.state.particles!.seed });
  expect(skipped.mask).toMatchObject({ source: { nodeId: mask }, bottom: 4, left: 20, strength: 0.4 });
  expect(skipped.mask).not.toHaveProperty('top');
  expect(next(skipped).background).not.toHaveProperty('zoom');
  slot.state.background!.zoom = 100;
  expect(validateSaveAgainstProject(slot, project)).toMatch(/Fundo/);
});

it('alvo ausente avisa sem criar espera', () => {
  const { g, project, start } = story();
  g.chain(start, g.node('animate', { target: 'light', waitMove: true, keys: [{ t: 2, intensity: 1 }] }), g.node('end'));
  const result = advance(project, newRunState(project, { graphId: 'story', nodeId: start }), { kind: 'continue' });
  expect(result.state.blocker?.kind).toBe('end');
  expect(result.events).toContainEqual(expect.objectContaining({ type: 'error', message: expect.stringContaining('luz') }));
});

it('a trajetória com vento e velocidade animados independe da taxa de quadros', () => {
  const p = stageParticles({ kind: 'rain' }, source)!;
  const sample = (s: number) => ({ speed: 1 + s / 2, wind: 1 - s });
  function draw(fps: number) {
    const clock = particleClock();
    for (let i = 0; i < 2 * fps; i++) travelAt(clock, i / fps, p, sample);
    return travelAt(clock, 2, p, sample);
  }
  expect(draw(30)).toEqual(draw(144));
  expect(draw(60).time).toBeCloseTo(3);
  expect(draw(60).wind).toBeCloseTo(-1 / 3);
});

it('a troca de vento e velocidade preserva a posição e o percurso integrado', () => {
  const p = stageParticles({ kind: 'image', assetId: 'flor', speed: 1, wind: 1, spin: 45, direction: 15, sway: 2 }, source)!;
  const q = { ...p, speed: 2, wind: -1 };
  const a = spot(), b = spot();
  const travel = { time: 0, wind: 0 };
  advanceTravel(travel, 3, p);
  particleAt(p, 7, 3, a, travel);
  particleAt(q, 7, 3, b, travel);
  expect(a).toEqual(b);
  advanceTravel(travel, 1, q);
  expect(travel).toEqual({ time: 5, wind: 1 });
  particleAt(q, 7, 4, a, travel);
  particleAt(q, 7, 4, b, { time: 5, wind: 1 });
  expect(a).toEqual(b);
});

const source = { graphId: 'story', nodeId: 'weather' };
const spot = () => ({ x: 0, y: 0, size: 0, angle: 0, alpha: 0, tail: 0 });

it.each(Object.entries(PARTICLE_PRESETS))('%s respeita o limite e repete o quadro em qualquer ordem', (kind, preset) => {
  const p = stageParticles({ kind, density: 1, size: 2, speed: 3 }, source)!;
  expect(particleCount(p)).toBe(preset.max);
  expect(particleCount({ ...p, density: 0.05 })).toBeGreaterThanOrEqual(1);
  const a = spot(), b = spot();
  for (let i = 0; i < preset.max; i++) {
    particleAt(p, i, 39.2, a);
    particleAt(p, i + 1, 50, b);
    particleAt(p, i, 39.2, b);
    expect(b).toEqual(a);
    const margin = kind === 'rain' ? 100 : 48; // o traco da chuva mede ate 96
    expect(a.x >= -margin && a.x < 1280 + margin && a.y >= -margin && a.y < 720 + margin).toBe(true);
    expect(a.tail).toBeLessThan(margin);
    expect(a.alpha >= 0 && a.alpha <= 1 && a.size > 0).toBe(true);
    expect(a.tail > 0).toBe(kind === 'rain');
  }
  particleAt({ ...p, seed: p.seed + 1 }, preset.max - 1, 39.2, b);
  expect(b).not.toEqual(a);
});

it.each([-1, 1])('chuva com vento %i cruza as duas bordas fora do quadro', wind => {
  const p = stageParticles({ kind: 'rain', wind, size: 2 }, source)!;
  const a = spot(), b = spot();
  let horizontal = false, vertical = false;
  particleAt(p, 1, 0, a);
  for (let i = 1; i <= 1200; i++) {
    particleAt(p, 1, i / 100, b);
    if ((b.x - a.x) * wind < 0) {
      horizontal = true;
      expect(Math.min(a.x, b.x)).toBeLessThan(-38);
      expect(Math.max(a.x, b.x)).toBeGreaterThan(1318);
    } else if ((b.x - a.x) * wind <= 0 || Math.abs(b.x - a.x) > 4) throw Error('vento');
    if (b.y < a.y) {
      vertical = true;
      expect(a.y).toBeGreaterThan(758);
      expect(b.y).toBeLessThan(-38);
    } else if (b.y - a.y > 7) throw Error('salto');
    Object.assign(a, b);
  }
  expect(horizontal && vertical).toBe(true);
});

it('limita campos e ignora tipos desconhecidos sem apagar o efeito atual', () => {
  const { g, project, start, next } = story();
  const rain = g.node('particles', { density: 0, speed: 9, size: 3, wind: -5, color: 'url(x)', duration: 90 });
  const invalid = g.node('particles', { kind: 'constructor' });
  const light = g.node('light', { x: -1, y: 101, intensity: Infinity, size: 0, duration: -1 });
  g.chain(start, rain, invalid, light, g.node('light', { kind: 'future' }), g.node('end'));
  const state = next();
  expect(state.particles).toMatchObject({ density: 0.05, speed: 3, size: 2, wind: -1, duration: 60, color: PARTICLE_PRESETS.rain.color });
  expect(state.light).toMatchObject({ x: 0, y: 100, intensity: 0.6, size: 10, duration: 0 });
  const issues = validateProject(project);
  for (const id of [rain, invalid, light]) expect(issues.some(i => i.ref?.nodeId === id && i.severity === 'warning')).toBe(true);
});

it('troca só o efeito visível, para com a duração pedida e respeita a mudança de cena', () => {
  const { g, project, start, next, save } = story();
  const gust = g.node('particles', { wind: -1, duration: 2 });
  g.chain(start, g.node('particles'), g.node('light', { untilScene: false }), g.node('dialogue'),
    gust, g.node('dialogue'), g.node('scene'), g.node('dialogue'),
    g.node('light', { kind: 'rays', duration: 3 }), g.node('dialogue'),
    g.node('light', { kind: 'stop', duration: 4 }), g.node('end'));
  const first = next();
  expect(frameOf(first).motion?.particles).toEqual({ entering: true });
  const second = next(first);
  expect(frameOf(second).motion?.particles).toEqual({ entering: true, out: { ...first.particles, duration: 2 } });
  expect(stateAtNode(project, { graphId: 'story', nodeId: gust }).after.particles).toEqual(second.particles);
  expect(walkChapter(project, 'story').shots[1]?.frame.particles).toEqual(second.particles);
  const third = next(save(second).state);
  expect(third.light).toEqual(first.light);
  expect(third).not.toHaveProperty('particles');
  expect(frameOf(third).motion?.particles).toEqual({ entering: false, out: second.particles });
  expect(third.blocker?.kind).toBe('wait');
  const fourth = next(next(third));
  expect(frameOf(fourth).motion?.light).toEqual({ entering: true, out: { ...first.light, duration: 3 } });
  const last = next(fourth);
  expect(frameOf(last).motion?.light).toEqual({ entering: false, out: { ...fourth.light, duration: 4 } });
  expect(last).not.toHaveProperty('light');
});

it('descarta efeitos intermediários e limpa até os persistentes em novo jogo', () => {
  const { g, start, next } = story();
  const target = g.node('start');
  g.chain(target, g.node('end'));
  g.chain(start, g.node('particles', { kind: 'stop' }), g.node('light'), g.node('scene', { enterFx: 'none' }),
    g.node('particles'), g.node('particles', { kind: 'stop' }), g.node('dialogue'),
    g.node('particles', { untilScene: false }), g.node('light'), g.node('dialogue'),
    g.node('particles', { kind: 'snow' }), g.node('particles', { kind: 'dust' }), g.node('scene', { enterFx: 'none' }),
    g.node('dialogue'), g.node('particles'), g.node('light'), g.node('newGame', { target: { graphId: 'story', nodeId: target } }));
  const first = next();
  expect(frameOf(first).motion).toEqual({ entering: [], exiting: [] });
  const second = next(first);
  const third = next(second);
  expect(frameOf(third).motion?.particles).toEqual({ entering: false, out: second.particles });
  expect(frameOf(third).motion?.light).toEqual({ entering: false, out: second.light });
  const last = next(third);
  expect(last.blocker?.kind).toBe('end');
  expect(frameOf(last).motion?.reset).toBe(true);
  for (const key of ['particles', 'light']) {
    expect(last).not.toHaveProperty(key);
    expect(frameOf(last).motion).not.toHaveProperty(key);
  }
});

it('nova partida sem pausa não herda entradas, saídas nem movimentos do mesmo avanço', () => {
  const { project, g, start, next } = story();
  const characterId = project.characters[0]!.id;
  const fade = { kind: 'fade', duration: 15 };
  const target = g.node('start');
  g.chain(target, g.node('showCharacter', { characterId, transition: fade }), g.node('dialogue'));
  g.chain(start, g.node('background', { transition: fade }), g.node('showCharacter', { characterId }), g.node('showText'), g.node('dialogue'),
    g.node('characterAction', { characterId }), g.node('hideCharacter', { characterId, transition: fade }), g.node('hideText'), g.node('background', { transition: fade }),
    g.node('colorLook'), g.node('particles'), g.node('light'), g.node('camera', { mode: 'point' }),
    g.node('newGame', { target: { graphId: 'story', nodeId: target } }));
  expect(frameOf(next(next())).motion).toEqual({ entering: [characterId], exiting: [], reset: true });
});

it('preserva o quadro e o slot v1 sem clima', () => {
  const { g, project, start, next, save } = story();
  g.chain(start, g.node('dialogue'), g.node('end'));
  const state = next();
  const slot = save(state);
  expect(validateSaveAgainstProject(slot, project)).toBeNull();
  expect(frameOf(slot.state)).toStrictEqual({ background: null, characters: [], music: null, blocker: state.blocker });
  expect(slot.state).not.toHaveProperty('particles');
  expect(slot.state).not.toHaveProperty('light');
});

it.each([0, 1])('valida o save com diferença de revisão %i', delta => {
  const { g, project, start, next, save } = story();
  g.chain(start, g.node('particles'), g.node('light'), g.node('dialogue'), g.node('end'));
  const slot = save(next());
  slot.revision += delta;
  const { particles, light } = slot.state;
  Object.assign(particles!, { future: true });
  expect(validateSaveAgainstProject(slot, project)).toBeNull();
  expect(frameOf(slot.state).motion).toBeUndefined();
  for (const patch of [{ kind: 'stop' }, { seed: -1 }, { color: '' }, { density: 3 }, { behind: 1 },
    { duration: NaN }, { source: light!.source }, { source: null }]) {
    slot.state.particles = Object.assign({}, particles!, patch);
    expect(validateSaveAgainstProject(slot, project)).toBeTruthy();
  }
  slot.state.particles = particles;
  for (const patch of [{ kind: 'future' }, { intensity: 2 }, { x: -1 }, { untilScene: undefined },
    { source }, { source: particles!.source }, { color: 'red' }]) {
    slot.state.light = Object.assign({}, light!, patch);
    expect(validateSaveAgainstProject(slot, project)).toBeTruthy();
  }
});
