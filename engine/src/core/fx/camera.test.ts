import { expect, it } from 'vitest';
import { createDemoProject, GraphBuilder } from '../demo';
import { advance, frameOf, newRunState } from '../interpreter';
import { validateSaveAgainstProject } from '../saveValidation';
import { createRewindSystem } from '../systems';
import { DEFAULT_REWIND_CONFIG, SAVE_VERSION, type SaveRecord } from '../systems/api';
import type { RunState } from '../types';
import { validateProject } from '../validate';
import { makeFragment, parseFragment, placeFragment, serializeFragment } from '../../editor/clipboard';
import { clampCamera } from './camera';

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
  return { project, g, start, next, save, characterId: project.characters[0]!.id };
}

it.each([0.5, 1, 2])('mira o rosto na escala %s e limita o centro nas bordas', scale => {
  const { g, characterId, start, next } = story();
  g.chain(start, g.node('showCharacter', { characterId, x: 2, scale }), g.node('camera', { characterId, zoom: 4 }), g.node('end'));
  const camera = next().camera!;
  expect(camera.x).toBe(12.5);
  expect(camera.y).toBeCloseTo(Math.max(12.5, 100 - 0.82 * scale * 620 / 7.2));
});

it('limita zoom, ponto e duração e volta ao normal sem guardar movimento no save', () => {
  const { g, start, next, save } = story();
  expect(clampCamera(0, 100, 1)).toBeUndefined();
  g.chain(start, g.node('camera', { mode: 'point', x: 0, y: 100, zoom: 8, duration: 90, ease: 'future' }),
    g.node('dialogue'), g.node('camera', { mode: 'reset', duration: 0, waitMove: true }), g.node('end'));
  const first = next();
  expect(frameOf(first).motion?.tracks?.camera).toMatchObject({ duration: 60, keys: [{ t: 60, ease: 'smooth' }] });
  const restored = save(first).state;
  expect(frameOf(restored).motion).toBeUndefined();
  expect(frameOf(restored).camera).toEqual({ x: 12.5, y: 87.5, zoom: 4 });
  const reset = next(restored);
  expect(reset.blocker?.kind).toBe('end');
  expect(reset).not.toHaveProperty('camera');
  expect(frameOf(reset)).not.toHaveProperty('camera');
  expect(frameOf(reset).motion?.tracks?.camera).toMatchObject({ duration: 0, keys: [{ t: 0, ease: 'smooth' }] });
});

it('mira a pose no instante do node e mantém só o último movimento por alvo', () => {
  const { g, start, next, characterId } = story();
  const move = g.node('moveCharacter', { characterId, x: 90, duration: 2, ease: 'out' });
  g.chain(start, g.node('showCharacter', { characterId, quickFx: 'glow', expressionId: 'a' }), g.node('dialogue'),
    g.node('characterAction', { characterId }), g.node('camera', { mode: 'point' }),
    g.node('moveCharacter', { characterId, x: 40, y: 80, side: 'flip', changeScale: true, scale: 0.5 }),
    g.node('camera', { characterId, framing: 'custom', height: 0.4, duration: 3, ease: 'linear' }), move, g.node('dialogue'),
    g.node('expression', { characterId, expressionId: 'b' }), g.node('end'));
  const first = next();
  const second = next(first);
  expect(first.characters[0]?.effects).toHaveLength(1);
  expect(second.characters[0]).toEqual({ ...first.characters[0], x: 90, scale: 0.5, flip: true, source: { graphId: 'story', nodeId: move } });
  expect(second.camera?.x).toBe(40);
  expect(second.camera?.y).toBeCloseTo(80 - 0.4 * 0.5 * 620 / 7.2);
  const motion = frameOf(second).motion;
  expect(motion?.acting).toHaveLength(1);
  expect(motion?.entering).toEqual([]);
  expect(motion?.tracks?.actors?.[characterId]).toMatchObject({ duration: 2, from: { x: 50, scale: 1 }, keys: [{ t: 2, ease: 'out', scale: 0.5 }] });
  expect(motion?.tracks?.camera).toMatchObject({ duration: 3, from: { x: 50, y: 50, zoom: 1 }, keys: [{ t: 3, ease: 'linear' }] });
  const third = next(second);
  expect(third.camera).toEqual(second.camera);
  expect(third.characters[0]?.source.nodeId).toBe(move);
  expect(frameOf(third).motion).not.toHaveProperty('tracks');
});

