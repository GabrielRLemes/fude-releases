import { expect, it } from 'vitest';
import type { CompareRow, Comparison, Split } from '../core/compare';
import { itemsOf } from './compareRows';

const both = (i: number, extra: Partial<CompareRow> = {}): CompareRow => ({ a: i, b: i, starts: [], ends: [], now: [], ...extra });
const one = (side: 'a' | 'b', i: number): CompareRow => ({ [side]: i, starts: [], ends: [], now: [] });
const ref = { graphId: 'g', nodeId: 'c' };
const of = (rows: CompareRow[], splits: Split[] = []): Comparison => ({ rows, splits, vars: [] });
const brief = (c: Comparison, only?: Parameters<typeof itemsOf>[1]) => itemsOf(c, only).map((i) =>
  (i.kind === 'run' ? `run ${i.from}-${i.to}${i.still.length ? ` ${i.still}` : ''}` : i.kind === 'row' ? `row ${i.row}` : i.kind === 'apart' ? `apart ${i.a.length}/${i.b.length}` : i.kind) + (i.stop ? '*' : ''));

it('recolhe o que é igual', () => {
  expect(brief(of([both(0), both(1), both(2)]))).toEqual(['run 0-2']);
  expect(brief(of([both(0)]))).toEqual(['row 0']);
  expect(brief(of([]))).toEqual([]);
});

it('mostra a escolha, os dois lados e onde voltam, com uma parada só', () => {
  const rows = [both(0), both(1), both(2), one('a', 3), one('b', 3), one('a', 4), both(5, { starts: ['vars'], now: ['vars'] }), both(6, { now: ['vars'] }), both(7, { now: ['vars'] })];
  const split = { row: 3, at: ref, a: 'out:1', b: 'out:2', joins: 6 };
  expect(brief(of(rows, [split]))).toEqual(['run 0-1', 'row 2', 'split*', 'apart 2/1', 'join', 'row 6', 'run 7-8 vars']);
});

it('o filtro esconde as mudanças dos outros tipos', () => {
  const rows = [both(0), both(1, { starts: ['background'], now: ['background'] }), both(2, { now: ['background'] }), both(3, { ends: ['background'] }), both(4)];
  expect(brief(of(rows))).toEqual(['row 0', 'row 1*', 'row 2', 'row 3*', 'row 4']);
  expect(brief(of(rows), ['vars'])).toEqual(['run 0-4']);
  expect(itemsOf(of(rows), ['vars'])[0]).toMatchObject({ hidden: true, still: [] });
  expect(itemsOf(of([both(0), both(1)]), ['vars'])[0]).toMatchObject({ hidden: false });
});

it('mudança longe do reencontro é parada', () => {
  const rows = [both(0), one('a', 1), both(2, { starts: ['background'], now: ['background'] }), both(3, { now: ['background'] }), both(4, { now: ['background'] }), both(5, { ends: ['background'] })];
  expect(brief(of(rows, [{ row: 1, at: ref, a: 'x', b: 'y', joins: 2 }]))).toEqual(['row 0', 'split*', 'apart 1/0', 'join', 'row 2', 'run 3-4 background', 'row 5*']);
  const still = [both(0), one('a', 1), both(2), both(3), both(4, { ends: ['background'] })];
  expect(brief(of(still, [{ row: 1, at: ref, a: 'x', b: 'y', joins: 2 }]))).toEqual(['row 0', 'split*', 'apart 1/0', 'join', 'run 2-3', 'row 4*']);
});

it('rota que para antes vira parada; separação no último quadro não some', () => {
  expect(brief(of([both(0), both(1), one('a', 2), one('a', 3)]))).toEqual(['run 0-1', 'apart 2/0*']);
  expect(brief(of([both(0), both(1)], [{ row: 2, at: ref, a: 'x', b: null }]))).toEqual(['row 0', 'row 1', 'split*']);
});
