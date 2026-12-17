import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NODE_DEFS } from '../../core/catalog';
import corpo from '../../assets/fude/corpo.webp';
import { FxPreview, hasFxPreview } from './FxPreview';

const render = (nodeType: string, data: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(FxPreview, { nodeType, data, reducedMotion: true }));

describe('amostras do editor', () => {
  it('usa a mascote apenas nas amostras de personagem, inclusive com movimento reduzido', () => {
    const effects = NODE_DEFS.filter(def => def.category === 'Efeitos' && def.pure);
    for (const type of ['showCharacter', 'hideCharacter', 'characterAction', ...effects.map(def => def.type)]) {
      const html = render(type);
      expect(html).toContain(`src="${corpo}"`);
      expect(html).not.toContain('char-silhouette');
    }
    for (const type of ['scene', 'background', 'screenEffect']) expect(render(type)).not.toContain(corpo);
  });

  it('cobre o catálogo visual e ignora lógica', () => {
    const fx = NODE_DEFS.filter(def => def.category === 'Efeitos' && def.pure);
    expect(fx).toHaveLength(12);
    for (const node of fx) {
      expect(hasFxPreview(node.type)).toBe(true);
      expect(render(node.type)).toContain('fx-' + node.defaults().kind);
    }
    for (const type of ['screenEffect', 'background', 'scene', 'showCharacter', 'hideCharacter', 'characterAction', 'textStyle', 'dialogue']) {
      expect(render(type)).toContain('Reproduzir uma vez');
    }
    expect(render('showCharacter', { quickFx: 'glow' })).toContain('fx-glow');
    expect(render('setVariable')).toBe('');
  });

  it.each([
    ['light', { color: '#123456' }, 'color:#123456'],
    ['particles', { speed: 2 }, 'stage-particles'],
    ['mask', { left: 25 }, 'mask-size:960px'],
    ['background', { angle: 45 }, 'rotate(45deg)'],
  ])('mostra o destino de Animar em %s', (target, pose, marker) => {
    expect(render('animate', { target, keys: [{ t: 1, ...pose }] })).toContain(marker);
  });

  it('usa glifos do jogador e áudio sem autoplay', () => {
    const line = render('dialogue');
    for (const tag of ['wave', 'shake', 'neon', 'rainbow', 'glow', 'bounce']) expect(line).toContain('g-' + tag);
    expect(line).not.toMatch(/\[(pause|speed|size)/);
    const audio = render('playAudio');
    expect(audio).toContain('preload="none"');
    expect(audio).not.toMatch(/autoplay/i);
  });
});
