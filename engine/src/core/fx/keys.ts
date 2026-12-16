import type { KeyEase, MotionKey, MotionTrack, PoseValues, StageCamera } from '../types';
import { CAMERA_LIMITS, clampCamera } from './camera';

export const KEY_LIMITS = {
  time: CAMERA_LIMITS.duration, count: 40,
  x: [-50, 150], y: [-50, 150], scale: [0.1, 4], opacity: [0, 1], angle: [-720, 720],
  cameraX: [0, 100], cameraY: [0, 100], zoom: CAMERA_LIMITS.zoom,
} as const;

const fields = ['x', 'y', 'scale', 'opacity', 'angle', 'zoom'] as const;
const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.max(lo, Math.min(hi, v));

export function easeAt(ease: KeyEase, p: number): number {
  if (p >= 1) return 1;
  if (!(p > 0)) return 0;
  if (ease === 'linear') return p;
  if (ease === 'hold') return 0;
  if (ease === 'back') return 1 + 2.70158 * (p - 1) ** 3 + 1.70158 * (p - 1) ** 2;
  // CSS ease-in, ease-out e ease-in-out. Inverta x(u) antes de ler y(u).
  const x1 = ease === 'out' ? 0 : 0.42;
  const x2 = ease === 'in' ? 1 : 0.58;
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) {
    const u = (lo + hi) / 2;
    const x = 3 * u * (1 - u) * ((1 - u) * x1 + u * x2) + u ** 3;
    if (x === p) return u * u * (3 - 2 * u);
    if (x < p) lo = u;
    else hi = u;
  }
  const u = (lo + hi) / 2;
  return u * u * (3 - 2 * u);
}

function limitsOf(field: keyof PoseValues, camera: boolean) {
  if (camera && field === 'x') return KEY_LIMITS.cameraX;
  if (camera && field === 'y') return KEY_LIMITS.cameraY;
  return KEY_LIMITS[field];
}

export function normalizeKeys(raw: unknown, target: 'character' | 'camera'): MotionKey[] {
  if (!Array.isArray(raw)) return [];
  const times = new Map<number, MotionKey>();
  const camera = target === 'camera';
  for (const item of raw.slice(0, KEY_LIMITS.count)) {
    if (!item || !Number.isFinite(item.t)) continue;
    const t = Math.round(clamp(item.t, KEY_LIMITS.time) * 100) / 100;
    const pose: PoseValues = {};
    for (const field of fields) {
      if (camera ? !['x', 'y', 'zoom'].includes(field) : field === 'zoom') continue;
      const value = item[field];
      if (!Number.isFinite(value)) continue;
      pose[field] = clamp(value, limitsOf(field, camera));
    }
    if (!Object.keys(pose).length) continue;
    const ease = ['linear', 'in', 'out', 'hold', 'back'].includes(item.ease) ? item.ease : 'smooth';
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    times.set(t, { ...times.get(t), ...pose, id, t, ease });
  }
  const keys = [...times.values()].sort((a, b) => a.t - b.t);
  const used = new Set<string>();
  let next = 1;
  for (const key of keys) {
    if (!key.id || used.has(key.id)) {
      while (keys.some(k => k.id === 'k' + next)) next++;
      key.id = 'k' + next++;
    }
    used.add(key.id);
  }
  return keys;
}

export function sampleTrack(track: MotionTrack, t: number): PoseValues {
  const pose = { ...track.from };
  if (!(t >= 0)) return pose;
  for (const field of fields) {
    let start = 0;
    for (const key of track.keys) {
      const value = key[field];
      if (value === undefined) continue;
      if (key.t <= t) {
        pose[field] = value;
        start = key.t;
        continue;
      }
      const from = pose[field];
      if (from !== undefined) {
        const p = easeAt(key.ease, (t - start) / (key.t - start));
        pose[field] = clamp(from + (value - from) * p, limitsOf(field, track.from.zoom !== undefined));
      }
      break;
    }
  }
  return pose;
}

export function endOfTrack(track: MotionTrack): PoseValues {
  return sampleTrack(track, track.duration);
}

export function cameraOf(v: PoseValues): StageCamera | undefined {
  return clampCamera(v.x ?? 50, v.y ?? 50, v.zoom ?? 1);
}
