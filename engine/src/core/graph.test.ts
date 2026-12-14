import { expect, it } from 'vitest';
import { edgePoints, graphFrames } from './graph';
import type { GEdge } from './types';

it('aceita grafos antigos e conserva apenas molduras válidas com ids únicos', () => {
  const f = { id: 'f', title: 'Grupo', color: '#00aacc', x: -8, y: 16, w: 320, h: 200 };
  expect(graphFrames({})).toEqual([]);
  expect(graphFrames({ frames: null as never })).toEqual([]);
  const frames = graphFrames({ frames: [null as never, { ...f, color: 'red' }, { ...f, w: 0 },
    { ...f, x: Infinity }, f, { ...f, title: 'Repetido' }] });
  expect(frames).toEqual([f]);
  expect(frames[0]).not.toBe(f);
});

it('lê até 64 pontos finitos sem compartilhar referências', () => {
  const points = Array.from({ length: 64 }, (_, x) => ({ x, y: -x }));
  const copy = edgePoints({ points });
  expect(copy).toEqual(points);
  expect(copy[0]).not.toBe(points[0]);
  expect(edgePoints({ points: [...points, ...points] })).toEqual([]);
});

it('ignora rotas ausentes ou corrompidas por inteiro', () => {
  expect(edgePoints({})).toEqual([]);
  for (const points of [null, {}, 'x', [null], [{ x: 0, y: 1 }, { x: '2', y: 0 }], [{ x: NaN, y: Infinity }]]) {
    expect(edgePoints({ points } as GEdge)).toEqual([]);
  }
});
