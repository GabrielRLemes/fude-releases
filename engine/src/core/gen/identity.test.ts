import { facePrompt, headBox, identityPrompt, isBlackImage } from './identity';

const id = { sex: '1boy', face: 'red eyes, small black horns', body: 'tall, dark skin, tribal tattoo on left arm', hair: 'undercut', outfit: 'black tank top', refAssetId: null };

describe('identidade', () => {
  it('prompt de corpo troca so penteado/roupa e mantem tracos', () => {
    const p = identityPrompt(id, { outfit: 'business suit' });
    expect(p).toContain('red eyes, small black horns');
    expect(p).toContain('tribal tattoo on left arm');
    expect(p).toContain('business suit');
    expect(p).not.toContain('black tank top');
    expect(p).toContain('undercut');
  });
  it('prompt de rosto nunca leva tracos do corpo', () => {
    const p = facePrompt(id, { extra: 'angry' });
    expect(p).toContain('red eyes');
    expect(p).not.toContain('tattoo');
    expect(p).toContain('angry');
  });

  it('headBox acha a cabeca no topo e ignora mao levantada separada', () => {
    const W = 100;
    const H = 200;
    const a = new Uint8ClampedArray(W * H * 4);
    const fill = (x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) a[(y * W + x) * 4 + 3] = 255;
    };
    fill(40, 10, 60, 40); // cabeca
    fill(30, 40, 70, 190); // corpo
    fill(85, 5, 95, 30); // mao levantada (bloco separado)
    const b = headBox(a, W, H)!;
    expect(b.figure.y).toBeCloseTo(5 / H);
    // cabeca centrada na coluna 50, nao na mao (x 85-95)
    expect(b.head.x + b.head.w / 2).toBeCloseTo(0.5, 1);
    expect(b.head.x + b.head.w).toBeLessThan(0.85);
    expect(b.face.w).toBeLessThan(b.head.w);
    expect(headBox(new Uint8ClampedArray(W * H * 4), W, H)).toBeNull();
  });

  it('isBlackImage', () => {
    const black = new Uint8ClampedArray(64 * 4);
    expect(isBlackImage(black, 64)).toBe(true);
    black[100] = 200;
    expect(isBlackImage(black, 64)).toBe(false);
  });
});
