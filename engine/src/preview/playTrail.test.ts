import { expect, it } from 'vitest';
import type { TrailStep } from '../core/trail';
import type { Blocker } from '../core/types';
import { joinTrail, openVisit, withPick } from './playTrail';

const ref = (nodeId: string) => ({ graphId: 'g', nodeId });
const step = (id: string, type: string, exit: string | null = null): TrailStep => ({ ref: ref(id), type, exit });
const ask = (): TrailStep => ({ ...step('c', 'choice'), choice: { visit: 1, chosen: null, options: [{ id: 'a', text: 'A', visible: true }, { id: 'b', text: 'B', visible: true }] } });

it('completa a saída do passo anterior e numera as visitas da mesma escolha', () => {
  let t = joinTrail([], [step('s', 'start', 'out'), ask()], { kind: 'continue' });
  t = joinTrail(t, [step('f', 'dialogue')], { kind: 'choose', optionId: 'a' });
  expect(t[1]).toMatchObject({ exit: 'out:a', choice: { visit: 1, chosen: 'a' } });
  t = joinTrail(t, [ask()], { kind: 'continue' });
  expect(t.map((s) => s.exit)).toEqual(['out', 'out:a', 'out', null]);
  expect(t[3]!.choice).toMatchObject({ visit: 2, chosen: null });
});

it('atraso antes da fala é um passo só; cada avanço não altera a lista anterior', () => {
  const old = [step('f', 'dialogue')];
  const delay: Blocker = { kind: 'wait', ref: ref('f'), seconds: 1, resume: 'self' };
  expect(joinTrail(old, [step('f', 'dialogue')], { kind: 'continue' }, delay)).toHaveLength(1);
  // fio de volta ao proprio node nao e atraso
  expect(joinTrail(old, [step('f', 'dialogue')], { kind: 'continue' })).toHaveLength(2);
  joinTrail(old, [step('x', 'dialogue')], { kind: 'continue' });
  expect(old[0]!.exit).toBeNull();
});

it('trocar a segunda visita mantém a primeira; trocar a primeira descarta as de depois', () => {
  const t = [ask(), ask()].map((s, i) => ({ ...s, choice: { ...s.choice!, visit: i + 1, chosen: i ? 'b' : 'a' } }));
  expect(withPick({}, t, 'g:c', 2, 'a')).toEqual({ 'g:c': ['a', 'a'] });
  expect(withPick({ 'g:c': ['a', 'b'] }, t, 'g:c', 1, 'b')).toEqual({ 'g:c': ['b'] });
  expect(withPick({ 'g:c': 'a' }, [], 'g:c', 2, 'b')).toEqual({ 'g:c': ['a', 'b'] });
});

it('passar sem opção visível não conta como visita', () => {
  const none: TrailStep = { ...ask(), exit: 'fallback' };
  const t = joinTrail([], [none, step('v', 'setVariable', 'out'), ask()], { kind: 'continue' });
  expect(t[2]!.choice!.visit).toBe(1);
  expect(openVisit(t, ref('c'))).toBe(1);
  expect(withPick({}, t, 'g:c', 1, 'b')).toEqual({ 'g:c': ['b'] });
});

it('página de créditos não sai do node; o fim salta; o menu sai pelo botão', () => {
  const page = (index: number): Blocker => ({ kind: 'wait', ref: ref('k'), seconds: 1, card: { page: { index, count: 2 } } as never });
  expect(joinTrail([step('k', 'credits')], [], { kind: 'continue' }, page(0), page(1))[0]!.exit).toBeNull();
  expect(joinTrail([step('k', 'credits')], [step('e', 'end')], { kind: 'continue' }, page(1))[0]!.exit).toBe('out');
  expect(joinTrail([step('e', 'end')], [step('b', 'gameBoot', 'out')], { kind: 'continue' })[0]).toMatchObject({ exit: null, jumpTo: ref('b') });
  const menu: Blocker = { kind: 'screen', ref: ref('m'), screen: 'mainMenu', results: [{ id: 'n', label: 'Novo' }], data: {} };
  expect(joinTrail([step('m', 'mainMenu')], [step('n', 'newGame')], { kind: 'screen', result: 'n' }, menu)[0]!.exit).toBe('out:n');
});

it('a ação sem fio conserva o botão que abriu a tela ao voltar ao mesmo menu', () => {
  const menu: Blocker = { kind: 'screen', ref: ref('m'), screen: 'mainMenu', results: [{ id: 'a', label: 'Abrir' }], data: {} };
  const load: Blocker = { ...menu, screen: 'load', buttonId: 'a', results: [{ id: 'back', label: 'Voltar' }] };
  const before = joinTrail([step('m', 'mainMenu')], [], { kind: 'screen', result: 'a' }, menu, load);
  const after = joinTrail(before, [step('m', 'mainMenu')], { kind: 'screen', result: 'back' }, load, menu);
  expect(after.map(s => s.exit)).toEqual(['out:a', null]);
});
