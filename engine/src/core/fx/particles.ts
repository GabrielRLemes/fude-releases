import { isHexColor } from './transitions';
import type { GraphRef, ParticleKind, StageLight, StageParticles } from '../types';

export const PARTICLE_PRESETS: Record<ParticleKind, { label: string; color: string; max: number }> = {
  rain: { label: 'Chuva', color: '#d6e6ff', max: 420 },
  snow: { label: 'Neve', color: '#ffffff', max: 240 },
  dust: { label: 'Poeira', color: '#ffeac4', max: 90 },
  petals: { label: 'Pétalas', color: '#ffbbd2', max: 70 },
  embers: { label: 'Faíscas', color: '#ffac55', max: 90 },
  image: { label: 'Imagem do projeto', color: '#ffffff', max: 70 },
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

export const defaultSway = (kind: unknown) => kind === 'rain' ? 0 : 1;

export interface Travel { time: number; wind: number }
export function advanceTravel(travel: Travel, seconds: number, p: Pick<StageParticles, 'speed' | 'wind'>) {
  travel.time += seconds * p.speed;
  travel.wind += seconds * p.speed * p.wind;
}

export interface ParticleClock extends Travel { elapsed: number }
export const particleClock = (): ParticleClock => ({ elapsed: 0, time: 0, wind: 0 });

/** Integra em passos fixos. A fração do último passo só vale para o quadro desenhado. */
export function travelAt(clock: ParticleClock, seconds: number, p: StageParticles, sample?: (s: number) => { speed?: number; wind?: number }): Travel {
  if (seconds < clock.elapsed) Object.assign(clock, particleClock());
  const at = (s: number) => sample ? { ...p, ...sample(s) } : p;
  const step = 1 / 60;
  // Sem animação, todo o intervalo tem velocidade constante. Uma trilha dura no máximo 60 s.
  if (!sample || seconds - clock.elapsed > 60) {
    const skip = seconds - clock.elapsed - (sample ? 60 : 0);
    advanceTravel(clock, skip, at(clock.elapsed));
    clock.elapsed += skip;
  }
  while (clock.elapsed + step <= seconds) {
    advanceTravel(clock, step, at(clock.elapsed + step / 2));
    clock.elapsed += step;
  }
  const shown = { time: clock.time, wind: clock.wind };
  advanceTravel(shown, seconds - clock.elapsed, at((seconds + clock.elapsed) / 2));
  return shown;
}

export function particleAt(p: StageParticles, index: number, seconds: number, out: Particle, travel?: Travel): void {
  const key = mix(p.seed + index);
  const depth = 0.45 + 0.55 * (key & 65535) / 65536;
  const phase = (key >>> 16) * (2 * Math.PI / 65536);
  const t = travel?.time ?? seconds * p.speed;
  const rain = p.kind === 'rain';
  const petal = p.kind === 'petals';
  const ember = p.kind === 'embers';
  const dust = p.kind === 'dust';
  const vy = rain ? 670 : petal ? 85 : ember ? -95 : dust ? -13 : 64;
  const vx = p.wind * (rain ? 330 : 135);
  const margin = rain ? 100 : 48;
  const turn = phase + t * (ember ? 2 : 0.6 + depth);
  const sway = (petal ? 32 : 14) * (p.sway ?? defaultSway(p.kind)) * Math.sin(turn);
  const direction = (p.direction ?? 0) * Math.PI / 180;
  const dx = (travel ? travel.wind * (rain ? 330 : 135) : vx * t) * depth;
  const dy = vy * t * depth;
  out.x = wrap(mix(key + 1) / 4294967296 * (1280 + margin * 2) + dx * Math.cos(direction) - dy * Math.sin(direction) + sway, 1280, margin);
  out.y = wrap(mix(key + 2) / 4294967296 * (720 + margin * 2) + dy * Math.cos(direction) + dx * Math.sin(direction), 720, margin);
  out.size = (p.kind === 'image' ? 20 : rain ? 2.2 : petal ? 8 : dust ? 2.2 : ember ? 3 : 4.4) * depth * p.size;
  out.angle = (rain ? Math.atan2(vy, vx) + direction : turn) + (p.spin ?? 0) * seconds * Math.PI / 180;
  out.alpha = (p.opacity ?? 1) * depth * (rain ? 0.7 : dust || ember ? 0.55 + 0.35 * Math.sin(turn) : 0.92);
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
  const opacity = bounded(d.opacity, 1, 0, 1);
  const direction = bounded(d.direction, 0, -360, 360);
  const sway = bounded(d.sway, defaultSway(d.kind), 0, 5);
  const spin = bounded(d.spin, 0, -720, 720);
  let seed = 2166136261;
  for (let i = 0; i < source.nodeId.length; i++)
    seed = Math.imul(seed ^ source.nodeId.charCodeAt(i), 16777619);
  return {
    kind: d.kind, source, seed: seed >>> 0,
    ...(d.kind === 'image' && typeof d.assetId === 'string' && d.assetId && { assetId: d.assetId }),
    ...(opacity !== 1 && { opacity }), ...(direction && { direction }), ...(sway !== defaultSway(d.kind) && { sway }), ...(spin && { spin }),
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