it.each(['hideCharacter', 'showCharacter'])('%s descarta o movimento e a entrada já usa a pose final', type => {
  const { g, start, next, characterId } = story();
  g.chain(start, g.node('showCharacter', { characterId }), g.node('moveCharacter', { characterId, x: 7 }),
    g.node('dialogue'), g.node('moveCharacter', { characterId }), g.node(type, { characterId }), g.node('end'));
  const first = next();
  expect(first.characters[0]?.x).toBe(7);
  expect(frameOf(first).motion?.entering).toEqual([characterId]);
  expect(frameOf(first).motion).not.toHaveProperty('tracks');
  expect(frameOf(next(first)).motion).not.toHaveProperty('tracks');
});

it('valida esperas nas duas revisões e retoma pela saída', () => {
  const { project, g, start, next, save, characterId } = story();
  g.chain(start, g.node('showCharacter', { characterId }), g.node('camera', { characterId, waitMove: true }),
    g.node('moveCharacter', { characterId, waitMove: true }), g.node('end'));
  let state = next();
  for (const seconds of [0.8, 0.6]) {
    expect(state.blocker).toMatchObject({ kind: 'wait', seconds });
    const slot = save(state);
    for (const revision of [project.meta.revision, project.meta.revision - 1]) {
      slot.revision = revision;
      slot.state.camera = Object.assign({}, state.camera, { future: 1 });
      expect(validateSaveAgainstProject(slot, project)).toBeNull();
      for (const camera of [null, {}, { x: 0, y: 50, zoom: 2 }, { x: 50, y: NaN, zoom: 2 }, { x: 50, y: 50, zoom: 5 }]) {
        Object.assign(slot.state, { camera });
        expect(validateSaveAgainstProject(slot, project)).toContain('Câmera');
      }
    }
    state = next(save(state).state);
  }
  expect(state.blocker?.kind).toBe('end');
});

it('avisa sobre alvo ausente sem parar nem perder o enquadramento', () => {
  const { g, start, characterId, project } = story();
  g.chain(start, g.node('camera', { mode: 'point', characterId: 'antigo' }),
    g.node('camera', { characterId, waitMove: true }), g.node('moveCharacter', { characterId, waitMove: true }), g.node('end'));
  const result = advance(project, newRunState(project, { graphId: 'story', nodeId: start }), { kind: 'continue' });
  expect(result.events.filter(e => e.type === 'error')).toHaveLength(2);
  expect(result.state.blocker?.kind).toBe('end');
  expect(result.state.camera?.zoom).toBe(1.6);
  const missing = [g.node('camera'), g.node('moveCharacter')];
  g.node('camera', { mode: 'reset' });
  const errors = validateProject(project).filter(i => i.severity === 'error' && i.message.includes('personagem'));
  expect(errors.map(i => i.ref?.nodeId)).toEqual(missing);
});

it('novo jogo elimina a câmera e seu movimento', () => {
  const { g, start, next } = story();
  const target = g.node('start');
  g.chain(start, g.node('camera', { mode: 'point' }), g.node('newGame', { target: { graphId: 'story', nodeId: target } }));
  g.chain(target, g.node('end'));
  const state = next();
  expect(state).not.toHaveProperty('camera');
  expect(frameOf(state).motion).not.toHaveProperty('tracks');
});

it('Animar parte do Mostrar e a espera salva só o destino', () => {
  const { g, project, start, characterId, next, save } = story();
  const node = g.node('animate', { characterId, keys: [{ t: 2, angle: 45, opacity: 0.25 }], waitMove: true });
  g.chain(start, g.node('showCharacter', { characterId, x: 10 }), node, g.node('dialogue'),
    g.node('showCharacter', { characterId }), g.node('end'));
  const state = next();
  expect(frameOf(state).motion?.tracks?.actors?.[characterId]?.from).toEqual({ x: 10, y: 100, scale: 1, opacity: 1, angle: 0 });
  expect(state.blocker).toMatchObject({ kind: 'wait', seconds: 2 });
  const slot = save(state);
  expect(validateSaveAgainstProject(slot, project)).toBeNull();
  expect(frameOf(slot.state).motion).toBeUndefined();
  expect(slot.state.characters[0]).toMatchObject({ x: 10, angle: 45, opacity: 0.25, source: { nodeId: node } });
  for (const bad of [{ angle: NaN }, { angle: 721 }, { opacity: -1 }, { opacity: null }]) {
    const broken = save(state);
    Object.assign(broken.state.characters[0]!, bad);
    expect(validateSaveAgainstProject(broken, project)).toContain('Pose');
  }
  const line = next(slot.state);
  expect(line.blocker?.kind).toBe('dialogue');
  const reset = next(line);
  expect(reset.characters[0]).not.toHaveProperty('opacity');
  expect(reset.characters[0]).not.toHaveProperty('angle');
  const stack = createRewindSystem(DEFAULT_REWIND_CONFIG);
  stack.push(line, []);
  stack.push(reset, []);
  const restored = stack.rewind()!;
  expect(restored.characters).toEqual(state.characters);
  expect(frameOf(restored).motion).toBeUndefined();
});

