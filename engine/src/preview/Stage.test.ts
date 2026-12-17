import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { validCard } from '../core/cards';
import { createDemoProject, GraphBuilder } from '../core/demo';
import { advance, frameOf, newRunState, type StageMotion } from '../core/interpreter';
import { cardMoves, cardOfBlocker, fitSize } from './CardLayer';
import { backdropAnimation, playedTransition, Stage } from './Stage';
import { nextMasks, type MaskItem } from './MaskLayer';
import { rulePlan } from './RuleLayer';
import { firstTurn, nextTurn } from './WeatherLayer';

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
import type { Frame, LookValue, StageLight, StageLook, StageMask, StageParticles, Transition } from '../core/types';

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

const night: LookValue = { brightness: 0.7, contrast: 1, saturation: 0.8, sepia: 0, tint: '#4466aa', tintAmount: 0.5, vignette: 0.2, blur: 0 };
const bareFrame = (look?: StageLook): Frame => ({
  background: { assetId: null, name: 'Praça', transition: { kind: 'none', duration: 0 } }, characters: [], music: null,
  blocker: { kind: 'dialogue', ref: { graphId: 'g', nodeId: 'n' }, speakerId: null, speakerName: null, text: 'Oi', style: null, speed: 1 },
  ...(look && { look }),
});
const draw = (frame: Frame, still = false) => renderToStaticMarkup(createElement(Stage, {
  project: createDemoProject(), frame, still, screenEffects: [], effectsKey: 1, animKey: 1, cps: 20, assetUrl: () => null,
}));

it('sem clima de cor o palco nao ganha filtro nem camada de tinta', () => {
  expect(draw(bareFrame())).not.toMatch(/brightness\(|blur\(|scale\(1\.|look-/);
});

it.each([false, true])('clima de cor envolve o cenario e deixa a fala de fora (still: %s)', (still) => {
  const html = draw(bareFrame({ world: night }), still);
  expect(html).toContain('filter:brightness(0.7) contrast(1) saturate(0.8) sepia(0)');
  expect(html).toContain('background-color:#4466aa');
  // ao abrir a caixa so restam abertos o palco (3 divs) e ela mesma: cenario, tinta e vinheta ja fecharam
  const before = html.slice(0, html.indexOf('dialogue-box'));
  expect(before).toContain('look-world');
  expect(before.match(/<div/g)!.length - before.match(/<\/div>/g)!.length).toBe(4);
});

it('desfoque fica so no fundo, mesmo no clima do cenario inteiro', () => {
  const html = draw(bareFrame({ world: { ...night, blur: 6 } }));
  expect(html).toMatch(/class="stage-back-blur" style="filter:blur\(6px\)/);
  expect(html).not.toMatch(/class="stage-look" style="filter:[^"]*blur/);
});

it('cada vaga do clima tem a sua camada e o seu tempo', () => {
  const frame = bareFrame({ world: { ...night, blur: 2 }, background: { ...night, saturation: 0, blur: 6 } });
  Object.defineProperty(frame, 'motion', { value: { entering: [], exiting: [], look: { world: 5, background: 0 } } });
  const html = draw(frame);
  expect(html).toMatch(/class="stage-look" style="[^"]*transition:filter 5s ease/);
  expect(html).toMatch(/class="stage-back" style="filter:[^"]*saturate\(0\)[^"]*blur\(6px\)[^"]*transition:filter 0s ease/);
  expect(html).toMatch(/class="stage-back-blur" style="filter:blur\(2px\)[^"]*transition:filter 5s ease/);
});

