import { isHexColor } from './transitions';
import type { GraphRef, ParticleKind, StageLight, StageParticles } from '../types';

export const PARTICLE_PRESETS: Record<ParticleKind, { label: string; color: string; max: number }> = {
  rain: { label: 'Chuva', color: '#d6e6ff', max: 420 },
  snow: { label: 'Neve', color: '#ffffff', max: 240 },
  dust: { label: 'Poeira', color: '#ffeac4', max: 90 },
  petals: { label: 'Pétalas', color: '#ffbbd2', max: 70 },
  embers: { label: 'Faíscas', color: '#ffac55', max: 90 },
};

export function particleCount(p: StageParticles): number {
  const max = PARTICLE_PRESETS[p.kind].max;
  return Math.max(1, Math.min(max, Math.round(max * p.density)));
}

export interface Particle {
  x: number;
  y: number;
  size: number;
  /** Radianos a partir de +x, no sentido do canvas. */
  angle: number;
  alpha: number;
  tail: number;
}

// Mistura inteiros de 32 bits. Cada canal depende só da semente e do índice.
function mix(n: number): number {
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
  return (n ^ (n >>> 16)) >>> 0;
}

function wrap(value: number, extent: number, margin: number): number {
  // Até o traço mais comprido já saiu inteiro quando volta pelo outro lado.
  const period = extent + margin * 2;
  return value - Math.floor(value / period) * period - margin;
}

export function particleAt(p: StageParticles, index: number, seconds: number, out: Particle): void {
  const key = mix(p.seed + index);
  const depth = 0.45 + 0.55 * (key & 65535) / 65536;
  const phase = (key >>> 16) * (2 * Math.PI / 65536);
  const t = seconds * p.speed;
  const rain = p.kind === 'rain';
  const petal = p.kind === 'petals';
  const ember = p.kind === 'embers';
  const dust = p.kind === 'dust';
  const vy = rain ? 670 : petal ? 85 : ember ? -95 : dust ? -13 : 64;
  const vx = p.wind * (rain ? 330 : 135);
  const margin = rain ? 100 : 48;
  const turn = phase + t * (ember ? 2 : 0.6 + depth);
  const sway = rain ? 0 : (petal ? 32 : 14) * Math.sin(turn);
  out.x = wrap(mix(key + 1) / 4294967296 * (1280 + margin * 2) + vx * t * depth + sway, 1280, margin);
  out.y = wrap(mix(key + 2) / 4294967296 * (720 + margin * 2) + vy * t * depth, 720, margin);
  out.size = (rain ? 2.2 : petal ? 8 : dust ? 2.2 : ember ? 3 : 4.4) * depth * p.size;
  out.angle = rain ? Math.atan2(vy, vx) : turn;
  out.alpha = depth * (rain ? 0.7 : dust || ember ? 0.55 + 0.35 * Math.sin(turn) : 0.92);
  out.tail = rain ? 48 * p.size * depth : 0;
}

export function bounded(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

export function fadeDuration(value: unknown): number {
  return bounded(value, 1, 0, 60);
}

export function particleKind(kind: unknown): kind is ParticleKind {
  return typeof kind === 'string' && Object.prototype.hasOwnProperty.call(PARTICLE_PRESETS, kind);
}

export function stageParticles(d: Record<string, unknown>, source: GraphRef): StageParticles | undefined {
  if (!particleKind(d.kind)) return;
  let seed = 2166136261;
  for (let i = 0; i < source.nodeId.length; i++)
    seed = Math.imul(seed ^ source.nodeId.charCodeAt(i), 16777619);
  return {
    kind: d.kind, source, seed: seed >>> 0,
    density: bounded(d.density, 0.5, 0.05, 1), speed: bounded(d.speed, 1, 0.25, 3),
    wind: bounded(d.wind, 0.15, -1, 1), size: bounded(d.size, 1, 0.5, 2),
    color: isHexColor(d.color) ? d.color : PARTICLE_PRESETS[d.kind].color,
    behind: d.behind === true, untilScene: d.untilScene !== false, duration: fadeDuration(d.duration),
  };
}

export function stageLight(d: Record<string, unknown>, source: GraphRef): StageLight | undefined {
  if (d.kind !== 'halo' && d.kind !== 'rays') return;
  return {
    kind: d.kind, source, x: bounded(d.x, 75, 0, 100), y: bounded(d.y, 20, 0, 100),
    size: bounded(d.size, 60, 10, 150), intensity: bounded(d.intensity, 0.6, 0, 1),
    color: isHexColor(d.color) ? d.color : '#ffe2a8',
    untilScene: d.untilScene !== false, duration: fadeDuration(d.duration),
  };
}