it('troca de trilha conserva a primeira pose, e Voltar não repete o movimento', () => {
  const { g, characterId, start, next } = story();
  g.chain(start, g.node('showCharacter', { characterId, x: 12 }), g.node('dialogue'),
    g.node('moveCharacter', { characterId, x: 90 }),
    g.node('animate', { characterId, keys: [{ t: 1, opacity: 0.4 }] }),
    g.node('camera', { mode: 'point', zoom: 3 }),
    g.node('animate', { target: 'camera', keys: [{ t: 1, zoom: 2 }] }),
    g.node('dialogue'), g.node('animate', { characterId, keys: [{ t: 2, x: 100 }] }),
    g.node('moveCharacter', { characterId, x: 60 }), g.node('end'));
  const first = next();
  const second = next(first);
  const tracks = frameOf(second).motion?.tracks;
  expect(tracks?.actors?.[characterId]?.from.x).toBe(12);
  expect(second.characters[0]).toMatchObject({ x: 12, opacity: 0.4 });
  expect(tracks?.camera?.from.zoom).toBe(1);
  expect(second.camera?.zoom).toBe(2);
  const third = next(second);
  expect(frameOf(third).motion?.tracks?.actors?.[characterId]).toMatchObject({ from: { x: 12 }, keys: [{ x: 60 }] });
  const stack = createRewindSystem(DEFAULT_REWIND_CONFIG);
  stack.push(second, []);
  stack.push(third, []);
  const back = stack.rewind()!;
  expect(frameOf(back).motion).toBeUndefined();
  expect(back.characters).toEqual(second.characters);
});

it('avisa sobre chaves vazias ou ator ausente e não espera por cortes', () => {
  const { g, project, characterId, start } = story();
  const empty = g.node('animate', { target: 'camera', keys: [{ t: 2, scale: 2 }], waitMove: true });
  g.chain(start, empty, g.node('animate', { characterId, waitMove: true }),
    g.node('animate', { target: 'camera', keys: [{ t: 0, zoom: 2 }], waitMove: true }), g.node('end'));
  const result = advance(project, newRunState(project, { graphId: 'story', nodeId: start }), { kind: 'continue' });
  expect(result.events.filter(e => e.type === 'error')).toHaveLength(1);
  expect(result.state.blocker?.kind).toBe('end');
  expect(result.state.camera?.zoom).toBe(2);
  const issues = validateProject(project);
  expect(issues.some(i => i.ref?.nodeId === empty && i.message.includes('chaves'))).toBe(true);
  expect(issues.some(i => i.message.includes('personagem'))).toBe(false);
});

it.each([['light', { color: '#ff0' }], ['mask', { left: 5 }], ['background', { zoom: 0.7 }], ['particles', { speed: 2 }]])(
  'colar valida as chaves do alvo %s', (target, pose) => {
    const { g, project } = story();
    const key = { id: 'k1', t: 1, ease: 'smooth', ...pose };
    const node = g.node('animate', { target, keys: [key] });
    const f = makeFragment(project, g.graph.id, [node], []);
    expect(parseFragment(serializeFragment(f))?.nodes[0]?.data.keys).toEqual([key]);
    f.nodes[0]!.data.keys = [{ ...key, scale: 2 }];
    expect(parseFragment(serializeFragment(f))).toBeNull();
  });

it('cola cópia independente com ids locais e recusa chaves malformadas', () => {
  const { g, project, characterId } = story();
  const node = g.node('animate', { characterId });
  const f = makeFragment(project, g.graph.id, [node], []);
  const parsed = parseFragment(serializeFragment(f))!;
  const [copy] = placeFragment(project, g.graph.id, parsed).nodes;
  expect(copy?.id).not.toBe(node);
  expect(copy?.data.keys).toEqual(f.nodes[0]?.data.keys);
  expect(copy?.data.keys).not.toBe(parsed.nodes[0]?.data.keys);
  const key = { id: 'k1', t: 1, ease: 'smooth', x: 20 };
  for (const keys of [null, {}, [key, key], [{ ...key, x: '20' }], [{ ...key, ease: 'bad' }]]) {
    f.nodes[0]!.data.keys = keys;
    expect(parseFragment(serializeFragment(f))).toBeNull();
  }
});
