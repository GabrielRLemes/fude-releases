import { expect, it } from 'vitest';
import type { MotionKey, MotionTrack, PoseValues } from '../core/types';
import { bodyTransform, runEnd, sampleRun, sideAt, startRun } from './tracks';

const track = (from: PoseValues, ...keys: Partial<MotionKey>[]): MotionTrack => ({
  target: 'character',
  from, keys: keys.map((k, i) => ({ id: `k${i}`, t: 1, ease: 'linear', ...k })), duration: keys.at(-1)!.t ?? 1,
});

it('trocar no meio parte de onde esta, e o campo que a nova trilha nao mexe continua na antiga', () => {
  const a = startRun(track({ x: 0, opacity: 1 }, { t: 4, x: 100, opacity: 0 }), 0, [1, 1]);
  expect(sampleRun(a, 1000)).toEqual({ x: 25, opacity: 0.75 });
  // o estado do jogo ja esta no fim da antiga: from traz opacity 0
  const b = startRun(track({ x: 100, opacity: 0 }, { t: 1, x: 0 }), 1000, [1, 1], a);
  expect(sampleRun(b, 1000)).toEqual({ x: 25, opacity: 0.75 });
  expect(sampleRun(b, 1500)).toEqual({ x: 12.5, opacity: 0.625 });
  expect(sampleRun(b, 2000)).toEqual({ x: 0, opacity: 0.5 });
  expect(runEnd(b)).toBe(4000);
  expect(sampleRun(b, 4000)).toEqual({ x: 0, opacity: 0 });
});

it('trilha de duracao zero so corta o que ela mexe', () => {
  const a = startRun(track({ x: 0, opacity: 1 }, { t: 4, x: 100, opacity: 0 }), 0, [1, 1]);
  const b = startRun(track({ x: 100, opacity: 0 }, { t: 0, x: 20 }), 1000, [1, 1], a);
  expect(sampleRun(b, 1000)).toEqual({ x: 20, opacity: 0.75 });
  expect(sampleRun(b, 2000)).toEqual({ x: 20, opacity: 0.5 });
  expect(runEnd(b)).toBe(4000);
});

it('virada em curso segue quando a trilha nova nao muda o lado, e volta de onde esta quando muda', () => {
  const a = startRun(track({ x: 0 }, { t: 4, x: 100 }), 0, [1, -1]);
  expect(sideAt(a, 1000)).toBe(0.5);
  const b = startRun(track({ x: 100 }, { t: 1, x: 0 }), 1000, [-1, -1], a);
  expect([1000, 2000, 4000].map((t) => sideAt(b, t))).toEqual([0.5, 0, -1]);
  const c = startRun(track({ x: 100 }, { t: 1, x: 0 }), 1000, [-1, 1], a);
  expect([1000, 1500, 2000].map((t) => sideAt(c, t))).toEqual([0.5, 0.75, 1]);
  const d = startRun(track({ x: 100 }, { t: 0, x: 0 }), 1000, [-1, 1], a);
  expect(sideAt(d, 1000)).toBe(1);
  expect(sideAt(startRun(track({ x: 0 }, { x: 1 }), 0, [1, 1]), 0)).toBeUndefined();
});

it('remove elos encerrados sem reativar propriedades substituídas', () => {
  const a = startRun(track({ x: 0, opacity: 1 }, { t: 5, x: 100, opacity: 0 }), 0, [1, 1]);
  const b = startRun(track({ x: 100, opacity: 0 }, { t: 1, x: 30 }), 1000, [1, 1], a);
  const c = startRun(track({ x: 30, opacity: 0, angle: 0 }, { angle: 90 }), 2500, [1, 1], b);
  expect(c.prev?.track).toBe(a.track);
  expect(sampleRun(c, 3000)).toMatchObject({ x: 30, opacity: 0.4, angle: 45 });
  expect(startRun(a.track, 5100, [1, 1], c).prev).toBeUndefined();
});

it('giro pelo meio do corpo; sem giro, a mesma transformacao de antes', () => {
  expect(bodyTransform(1.5, 0, -1)).toBe('scale(1.5) scaleX(-1)');
  expect(bodyTransform(1, 90, 1)).toContain('rotate(90deg)');
});
