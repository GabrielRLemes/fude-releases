import { isHexColor } from './transitions';
import type { EffectKind, EffectValue } from '../types';

export interface FxParamDef {
  key: 'intensity' | 'speed' | 'color';
  label: string;
  type: 'number' | 'color';
  min?: number;
  max?: number;
  step?: number;
  default: number | string;
}

export interface FxDef {
  kind: EffectKind;
  version: 1;
  label: string;
  target: 'character';
  params: FxParamDef[];
  /** Move a imagem, portanto fica em repouso no modo reduzido. */
  moving: boolean;
  flashy: boolean;
  layer: 'stack' | 'mask';
}

export const intensityParam = {
  key: 'intensity', label: 'Intensidade', type: 'number', min: 0, max: 1, step: 0.05, default: 0.5,
} satisfies FxParamDef;
export const speedParam = {
  key: 'speed', label: 'Velocidade', type: 'number', min: 0.1, max: 5, step: 0.1, default: 1,
} satisfies FxParamDef;
const colorParam: FxParamDef = { key: 'color', label: 'Cor', type: 'color', default: '#ffffff' };

function define(kind: EffectKind, label: string, options: {
  moving?: boolean; params?: FxParamDef[]; mask?: boolean; flashy?: boolean;
} = {}): FxDef {
  const params = options.params ?? [intensityParam, speedParam];
  return {
    kind, version: 1, label, target: 'character', params,
    moving: !!options.moving, flashy: !!options.flashy, layer: options.mask ? 'mask' : 'stack',
  };
}

const colored = [intensityParam, speedParam, colorParam];

export const FX_DEFS: Record<EffectKind, FxDef> = {
  shake: define('shake', 'Efeito: tremer', { moving: true }),
  pulse: define('pulse', 'Efeito: pulsar', { moving: true }),
  mono: define('mono', 'Efeito: preto e branco', { params: [intensityParam] }),
  sepia: define('sepia', 'Efeito: sépia', { params: [intensityParam] }),
  blur: define('blur', 'Efeito: desfocar'),
  float: define('float', 'Efeito: flutuar', { moving: true }),
  outline: define('outline', 'Efeito: contorno', { params: [{ ...intensityParam, label: 'Espessura' }, colorParam] }),
  glow: define('glow', 'Efeito: brilho', { params: colored }),
  tint: define('tint', 'Efeito: tingir', { params: colored, mask: true }),
  flash: define('flash', 'Efeito: piscar', { params: colored, mask: true, flashy: true }),
  breathe: define('breathe', 'Efeito: respirar', { moving: true }),
  silhouette: define('silhouette', 'Efeito: silhueta', { params: [{ ...colorParam, default: '#000000' }], mask: true }),
};

export function fxDef(kind: unknown): FxDef | null {
  return typeof kind === 'string' && Object.hasOwn(FX_DEFS, kind) ? FX_DEFS[kind as EffectKind] : null;
}

function clamp(value: unknown, param: { min: number; max: number; default: number }): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(param.min, Math.min(param.max, value)) : param.default;
}

/** A cor fica ausente em dados legados sem cor. O branco só é padrão de criação no catálogo. */
export function normalizeEffect(raw: unknown): EffectValue | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Record<string, unknown>;
  const def = fxDef(data.kind);
  if (!def) return null;
  if (def.kind === 'outline') return {
    kind: def.kind, intensity: clamp(data.intensity, intensityParam), speed: 1,
    color: isHexColor(data.color) ? data.color : '#ffffff',
  };
  if (def.kind === 'silhouette') {
    const color = typeof data.color === 'string' && data.color ? data.color : '#000000';
    return { kind: def.kind, intensity: 1, speed: 1, color };
  }
  if (def.kind === 'mono' || def.kind === 'sepia')
    return { kind: def.kind, intensity: clamp(data.intensity, intensityParam), speed: 1 };
  const effect: EffectValue = {
    kind: def.kind, intensity: clamp(data.intensity, intensityParam), speed: clamp(data.speed, speedParam),
  };
  if (typeof data.color === 'string' && data.color !== '') effect.color = data.color;
  return effect;
}

// O atalho da 0.7.0 oferece só estes cinco efeitos, nesta ordem.
export const QUICK_FX_OPTIONS = [
  { value: 'shake', label: 'Tremer' },
  { value: 'pulse', label: 'Pulsar' },
  { value: 'float', label: 'Flutuar' },
  { value: 'glow', label: 'Brilhar' },
  { value: 'blur', label: 'Desfocar' },
  { value: 'breathe', label: 'Respirar' },
  { value: 'silhouette', label: 'Silhueta' },
  { value: 'mono', label: 'Preto e branco' },
  { value: 'sepia', label: 'Sépia' },
] satisfies { value: EffectKind; label: string }[];

export function normalizeQuickEffect(data: Record<string, unknown>): EffectValue | null {
  if (!QUICK_FX_OPTIONS.some(option => option.value === data.quickFx)) return null;
  return normalizeEffect({ kind: data.quickFx, intensity: data.quickIntensity, speed: data.quickSpeed });
}

export interface Comfort { reduceMotion: boolean; noFlashes: boolean }
export const FULL_COMFORT: Comfort = { reduceMotion: false, noFlashes: false };

export function comfortOf(s: { motion?: number; flashes?: number } | null | undefined, systemReduced: boolean): Comfort {
  const reduceMotion = systemReduced || s?.motion === 0;
  return { reduceMotion, noFlashes: reduceMotion || s?.flashes === 0 };
}
