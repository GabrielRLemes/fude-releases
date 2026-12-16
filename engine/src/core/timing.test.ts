import { expect, it } from 'vitest';
import { getDef } from './catalog';
import { laneOf, retime, timingOf } from './timing';

function node(type: string, data = {}) {
  return { type, id: 'n', position: { x: 0, y: 0 }, data: { ...getDef(type)!.defaults(), ...data } };
}

it.each(['background', 'showCharacter', 'hideCharacter', 'moveCharacter', 'camera', 'colorLook',
  'particles', 'light', 'sceneMask', 'showText', 'hideText', 'screenEffect', 'scene',
  'titleCard', 'credits', 'passage', 'wait', 'characterAction', 'dialogue'])('edita %s nos limites do catálogo', type => {
  const n = node(type, { characterId: 'a', delayBefore: 1, times: 3 });
  expect(laneOf(n)).toBeTruthy();
  const before = structuredClone(n);
  const { max } = timingOf(n)!;
  const changed = { ...n, data: { ...n.data, ...retime(n, 999) } };
  expect(n).toEqual(before);
  expect(timingOf(changed)?.seconds).toBeCloseTo(Math.min(999, max));
  expect(retime(n, NaN)).toEqual({});
});

it('mantém parâmetros da transição e respeita duração por repetição', () => {
  const transition = { kind: 'rule', rule: 'image', ruleAssetId: 'a', duration: 1 };
  expect(retime(node('background', { transition }), 99)).toEqual({ transition: { ...transition, duration: 10 } });
  expect(retime(node('characterAction', { times: 3 }), 6)).toEqual({ duration: 2 });
});

it('ignora transição nenhuma, cartão manual e tempo de leitura', () => {
  for (const n of [node('background', { transition: { kind: 'none' } }), node('credits', { manual: true }),
    node('showText', { enter: 'none' }), node('dialogue'), node('choice')]) {
    expect(timingOf(n)).toBeNull();
    expect(retime(n, 2)).toEqual({});
  }
});

it('escala sem perder a chave zero nem fundir vizinhas', () => {
  const keys = [0, 1, 4].map((t, x) => ({ id: 'k' + x, x, t, ease: 'linear' }));
  const n = node('animate', { keys });
  expect(retime(n, 90).keys).toEqual(keys.map(k => ({ ...k, t: k.t * 15 })));
  expect(retime(n, 0).keys).toEqual(keys.map(k => ({ ...k, t: k.x / 100 })));
  expect(retime(node('animate', { keys: [keys[0]] }), 2).keys).toMatchObject([{ t: 2 }]);
});
