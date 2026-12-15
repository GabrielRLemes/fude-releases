import { expect, it } from 'vitest';
import { createDemoProject, GraphBuilder } from '../demo';
import { advance, frameOf, newRunState } from '../interpreter';
import { validateSaveAgainstProject } from '../saveValidation';
import { SAVE_VERSION, type SaveRecord } from '../systems/api';
import { validateProject } from '../validate';
import { glyphTimes, parseMarkup, typingDuration, visibleCount, wordSpans } from './markup';

function story() {
  const project = createDemoProject();
  const g = new GraphBuilder('a', 'Dia', 'story');
  project.graphs = [g.graph];
  const start = g.node('start');
  const ref = (nodeId: string) => ({ graphId: 'a', nodeId });
  const next = (state = newRunState(project, ref(start))) => advance(project, state, { kind: 'continue' }).state;
  return { project, g, start, ref, next };
}

it('conta grafemas com pausa, velocidade e marcação sem quebrar palavras', () => {
  const parsed = parseMarkup('[pause=1][speed=2]👨‍👩‍👧e\u0301[/speed]');
  expect(parsed.glyphs.map(g => g.ch)).toEqual(['👨‍👩‍👧', 'e\u0301']);
  expect(typingDuration(parsed, 1)).toBe(2);
  expect(visibleCount(parsed, 1.5, 1)).toBe(1);
  expect(visibleCount(parsed, 0, 0)).toBe(2);
  expect(wordSpans(parseMarkup(' o[b]i[/b]\n日あ한 a').glyphs)).toEqual([
    { start: 1, end: 3 }, { start: 4, end: 5 }, { start: 5, end: 6 },
    { start: 6, end: 7 }, { start: 8, end: 9 },
  ]);
});

it('omite os padrões e valores inválidos, preserva as opções válidas e o log', () => {
  const { g, start, next } = story();
  g.chain(start, g.node('dialogue'), g.node('dialogue', { place: 'x', reveal: 'x' }),
    g.node('dialogue', { place: 'bottom', reveal: 'type', text: 'Oi' }));
  const first = next();
  const second = next(first);
  for (const s of [first, second]) {
    expect(s.blocker).not.toHaveProperty('place');
    expect(s.blocker).not.toHaveProperty('reveal');
    expect(frameOf(s)).not.toHaveProperty('texts');
  }
  const last = next(second);
  expect(last.blocker).toMatchObject({ place: 'bottom', reveal: 'type' });
  expect(last.log.at(-1)?.text).toBe('Oi');
  expect(last.seenInRun).toHaveLength(3);
});

it('interpola, aplica estilo, troca, restaura sem animar e tira por nome', () => {
  const { g, start, next, ref } = story();
  const show = g.node('showText', { name: ' ', text: '[b]{nome}[/b]', x: -1, size: 300 });
  g.link(g.node('textStyle', { size: 2 }), show, 'value', 'style');
  g.chain(start, show, g.node('dialogue'), g.node('showText', { text: 'Novo', duration: 1 }),
    g.node('dialogue'), g.node('hideText', { name: ' Texto ', duration: 2 }), g.node('end'));
  const first = next();
  expect(first.log).toHaveLength(1);
  expect(frameOf(first).texts).toMatchObject([{ name: 'Texto', text: '[b]Viajante[/b]', style: { size: 2 },
    x: 0, size: 120, source: ref(show) }]);
  const second = next(first);
  expect(frameOf(second).motion?.texts).toEqual({ entering: ['Texto'], exiting: [{ ...first.texts![0], duration: 1 }] });
  const loaded = JSON.parse(JSON.stringify(second));
  expect(frameOf(loaded)).toEqual(frameOf(second));
  expect(frameOf(loaded).motion).toBeUndefined();
  const last = next(loaded);
  expect(last).not.toHaveProperty('texts');
  expect(frameOf(last).motion?.texts?.exiting).toMatchObject([{ text: 'Novo', duration: 2 }]);
});

