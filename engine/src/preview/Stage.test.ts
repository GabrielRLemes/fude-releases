import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { createDemoProject, GraphBuilder } from '../core/demo';
import { advance, frameOf, newRunState } from '../core/interpreter';
import { Stage } from './Stage';

it('still mostra a fala inteira sem digitação, animação, efeitos ou HUD', () => {
  const project = createDemoProject();
  const g = new GraphBuilder('g', 'G', 'story');
  project.graphs = [g.graph];
  const nodeId = g.node('start');
  g.chain(nodeId, g.node('showCharacter', { characterId: project.characters[0]!.id, quickFx: 'float' }),
    g.node('dialogue', { text: '[wave]Olá[/wave] mundo!' }));
  const result = advance(project, newRunState(project, { graphId: 'g', nodeId }), { kind: 'continue' });
  const html = renderToStaticMarkup(createElement(Stage, {
    project, frame: frameOf(result.state), still: true, editable: true, hudMock: true,
    screenEffects: [{ kind: 'flash', intensity: 1, duration: 1 }], effectsKey: 1, animKey: 1,
    cps: 20, assetUrl: () => null,
  }));
  expect(html).toContain('inert');
  expect(html).toContain('Olá mundo!');
  expect(html).not.toMatch(/typing|g-wave|fx-float|scr-flash|char-editable|next-arrow|dialogue-hud|animation:/);
});

import { DEFAULT_HUD_CONFIG } from '../core/systems/api';
import type { Comfort } from '../core/fx/registry';

function scene(opts: { speaker?: 'a' | 'none'; focus?: boolean } = {}) {
  const project = createDemoProject();
  const a = project.characters[0]!;
  const b = { ...structuredClone(a), id: 'segundo', name: 'Segundo' };
  project.characters.push(b);
  const g = new GraphBuilder('g', 'G', 'story');
  const s = new GraphBuilder('s', 'S', 'system');
  s.node('hudConfig', { ...DEFAULT_HUD_CONFIG, speakerFocus: opts.focus === false ? 'off' : 'dim', speakerDim: 0.5 });
  project.graphs = [g.graph, s.graph];
  const start = g.node('start');
  const showA = g.node('showCharacter', { characterId: a.id, quickFx: 'float', x: 30 });
  const tint = g.node('fxTint', { color: '#ff0000' });
  g.link(tint, showA, 'out', 'effects');
  const flash = g.node('fxFlash', {});
  const showB = g.node('showCharacter', { characterId: b.id, x: 70, enter: { kind: 'fade', duration: 1 } });
  g.link(flash, showB, 'out', 'effects');
  g.chain(start, showA, showB, g.node('dialogue', { speakerId: opts.speaker === 'none' ? null : a.id, text: 'Oi' }));
  const result = advance(project, newRunState(project, { graphId: 'g', nodeId: start }), { kind: 'continue' });
  return { project, frame: frameOf(result.state) };
}
const render = (comfort?: Comfort, still = false, opts?: Parameters<typeof scene>[0]) => {
  const { project, frame } = scene(opts);
  return renderToStaticMarkup(createElement(Stage, {
    project, frame, still, comfort, screenEffects: [{ kind: 'flash', intensity: 1, duration: 1 }, { kind: 'shake', intensity: 1, duration: 1 }],
    effectsKey: 1, animKey: 1, cps: 20, assetUrl: () => null,
  }));
};

it('movimento completo: efeitos em loop e flash de tela tocam', () => {
  const html = render();
  expect(html).toMatch(/class="fx fx-float "/);
  expect(html).toContain('scr-flash');
  expect(html).not.toContain('fx-static');
});

it('movimento reduzido: sem loops, sem flash e efeitos de mascara fixos', () => {
  const html = render({ reduceMotion: true, noFlashes: true });
  expect(html).not.toContain('fx-float');
  expect(html).not.toContain('scr-flash');
  expect(html).toMatch(/fx-tint fx-static/);
  expect(html).toMatch(/fx-flash fx-static/);
  expect(html).toContain('stage-calm');
  expect(html).not.toMatch(/animation:\s*stage-/);
});

