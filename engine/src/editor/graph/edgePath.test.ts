import { describe, expect, it } from 'vitest';
import { insertIndex, routedPath } from './edgePath';

const src = { x: 0, y: 0 };
const dst = { x: 200, y: 100 };

describe('routedPath', () => {
  it('degrau sem pontos: H-V-H pelo meio, com cantos arredondados', () => {
    const { d, mid } = routedPath('smoothstep', src, dst, []);
    expect(d.startsWith('M 0 0')).toBe(true);
    expect(d.endsWith('L 200 100')).toBe(true);
    expect(d).toContain('Q 100 0');
    expect(d).toContain('Q 100 100');
    expect(mid).toEqual({ x: 100, y: 50 });
  });

  it('degrau reto nao tem curvas', () => {
    expect(routedPath('step', src, dst, [{ x: 100, y: 200 }]).d).not.toContain('Q');
  });

  it('passa por todos os pontos de dobra', () => {
    const pts = [
      { x: 50, y: 150 },
      { x: 150, y: -40 },
    ];
    for (const shape of ['smoothstep', 'step', 'straight', 'bezier'] as const) {
      const { d } = routedPath(shape, src, dst, pts);
      for (const p of pts) expect(d).toContain(`${p.x} ${p.y}`);
    }
  });

  it('bezier: uma curva por trecho', () => {
    const { d } = routedPath('bezier', src, dst, [{ x: 100, y: 0 }]);
    expect(d.match(/C /g)?.length).toBe(2);
  });

  it('valores sem lixo de ponto flutuante', () => {
    expect(routedPath('bezier', src, { x: 1 / 3, y: 2 / 3 }, []).d).not.toMatch(/\d\.\d{3,}/);
  });
});

describe('insertIndex', () => {
  it('sem pontos, entra na posicao 0', () => {
    expect(insertIndex('smoothstep', src, dst, [], { x: 100, y: 50 })).toBe(0);
  });

  it('escolhe o trecho mais proximo do clique', () => {
    const pts = [{ x: 100, y: 300 }];
    expect(insertIndex('straight', src, dst, pts, { x: 50, y: 150 })).toBe(0);
    expect(insertIndex('straight', src, dst, pts, { x: 150, y: 200 })).toBe(1);
  });
});
