import { expect, it } from 'vitest';
import { actKeyframes, normalizeAct } from './acts';

it('limita a reação e rejeita valores não numéricos', () => {
  expect(normalizeAct({ kind: 'constructor', intensity: Infinity, duration: '3', times: NaN }))
    .toEqual({ kind: 'jump', intensity: 0.5, duration: 0.5, times: 1 });
  expect(normalizeAct({ kind: 'nod', intensity: 2, duration: 4, times: 10 }))
    .toEqual({ kind: 'nod', intensity: 1, duration: 3, times: 5 });
  expect(normalizeAct({ kind: 'startle', intensity: -2, duration: 0, times: -1 }))
    .toEqual({ kind: 'startle', intensity: 0, duration: 0.1, times: 1 });
  expect(normalizeAct({ times: 2.7 }).times).toBe(3);
});

it.each([
  ['jump', 'translateY(-60px)'],
  ['startle', 'translateX(-12px)'],
  ['nod', 'translateY(20px)'],
] as const)('%s sai do repouso e volta com deslocamento proporcional', (kind, peak) => {
  const frames = actKeyframes(kind, 0.5);
  expect(frames[0]).toEqual({ offset: 0, transform: 'none' });
  expect(frames.at(-1)).toEqual({ offset: 1, transform: 'none' });
  expect(frames.map(f => f.transform)).toContain(peak);
});