it('so sem flashes: o loop continua e o piscar vira cor fixa', () => {
  const html = render({ reduceMotion: false, noFlashes: true });
  expect(html).toMatch(/class="fx fx-float "/);
  expect(html).not.toContain('scr-flash');
  expect(html).toMatch(/fx-flash fx-static/);
  expect(html).toMatch(/class="fx-tint "/);
});

it('still mostra o estado estatico (tinta fixa) e o destaque de quem fala', () => {
  const html = render(undefined, true);
  expect(html).toMatch(/fx-tint fx-static/);
  expect(html).toContain('brightness(0.7)');
});

it('destaque de quem fala escurece so os outros; narrador e desligado nao escurecem', () => {
  expect(render().match(/brightness\(0\.7\)/g)?.length).toBe(1);
  expect(render(undefined, false, { speaker: 'none' })).not.toContain('brightness(');
  expect(render(undefined, false, { focus: false })).not.toContain('brightness(');
});

it('movimento reduzido nao desenha nenhum efeito de tela (wipe nao vira cortina presa)', () => {
  const { project, frame } = scene();
  const html = renderToStaticMarkup(createElement(Stage, {
    project, frame, comfort: { reduceMotion: true, noFlashes: true },
    screenEffects: [{ kind: 'wipe', intensity: 1, duration: 1.2 }, { kind: 'fade', intensity: 1, duration: 1 }],
    effectsKey: 1, animKey: 1, cps: 20, assetUrl: () => null,
  }));
  expect(html).not.toMatch(/scr-/);
});

const actor = (data: Record<string, unknown>, opts: { still?: boolean; comfort?: Comfort; url?: string | null } = {}) => {
  const project = createDemoProject();
  const ch = project.characters[0]!;
  const g = new GraphBuilder('g', 'G', 'story');
  project.graphs = [g.graph];
  const start = g.node('start');
  g.chain(start, g.node('showCharacter', { characterId: ch.id, x: 25, scale: 1.5, ...data }), g.node('dialogue', { speakerId: null, text: 'Oi' }));
  const { state } = advance(project, newRunState(project, { graphId: 'g', nodeId: start }), { kind: 'continue' });
  const html = renderToStaticMarkup(createElement(Stage, {
    project, frame: frameOf(state), still: opts.still, comfort: opts.comfort, screenEffects: [], effectsKey: 0, animKey: 1, cps: 20,
    assetUrl: () => opts.url ?? null,
  }));
  return { html, ch };
};

it('silhueta nao revela nome, expressao nem cor, com e sem imagem, parada ou em movimento', () => {
  for (const url of [null, 'ator.png']) for (const still of [false, true]) {
    const { html, ch } = actor({ quickFx: 'silhouette' }, { still, url });
    expect(html).toContain('fx-silhouette');
    for (const secret of [ch.name, ch.color, ...ch.expressions.map(e => e.name)]) expect(html).not.toContain(secret);
    if (url) expect(html).toContain('brightness(0)');
  }
  const reduced = actor({ quickFx: 'silhouette' }, { comfort: { reduceMotion: true, noFlashes: true } });
  expect(reduced.html).toContain('fx-silhouette');
});

it('respirar fica em repouso no quadro parado e no movimento reduzido', () => {
  expect(actor({ quickFx: 'breathe' }).html).toContain('fx-breathe');
  expect(actor({ quickFx: 'breathe' }, { still: true }).html).not.toContain('fx-breathe');
  expect(actor({ quickFx: 'breathe' }, { comfort: { reduceMotion: true, noFlashes: true } }).html).not.toContain('fx-breathe');
});

it('efeito de tela so no cenario fica dentro do mundo; o padrao continua sobre tudo', () => {
  const { project, frame } = scene();
  const html = (scope?: 'world') => renderToStaticMarkup(createElement(Stage, {
    project, frame, screenEffects: [{ kind: 'fade', intensity: 1, duration: 1, ...(scope && { scope }) }],
    effectsKey: 1, animKey: 1, cps: 20, assetUrl: () => null,
  }));
  expect(html('world')).toMatch(/class="stage-world"><div class="scr-fade"/);
  expect(html()).toMatch(/class="stage-content"><div class="scr-fade"/);
});
