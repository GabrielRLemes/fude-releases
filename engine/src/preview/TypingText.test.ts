import { beforeEach, expect, it, vi } from 'vitest';
import { TypingText } from './TypingText';

// Sem DOM ou áudio. Mantém refs e memos ao completar a mesma fala.
let slots: unknown[], cursor: number, effect: () => void, shuffle: () => void | (() => void);
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useRef: (current: unknown) => slots[cursor++] ??= { current },
  useMemo: (make: () => unknown) => slots[cursor++] ??= make(),
  useState: () => [false, vi.fn()],
  useEffect: (run: () => void, deps: unknown[]) => {
    if (deps.length === 5) shuffle = run;
    else effect = run;
  },
}));

let now: number, tick: () => void;
const interval = vi.fn();
const letter = { textContent: '#', classList: { contains: vi.fn() } };
const onCensor = vi.fn();
beforeEach(() => {
  now = 0;
  interval.mockClear();
  letter.textContent = '#';
  onCensor.mockClear();
  const defaultView = { setInterval: interval, clearInterval: vi.fn(), performance: { now: () => now }, requestAnimationFrame: (fn: () => void) => { tick = fn; } };
  slots = [{ current: { ownerDocument: { defaultView }, querySelectorAll: (selector: string) => selector === '.g-shuffle' ? [letter] : [] } }];
});

function render(cps: number, complete = false, reduceMotion = false) {
  cursor = 0;
  TypingText({ text: 'a[pause=0.5][censor]bc[/censor][censor=barra]d[/censor]', cps, complete, reduceMotion,
    playKey: 1, nodeSpeed: 1, style: null, onCensor });
  effect();
}

it('embaralha só letras visíveis e restaura a máscara ao parar', () => {
  render(10);
  const stop = shuffle();
  const update = interval.mock.calls[0]![0];
  letter.classList.contains.mockReturnValue(false);
  update();
  expect(letter.textContent).toBe('#');
  letter.classList.contains.mockReturnValue(true);
  const random = vi.spyOn(Math, 'random').mockReturnValue(0);
  try {
    update();
    expect(letter.textContent).toBe('A');
    stop?.();
    expect(letter.textContent).toBe('#');
  } finally { random.mockRestore(); }
});

it('movimento reduzido mantém a máscara e o aviso de censura', () => {
  render(0, false, true);
  shuffle();
  expect(interval).not.toHaveBeenCalled();
  expect(onCensor.mock.calls).toEqual([[2]]);
});

it('avisa no primeiro glifo de cada trecho, mesmo adjacentes, após a pausa', () => {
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

it('avisa só uma vez no instantâneo mesmo repetindo o efeito', () => {
  render(0);
  effect();
  expect(onCensor.mock.calls).toEqual([[2]]);
});

it('completar a fala não dispara os sons pendentes', () => {
  render(10);
  render(10, true);
  expect(onCensor).not.toHaveBeenCalled();
});
