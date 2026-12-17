import { expect, it } from 'vitest';
import { canClosePlayer, gameKeyOf } from './keys';

it('mapeia atalhos e nunca repete avanço ou opção', () => {
  const cases = { Enter: 'advance', ' ': 'advance', PageUp: 'back', ArrowLeft: 'back', ArrowUp: 'prev',
    ArrowDown: 'next', Escape: 'escape', F1: 'help', A: 'auto', s: 'skip', L: 'log', h: 'hide',
    V: null, '1': { option: 0 }, '9': { option: 8 }, '0': null, Tab: null };
  for (const [key, expected] of Object.entries(cases)) {
    const event = { key, altKey: false, ctrlKey: false, metaKey: false, repeat: false };
    expect(gameKeyOf(event, false)).toEqual(expected);
    expect(gameKeyOf(event, true)).toBeNull();
    for (const field of ['altKey', 'ctrlKey', 'metaKey', 'repeat']) {
      expect(gameKeyOf({ ...event, [field]: true }, false)).toBeNull();
    }
  }
});

it('ignora o segundo clique de Jogar sobre Fechar o jogo e aceita teclado ou clique simples', () => {
  expect(canClosePlayer(2)).toBe(false);
  expect(canClosePlayer(3)).toBe(false);
  expect(canClosePlayer(0)).toBe(true);
  expect(canClosePlayer(1)).toBe(true);
});
