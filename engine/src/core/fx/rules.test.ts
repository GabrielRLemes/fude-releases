import { expect, it } from 'vitest';
import { assetIssues, assetUses, frameImages, upcomingImages } from '../assets';
import { createDemoProject, GraphBuilder } from '../demo';
import { advance, frameOf, newRunState, transitionOf } from '../interpreter';
import { validateSaveAgainstProject } from '../saveValidation';
import { SAVE_VERSION, type SaveRecord } from '../systems/api';
import type { RulePattern, RunState } from '../types';
import { validateProject } from '../validate';
import { normalizeEffect, normalizeQuickEffect } from './registry';
import { RULE_H, RULE_PATTERNS, RULE_W, ruleAlpha, ruleTable, stageMask, tableFromPixels } from './rules';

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

it.each(Object.keys(RULE_PATTERNS) as RulePattern[])('%s cobre todos os tons e revela sem recuar', pattern => {
  const table = ruleTable(pattern);
  expect(table.length).toBe(RULE_W * RULE_H);
  expect(new Set(table).size).toBe(256);
  const out = new Uint8ClampedArray(table.length * 4).fill(42);
  for (const soft of [0, 1]) for (const invert of [false, true]) {
    let previous = -1;
    for (let step = 0; step <= 20; step++) {
      ruleAlpha(table, step / 20, soft, invert, out);
      let area = 0;
      for (let j = 3; j < out.length; j += 4) area += out[j]!;
      expect(area).toBeGreaterThan(previous);
      if (!step) expect(area).toBe(0);
      if (step === 20) expect(area).toBe(table.length * 255);
      previous = area;
    }
  }
  expect(out.every((v, i) => i % 4 === 3 || v === 42)).toBe(true);
});

it('estica a luminância, deixa transparência por último e inverte a ordem', () => {
  const pixels = (...rgba: number[]) => [...tableFromPixels(new Uint8ClampedArray(rgba))];
  expect(pixels(40, 40, 40, 255, 60, 60, 60, 255)).toEqual([0, 255]);
  expect(pixels(40, 40, 40, 255, 40, 40, 40, 255)).toEqual([0, 0]);
  expect(pixels(0, 0, 0, 0, 255, 255, 255, 0)).toEqual([0, 0]);
  expect(pixels(0, 0, 0, 0, 255, 255, 255, 255)).toEqual([255, 0]);
  const out = new Uint8ClampedArray(8);
  for (const invert of [false, true]) {
    ruleAlpha(new Uint8Array([0, 255]), 0.5, 0, invert, out);
    expect([out[3], out[7]]).toEqual(invert ? [0, 255] : [255, 0]);
  }
});

it('normaliza valores inválidos, restringe desenho ao fundo e contorno ao node', () => {
  const raw = { kind: 'rule', duration: 2, rule: 'constructor', invert: 1, soft: Infinity };
  expect(transitionOf(raw)).toEqual({ kind: 'rule', duration: 2, rule: 'diagonal', invert: false, soft: 0.2 });
  expect(transitionOf(raw, true)).toEqual({ kind: 'fade', duration: 2 });
  expect(transitionOf({ ...raw, kind: 'fade' })).toEqual({ kind: 'fade', duration: 2 });
  expect(normalizeQuickEffect({ quickFx: 'outline' })).toBeNull();
  expect(normalizeEffect({ kind: 'outline', intensity: 2, speed: 3, color: 'url(x)' }))
    .toEqual({ kind: 'outline', intensity: 1, speed: 1, color: '#ffffff' });
  const source = { graphId: 'g', nodeId: 'n' };
  expect(stageMask({ shape: 'constructor' }, source)).toBeUndefined();
  expect(stageMask({ shape: 'bars', size: 100, strength: -1, x: -1, y: 200, color: 'url(x)' }, source))
    .toMatchObject({ size: 50, strength: 0, x: 0, y: 100, color: '#000000' });
  expect(stageMask({ shape: 'eye', size: 300 }, source)?.size).toBe(200);
});

it('troca, tira, passa de cena e limpa a máscara persistente em nova partida', () => {
  const { g, start, next } = story();
  const target = g.node('start');
  g.chain(target, g.node('end'));
  g.chain(start, g.node('sceneMask'), g.node('dialogue'),
    g.node('sceneMask', { shape: 'eye' }), g.node('sceneMask', { shape: 'circle' }), g.node('dialogue'),
    g.node('sceneMask', { shape: 'stop', duration: 2 }), g.node('dialogue'),
    g.node('sceneMask'), g.node('dialogue'), g.node('scene', { enterFx: 'none' }), g.node('dialogue'),
    g.node('sceneMask', { untilScene: false }), g.node('scene', { enterFx: 'none' }), g.node('dialogue'),
    g.node('newGame', { target: { graphId: 'story', nodeId: target } }));
  const a = next(), b = next(a), c = next(b), d = next(c), e = next(d), f = next(e), last = next(f);
  expect(frameOf(a).motion?.mask).toEqual({ entering: true });
  expect(frameOf(b).motion?.mask).toEqual({ entering: true, out: a.mask });
  expect(b.mask?.shape).toBe('circle');
  expect(frameOf(c).motion?.mask).toEqual({ entering: false, out: { ...b.mask, duration: 2 } });
  expect(c.mask).toBeUndefined();
  expect(frameOf(e).motion?.mask).toEqual({ entering: false, out: d.mask });
  expect(f.mask?.untilScene).toBe(false);
  expect(last.blocker?.kind).toBe('end');
  expect(last.mask).toBeUndefined();
  expect(frameOf(last).motion?.mask).toBeUndefined();
});

