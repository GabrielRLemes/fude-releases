import { expect, it } from 'vitest';
import { gameKeyOf } from './keys';

it('mapeia atalhos e nunca repete avanço ou opção', () => {
  const cases = { Enter: 'advance', ' ': 'advance', PageUp: 'back', ArrowLeft: 'back', ArrowUp: 'prev',
    ArrowDown: 'next', Escape: 'escape', F1: 'help', A: 'auto', s: 'skip', L: 'log', h: 'hide',
    V: 'voice', '1': { option: 0 }, '9': { option: 8 }, '0': null, Tab: null };
  for (const [key, expected] of Object.entries(cases)) {
    const event = { key, altKey: false, ctrlKey: false, metaKey: false, repeat: false };
    expect(gameKeyOf(event, false)).toEqual(expected);
    expect(gameKeyOf(event, true)).toBeNull();
    for (const field of ['altKey', 'ctrlKey', 'metaKey', 'repeat']) {
      expect(gameKeyOf({ ...event, [field]: true }, false)).toBeNull();
    }
  }
});