it('câmera move fundo e atores juntos; a vinheta do fundo fica entre eles, presa à tela', () => {
  const html = draw({ ...scene().frame, background: bareFrame().background, camera: { x: 25, y: 50, zoom: 2 }, look: { background: { ...night, vignette: 1 } } });
  const layers = [...html.matchAll(/class="(stage-camera|look-back|bg |char )/g)].map(m => m[1]!.trim());
  expect(layers.filter((l, i) => l !== layers[i - 1])).toEqual(['stage-camera', 'bg', 'look-back', 'stage-camera', 'char']);
  const upTo = html.slice(0, html.indexOf('look-back'));
  expect(upTo.match(/<div/g)!.length - upTo.match(/<\/div>/g)!.length).toBe(6); // so o palco e o .stage-look abertos, mais ela
  expect(html.match(/class="stage-camera" style="transform:translate\(0%, -50%\) scale\(2\)/g)).toHaveLength(2);
});

const rain: StageParticles = { kind: 'rain', density: 1, speed: 1, wind: 0, size: 1, color: '#ffffff', behind: false, untilScene: true, seed: 7, duration: 2, source: { graphId: 'g', nodeId: 'r' } };
const halo: StageLight = { kind: 'halo', x: 20, y: 10, size: 60, color: '#ffe2a8', intensity: 0.5, untilScene: true, duration: 2, source: { graphId: 'g', nodeId: 'l' } };

it('clima fica atras ou na frente dos atores; a luz acompanha a câmera em camada própria', () => {
  const at = (behind: boolean) => {
    const html = draw({ ...scene().frame, camera: { x: 25, y: 50, zoom: 2 }, particles: { ...rain, behind }, light: halo });
    const found = [...html.matchAll(/class="(stage-particles|char |stage-lights|stage-camera stage-lights)/g)].map(m => m[1]!.trim());
    return found.filter((l, i) => l !== found[i - 1]);
  };
  expect(at(true)).toEqual(['stage-particles', 'char', 'stage-camera stage-lights']);
  expect(at(false)).toEqual(['char', 'stage-camera stage-lights', 'stage-particles']);
  expect(draw(scene().frame)).not.toMatch(/stage-particles|stage-light/);
});

it('máscara cobre o mundo e o clima da frente, e fica por baixo dos textos e da fala', () => {
  const hole: StageMask = { shape: 'circle', assetId: null, x: 25, y: 50, size: 50, color: '#102030', strength: 0.8, untilScene: true, duration: 1, source: { graphId: 'g', nodeId: 'm' } };
  const frame = scene().frame;
  const html = draw({ ...frame, camera: { x: 25, y: 50, zoom: 2 }, particles: rain, light: halo, mask: hole });
  const found = [...html.matchAll(/class="(stage-particles|stage-mask|dialogue-box|dialogue )/g)].map(m => m[1]!.trim());
  expect(found.indexOf('stage-mask')).toBe(1);
  expect(html).toMatch(/class="stage-mask" style="[^"]*mask-size:360px 360px, 100% 100%;mask-position:140px 180px, 0px 0px;opacity:0.8;background-color:#102030/);
  expect(html.lastIndexOf('class="char')).toBeLessThan(html.indexOf('stage-mask'));
  expect(html.indexOf('class="dialogue')).toBeGreaterThan(html.indexOf('stage-mask'));
  const bars = draw({ ...frame, mask: { ...hole, shape: 'bars', size: 10 } });
  expect(bars).toContain('mask-size:1280px 576px');
  const window = draw({ ...frame, mask: { ...hole, shape: 'bars', top: 0, bottom: 10, left: 25, right: 0 } });
  expect(window).toContain('mask-size:960px 648px, 100% 100%;mask-position:320px 0px');
  expect(draw(frame)).not.toContain('stage-mask');
});

it('transição por desenho sem imagens prontas vira fade com a mesma duração', () => {
  const t: Transition = { kind: 'rule', rule: 'clock', duration: 3 };
  expect(rulePlan(t, null, null)).toBeNull();
  const played = playedTransition(t, false, false);
  expect(played).toEqual({ kind: 'fade', duration: 3 });
  expect(backdropAnimation(played).next).toMatch(/fade 3s/);
  expect(playedTransition(t, true, true)).toBe(t);
  expect(backdropAnimation(t).next).toBeUndefined(); // quem anda e o canvas
});

it('máscaras: entra, anda, troca, corta na hora e não empilha', () => {
  const ref = { graphId: 'g', nodeId: 'm' };
  const circle: StageMask = { shape: 'circle', assetId: null, x: 50, y: 50, size: 50, color: '#000000', strength: 1, untilScene: true, duration: 2, source: ref };
  const bars: StageMask = { ...circle, shape: 'bars', size: 12 };
  const step = (old: MaskItem[], mask: StageMask | undefined, change: StageMotion['mask'], id: number) => nextMasks(old, mask, change, false, false, id);
  const one = step([], bars, { entering: true }, 1);
  expect(one).toMatchObject([{ id: 1, entering: true, duration: 2 }]);
  expect(step(one, bars, undefined, 2)).toBe(one); // fala comum nao mexe
  expect(step(one, { ...bars, size: 50 }, { entering: true }, 2)).toMatchObject([{ id: 1, entering: false, duration: 2, mask: { size: 50 } }]);
  const two = step(one, circle, { entering: true, out: bars }, 2);
  expect(two).toMatchObject([{ id: 1, leaving: true }, { id: 2, entering: true, leaving: false }]);
  expect(step(two, { ...circle, shape: 'eye' }, { entering: true, out: circle }, 3).map(i => i.id)).toEqual([2, 3]);
  // corte: some a que saia e a mesma forma nasce parada, remontada
  expect(step(two, { ...circle, duration: 0 }, { entering: true, out: { ...circle, duration: 0 } }, 4)).toEqual([{ id: 4, mask: { ...circle, duration: 0 }, entering: false, leaving: false, duration: 0 }]);
  expect(step(two, undefined, { entering: false, out: { ...circle, duration: 0 } }, 4)).toEqual([]);
  expect(nextMasks(two, circle, undefined, false, true, 5)).toMatchObject([{ id: 2, duration: 0 }]);
  expect(nextMasks(two, circle, { entering: true }, true, false, 5)).toMatchObject([{ id: 5, entering: true }]);
});

it('turnos do clima: troca deixa a antiga saindo, restaurar corta, e o mesmo trecho nao repete', () => {
  const a = {}, b = {}, c = {};
  const first = nextTurn(firstTurn<StageParticles>(), a, { entering: true }, 5, false);
  expect(first).toMatchObject({ key: 5, entering: true, outs: [] });
  const swap = nextTurn(first, b, { entering: true, out: rain }, 6, false);
  expect(swap).toMatchObject({ key: 6, entering: true, outs: [{ key: 5, since: first.since, value: rain }] });
  expect(nextTurn(swap, b, { entering: true, out: rain }, 6, false)).toBe(swap);
  expect(nextTurn(swap, c, undefined, 7, false)).toBe(swap); // fala curta nao interrompe
  const stop = nextTurn(first, b, { entering: false, out: rain }, 6, false);
  expect(stop).toMatchObject({ key: 5, entering: false, outs: [{ key: 5 }] });
  expect(nextTurn(swap, c, undefined, 7, true)).toMatchObject({ key: 6, entering: false, outs: [] });
  expect(nextTurn(first, b, { entering: false, out: { ...rain, duration: 0 } }, 6, false).outs).toEqual([]);
  // tirada no meio da entrada: a saida sabe de onde partir; depois da entrada completa, nao precisa
  const slow = { ...nextTurn(firstTurn<StageParticles>(), a, { entering: true }, 5, false, 10), since: Date.now() - 4000 };
  const held = nextTurn(slow, b, { entering: false, out: rain }, 6, false).outs[0]!.held!;
  expect(held.duration).toBe(10);
  expect(held.at).toBeCloseTo(4, 1);
  expect(nextTurn({ ...slow, since: Date.now() - 11000 }, b, { entering: false, out: rain }, 6, false).outs[0]!.held).toBeUndefined();
});

it('cartões: letra encolhe com o texto e o Fim antigo mantém o visual', () => {
  expect(fitSize('O Presente', 72, 34, 1080, 230)).toBe(72);
  expect(fitSize('palavra '.repeat(20), 72, 34, 1080, 230)).toBeLessThan(60);
  expect(fitSize('x\n'.repeat(200), 28, 14, 1040, 500)).toBe(14);
  expect(fitSize('', 72, 34, 1080, 230)).toBe(72);
  // save gravado antes do cartao existir
  const old = cardOfBlocker({ kind: 'end', ref: { graphId: 'g', nodeId: 'n' }, endingName: 'Final bom' })!;
  expect(old).toMatchObject({ title: 'FIM', subtitle: 'Final bom', back: 'scene', backColor: '#000000', dim: 0.7 });
  expect(cardMoves(old)).toBe(false);
  expect(validCard(old)).toBe(true);
  expect(cardOfBlocker({ kind: 'wait', ref: { graphId: 'g', nodeId: 'n' }, seconds: 1 })).toBeUndefined();
});