it('conta imagens, antecipa a troca e restaura só a máscara e o fundo', () => {
  const { g, start, next, project, save } = story();
  project.assets = ['bg', 'rule', 'mask'].map(id => ({ id, name: id, kind: 'image', file: id + '.png' }));
  const transition = { kind: 'rule', rule: 'image', ruleAssetId: 'rule', duration: 1 };
  g.chain(start, g.node('dialogue'), g.node('background', { assetId: 'bg', transition }),
    g.node('sceneMask', { shape: 'image', assetId: 'mask' }), g.node('dialogue'), g.node('end'));
  const a = next(), b = next(a), slot = save(b);
  expect(upcomingImages(project, a)).toEqual(['bg', 'rule', 'mask']);
  expect(frameImages(project, b)).toEqual(['bg', 'rule', 'mask']);
  expect(frameImages(project, next(b))).toEqual(['bg', 'mask']);
  expect(frameImages(project, slot.state)).toEqual(['bg', 'mask']);
  expect(validateSaveAgainstProject(slot, project)).toBeNull();
  slot.state.mask!.size = -1;
  expect(validateSaveAgainstProject(slot, project)).toMatch(/Máscara/);
  slot.state = save(b).state;
  slot.state.background!.transition.soft = 2;
  expect(validateSaveAgainstProject(slot, project)).toMatch(/Desenho/);
  expect(assetUses(project).map(u => u.assetId)).toEqual(['rule', 'bg', 'mask']);
  expect(assetIssues(project, new Set(['bg.png']))).toHaveLength(2);
  project.assets = project.assets.slice(0, 1);
  expect(assetIssues(project, null)).toHaveLength(2);
});

it('aplica o contorno pelo fio e rejeita alterações no save do ator', () => {
  const { g, project, start, next, save } = story();
  const show = g.node('showCharacter', { characterId: project.characters[0]!.id, transition: { kind: 'rule' } });
  g.link(g.node('fxOutline', { intensity: 0.4, color: '#abc' }), show, 'value', 'effects');
  g.chain(start, show, g.node('dialogue'));
  const slot = save(next());
  const actor = slot.state.characters[0]!;
  expect(actor.enter.kind).toBe('fade');
  expect(actor.effects).toEqual([{ kind: 'outline', color: '#abc', intensity: 0.4, speed: 1 }]);
  expect(validateSaveAgainstProject(slot, project)).toBeNull();
  actor.effects[0]!.color = 'url(x)';
  expect(validateSaveAgainstProject(slot, project)).toMatch(/Contorno/);
});

it('avisa sobre campos inválidos e imagens não escolhidas', () => {
  const { g, project } = story();
  const ids = [g.node('sceneMask', { shape: 'image' }), g.node('sceneMask', { shape: 'bars', size: 51 }),
    g.node('background', { transition: { kind: 'rule', rule: 'image' } }),
    g.node('background', { transition: { kind: 'rule', rule: 'constructor', soft: -1 } })];
  const issues = validateProject(project);
  for (const id of ids) expect(issues.some(i => i.ref?.nodeId === id && i.severity === 'warning')).toBe(true);
  expect(issues.some(i => i.ref?.nodeId === ids[1] && i.message.includes('Altura de cada faixa (%)'))).toBe(true);
  const fine = [g.node('sceneMask', { shape: 'bars', size: 50 }), g.node('sceneMask', { shape: 'eye', size: 200 }), g.node('sceneMask', { shape: 'eye', size: 0 })];
  for (const id of fine) expect(validateProject(project).some(i => i.ref?.nodeId === id && /confira o valor/.test(i.message))).toBe(false);
});

it('imagem que sobrou de outra forma de máscara não conta como uso', () => {
  const { g, project } = story();
  g.node('sceneMask', { shape: 'bars', assetId: 'x' });
  expect(assetUses(project)).toEqual([]);
  g.node('sceneMask', { shape: 'image', assetId: 'x' });
  expect(assetUses(project)).toMatchObject([{ assetId: 'x', expects: 'image' }]);
});

it('preserva o quadro e o estado serializado da 0.15.0 (66856d5)', () => {
  const { g, start, project, next, save } = story();
  project.variables = [];
  const transition = { kind: 'fade', duration: 1 } as const;
  const bg = g.node('background', { name: 'Praça', transition, waitTransition: true });
  g.chain(start, bg, g.node('end'));
  const ref = { graphId: 'story', nodeId: bg };
  const frame = { background: { name: 'Praça', assetId: null, transition }, characters: [], music: null,
    blocker: { kind: 'wait', ref, seconds: 1 } } as const;
  const state = next();
  const slot = save(state);
  expect(frameOf(state)).toStrictEqual(frame);
  expect(slot.state).toStrictEqual({ ...frame, v: 1, cursor: ref, vars: {}, log: [], memories: [],
    seenInRun: [], sceneName: null, dialogueCount: 0 });
  expect(validateSaveAgainstProject(slot, project)).toBeNull();
});
