import { expect, it } from 'vitest';
import { cameraOf, easeAt, endOfTrack, normalizeKeys, sampleTrack } from './keys';

it('interpola por campo e usa a curva de chegada, inclusive no corte em zero', () => {
  const from = { x: 10, y: 70, opacity: 1, angle: 0 };
  const keys = normalizeKeys([
    { t: 2, x: 100, ease: 'linear' },
    { t: 1, opacity: 0, ease: 'hold' },
    { t: 0, x: 20 },
    { t: 2.002, angle: 90, ease: 'linear', id: 'fim' },
  ], 'character');
  expect(keys.map(k => k.t)).toEqual([0, 1, 2]);
  expect(keys[2]).toMatchObject({ id: 'fim', angle: 90, x: 100 });
  const track = { target: 'character' as const, from, keys, duration: 2 };
  expect(sampleTrack(track, -1)).toEqual(from);
  expect(sampleTrack(track, 0)).toEqual({ ...from, x: 20 });
  expect(sampleTrack(track, 0.5)).toEqual({ x: 40, y: 70, opacity: 1, angle: 22.5 });
  expect(sampleTrack(track, 1)).toEqual({ x: 60, y: 70, opacity: 0, angle: 45 });
  expect(endOfTrack(track)).toEqual({ x: 100, y: 70, opacity: 0, angle: 90 });
  expect(sampleTrack(track, 5)).toEqual(endOfTrack(track));
});

it('reproduz as curvas CSS e limita o excesso de back', () => {
  expect(easeAt('in', 0.5)).toBeCloseTo(0.315357, 5);
  expect(easeAt('out', 0.5)).toBeCloseTo(0.684643, 5);
  expect(easeAt('smooth', 0.25)).toBeCloseTo(0.129162, 5);
  expect(easeAt('back', 0.7)).toBeGreaterThan(1);
  expect(easeAt('back', 1)).toBe(1);
  const keys = normalizeKeys([{ t: 1, x: 100, scale: 4, opacity: 0, angle: -720, ease: 'back' }], 'character');
  const pose = sampleTrack({ target: 'character', from: { x: 0, scale: 1, opacity: 1, angle: 0 }, keys, duration: 1 }, 0.7);
  expect(pose.x).toBeGreaterThan(100);
  expect(pose).toMatchObject({ scale: 4, opacity: 0, angle: -720 });
});

it('filtra entradas inválidas, limita valores e resolve ids repetidos', () => {
  expect(normalizeKeys({}, 'character')).toEqual([]);
  expect(normalizeKeys([null, 1, {}, { t: NaN, x: 0 }, { t: 1, x: '2', zoom: 2, y: Infinity }], 'character')).toEqual([]);
  const keys = normalizeKeys([{ id: 'k1', t: -2, x: -100, angle: 999, opacity: -1, zoom: 3 },
    { id: 'k1', t: 99, y: 200, scale: 0, ease: 'future' }], 'character');
  expect(keys).toEqual([{ id: 'k1', t: 0, ease: 'smooth', x: -50, angle: 720, opacity: 0 },
    { id: 'k2', t: 60, ease: 'smooth', y: 150, scale: 0.1 }]);
  expect(normalizeKeys(Array.from({ length: 50 }, (_, t) => ({ t, x: t })), 'character')).toHaveLength(40);
});

it('separa fundo e câmera e interpola as três componentes da luz', () => {
  const keys = normalizeKeys([{ t: 2, color: '#fff', ease: 'linear', x: 200, angle: 20 }], 'light');
  expect(keys[0]).not.toHaveProperty('angle');
  expect(sampleTrack({ target: 'light', from: { color: '#000000', x: 0 }, keys, duration: 2 }, 1))
    .toEqual({ color: '#808080', x: 50 });
  expect(normalizeKeys([{ t: 1, color: 'red' }], 'light')).toEqual([]);
  expect(normalizeKeys([{ t: 1, zoom: 0.5, x: -20, angle: 15 }], 'background')[0])
    .toMatchObject({ zoom: 0.5, x: -20, angle: 15 });
});

it('restringe o centro da câmera em cada amostra', () => {
  const keys = normalizeKeys([{ t: 1, x: -1, y: 120, zoom: 5, scale: 2, ease: 'linear' }], 'camera');
  expect(keys).toEqual([{ t: 1, id: 'k1', x: 0, y: 100, zoom: 4, ease: 'linear' }]);
  const track = { target: 'camera' as const, from: { x: 50, y: 50, zoom: 1 }, keys, duration: 1 };
  expect(cameraOf(sampleTrack(track, 0))).toBeUndefined();
  const back = normalizeKeys([{ ...keys[0], ease: 'back' }], 'camera');
  expect(sampleTrack({ ...track, keys: back }, 0.7)).toEqual({ x: 0, y: 100, zoom: 4 });
  expect(cameraOf(sampleTrack(track, 0.75))?.x).toBeCloseTo(50 / 3.25);
  expect(cameraOf(endOfTrack(track))).toEqual({ x: 12.5, y: 87.5, zoom: 4 });
});
