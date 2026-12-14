import { expect, it } from 'vitest';
import { freeSpot } from './placement';

it('insere cinco nodes no mesmo ponto com folga e ordem determinística', () => {
  const want = { x: -40, y: 90 };
  const size = { w: 240, h: 100 };
  const rects: (typeof want & typeof size)[] = [];
  for (let i = 0; i < 5; i++) {
    const p = freeSpot(want, size, rects);
    expect(p).toEqual(i === 0 ? want : freeSpot(want, size, rects));
    for (const r of rects) {
      expect(Math.abs(p.x - r.x) >= size.w + 24 || Math.abs(p.y - r.y) >= size.h + 24).toBe(true);
    }
    rects.push({ ...p, ...size });
  }
});

it('respeita obstáculos maiores e folga personalizada', () => {
  const p = freeSpot({ x: 0, y: 0 }, { w: 10, h: 20 }, [{ x: -50, y: -50, w: 100, h: 100 }], 5);
  expect(p.x >= 55 || p.y >= 55 || p.x <= -65 || p.y <= -75).toBe(true);
});
