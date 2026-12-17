import { beforeEach, expect, it, vi } from 'vitest';
import { TypingText } from './TypingText';

// Sem DOM ou áudio. Mantém refs e memos ao completar a mesma fala.
let slots: unknown[], cursor: number, effect: () => void;
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useRef: (current: unknown) => slots[cursor++] ??= { current },
  useMemo: (make: () => unknown) => slots[cursor++] ??= make(),
  useState: () => [false, vi.fn()],
  useEffect: (run: () => void) => { effect = run; },
}));

let now: number, tick: () => void;
const onCensor = vi.fn();
beforeEach(() => {
  now = 0;
  onCensor.mockClear();
  const defaultView = { performance: { now: () => now }, requestAnimationFrame: (fn: () => void) => { tick = fn; } };
  slots = [{ current: { ownerDocument: { defaultView }, querySelectorAll: () => [] } }];
});

function render(cps: number, complete = false) {
  cursor = 0;
  TypingText({ text: 'a[pause=0.5][censor]bc[/censor][censor=barra]d[/censor]', cps, complete,
    playKey: 1, nodeSpeed: 1, style: null, onCensor });
  effect();
}

it('bipa no primeiro glifo de cada trecho, mesmo adjacentes, após a pausa', () => {
  render(10);
  now = 690;
  tick();
  expect(onCensor).not.toHaveBeenCalled();
  now = 710;
  tick();
  expect(onCensor.mock.calls).toEqual([[2]]);
  now = 1000;
  tick();
  expect(onCensor.mock.calls).toEqual([[2], [1]]);
});

it('bipa só uma vez no instantâneo mesmo repetindo o efeito', () => {
  render(0);
  effect();
  expect(onCensor.mock.calls).toEqual([[2]]);
});

it('completar a fala não dispara os BIPs pendentes', () => {
  render(10);
  render(10, true);
  expect(onCensor).not.toHaveBeenCalled();
});
