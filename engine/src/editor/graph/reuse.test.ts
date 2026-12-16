import { describe, expect, it } from 'vitest';
import { reuse } from './reuse';

type N = { id: string; position: { x: number; y: number }; selected: boolean; data: Record<string, unknown>; measured?: { width: number } };
const node = {};
const n = (id: string, over: Partial<N> = {}): N => ({ id, position: { x: 1, y: 2 }, selected: false, data: { node, summary: id, points: [{ x: 1, y: 1 }] }, ...over });

describe('reuse', () => {
  it('mantem o objeto (e a medida) de quem nao mudou e troca so o que mudou', () => {
    const prev = [n('a', { measured: { width: 9 } }), n('b')];
    const out = reuse(prev, [n('a'), n('b', { data: { node, summary: 'outro', points: [] } })]);
    expect(out[0]).toBe(prev[0]);
    expect(out[1]).not.toBe(prev[1]);
    expect(out[1]!.data.summary).toBe('outro');
  });
  it('nada mudou: devolve a propria lista', () => {
    const prev = [n('a'), n('b')];
    expect(reuse(prev, [n('a'), n('b')])).toBe(prev);
  });
  it('selecao, posicao, ponto do fio e ordem contam como mudanca', () => {
    const prev = [n('a'), n('b')];
    expect(reuse(prev, [n('a', { selected: true }), n('b')])[0]!.selected).toBe(true);
    expect(reuse(prev, [n('a', { position: { x: 5, y: 2 } }), n('b')])[0]!.position.x).toBe(5);
    expect(reuse(prev, [n('a', { data: { node, summary: 'a', points: [{ x: 1, y: 3 }] } }), n('b')])[0]).not.toBe(prev[0]);
    expect(reuse(prev, [n('b'), n('a')]).map((x) => x.id)).toEqual(['b', 'a']);
    expect(reuse(prev, [n('b')])).toEqual([prev[1]]);
  });
  it('quem mudou pode herdar algo do antigo', () => {
    const prev = [n('a', { measured: { width: 9 } })];
    expect(reuse(prev, [n('a', { selected: true })], (o, x) => ({ ...x, measured: o.measured }))[0]).toMatchObject({ selected: true, measured: { width: 9 } });
  });
});
