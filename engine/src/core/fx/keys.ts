import type { KeyEase, MotionKey, MotionTrack, PoseValues, StageCamera } from '../types';
import { clampCamera } from './camera';
import { isHexColor } from './transitions';
import { fieldsOf, KEY_LIMITS, TARGETS } from './targets';
import type { KeyTarget } from '../types';
export { KEY_LIMITS, targetOf } from './targets';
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

export function fullColor(hex: string) {
  return hex.length === 4 ? '#' + [...hex.slice(1)].map(c => c + c).join('') : hex;
}
function mixColor(a: string, b: string, p: number) {
  const start = fullColor(a), end = fullColor(b);
  return '#' + [1, 3, 5].map(i => {
    const x = parseInt(start.slice(i, i + 2), 16);
    const y = parseInt(end.slice(i, i + 2), 16);
    return Math.round(clamp(x + (y - x) * p, [0, 255])).toString(16).padStart(2, '0');
  }).join('');
}

export function normalizeKeys(raw: unknown, target: KeyTarget): MotionKey[] {
  if (!Array.isArray(raw)) return [];
  const times = new Map<number, MotionKey>();
  const fields = fieldsOf(target);
  for (const item of raw.slice(0, KEY_LIMITS.count)) {
    if (!item || !Number.isFinite(item.t)) continue;
    const t = Math.round(clamp(item.t, KEY_LIMITS.time) * 100) / 100;
    const pose: PoseValues = {};
    for (const field of fields) {
      const value = item[field];
      if (field === 'color') {
        if (isHexColor(value)) pose.color = value;
        continue;
      }
      if (!Number.isFinite(value)) continue;
      pose[field] = clamp(value, TARGETS[target].fields[field]!.limits);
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
  const fields = fieldsOf(track.target);
  for (const field of fields) {
    let start = 0;
    for (const key of track.keys) {
      const value = key[field];
      if (value === undefined) continue;
      if (key.t <= t) {
        Object.assign(pose, { [field]: value });
        start = key.t;
        continue;
      }
      const from = pose[field];
      if (from !== undefined) {
        const p = easeAt(key.ease, (t - start) / (key.t - start));
        if (field === 'color') pose.color = mixColor(String(from), String(value), p);
        else pose[field] = clamp(Number(from) + (Number(value) - Number(from)) * p, TARGETS[track.target].fields[field]!.limits);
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