it('descarta o mais antigo, limpa na cena antes da espera e tira todos', () => {
  const { g, start, next } = story();
  g.chain(start, ...Array.from({ length: 7 }, (_, i) =>
    g.node('showText', { name: String(i), text: 'Oi', untilScene: i !== 2 })),
    g.node('dialogue'), g.node('scene', { startDelay: 1 }), g.node('hideText'), g.node('end'));
  const first = next();
  expect(first.texts?.map(t => t.name)).toEqual(['1', '2', '3', '4', '5', '6']);
  const second = next(first);
  expect(second.blocker?.kind).toBe('wait');
  expect(second.texts?.map(t => t.name)).toEqual(['2']);
  expect(next(second)).not.toHaveProperty('texts');
});

it('novo jogo limpa textos e movimento', () => {
  const { g, start, next, ref } = story();
  const target = g.node('start');
  g.chain(start, g.node('showText', { text: 'Oi' }), g.node('newGame', { target: ref(target) }));
  g.chain(target, g.node('dialogue'));
  const state = next();
  expect(state).not.toHaveProperty('texts');
  expect(frameOf(state).motion).not.toHaveProperty('texts');
});

it('avisa sobre texto vazio e nome desconhecido sem bloquear', () => {
  const { project, g, start, next } = story();
  g.chain(start, g.node('showText', { text: ' ' }), g.node('hideText', { name: 'Outro' }), g.node('end'));
  expect(validateProject(project).filter(i => /vazio|Outro/.test(i.message)).map(i => i.severity)).toEqual(['warning', 'warning']);
  expect(next()).not.toHaveProperty('texts');
});

it.each([0, 1])('valida textos e fala no save com diferença de revisão %i', delta => {
  const { project, g, start, next } = story();
  g.chain(start, g.node('showText', { text: 'Oi' }), g.node('dialogue', { reveal: 'rise', place: 'top' }));
  const slot: SaveRecord = {
    saveVersion: SAVE_VERSION, projectId: project.meta.projectId, revision: project.meta.revision + delta,
    meta: { slotId: 'm1', kind: 'manual', savedAt: new Date(0).toISOString(), sceneName: null, progress: 0, lastLine: '' },
    state: next(),
  };
  const t = slot.state.texts![0]!;
  Object.assign(t, { future: true });
  expect(validateSaveAgainstProject(slot, project)).toBeNull();
  for (const patch of [{ size: 121 }, { enter: 'x' }, { style: { size: -1 } }, { source: slot.state.cursor }, { name: '' }]) {
    slot.state.texts = [Object.assign({}, t, patch)];
    expect(validateSaveAgainstProject(slot, project)).toMatch(/Texto/);
  }
  slot.state.texts = [t, t];
  expect(validateSaveAgainstProject(slot, project)).toMatch(/Texto/);
  delete slot.state.texts;
  Object.assign(slot.state.blocker!, { reveal: 'x' });
  expect(validateSaveAgainstProject(slot, project)).toMatch(/fala/);
});

it('texto que entra e sai no mesmo avanço não deixa saída; o que já estava em cena sai', () => {
  const { g, start, next } = story();
  g.chain(start, g.node('showText', { text: 'A' }), g.node('dialogue'),
    g.node('showText', { text: 'B' }), g.node('showText', { text: 'C' }), g.node('showText', { name: 'x', text: 'X' }),
    g.node('hideText', { name: 'x' }), g.node('dialogue'));
  const motion = frameOf(next(next())).motion?.texts;
  expect(motion?.entering).toEqual(['Texto']);
  expect(motion?.exiting.map(t => t.text)).toEqual(['A']);
});

it('palavra por palavra aparece inteira na primeira letra e respeita a pausa no meio', () => {
  const parsed = parseMarkup('A[pause=2]BC d');
  const words = wordSpans(parsed.glyphs);
  expect(glyphTimes(parsed, 1)).toEqual([1, 4, 5, 6, 7]);
  expect(glyphTimes(parsed, 1, 1, words)).toEqual([1, 4, 4, 6, 7]);
});
