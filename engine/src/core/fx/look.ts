import type { LookTarget, LookValue } from '../types';
import { isHexColor } from './transitions';

export const NEUTRAL_LOOK: LookValue = {
  brightness: 1, contrast: 1, saturation: 1, sepia: 0,
  tint: '#ffffff', tintAmount: 0, vignette: 0, blur: 0,
};

const preset = (id: string, label: string, changes: Partial<LookValue> = {}) =>
  ({ id, label, value: { ...NEUTRAL_LOOK, ...changes } });

export const LOOK_PRESETS = [
  preset('normal', 'Normal'),
  preset('night', 'Noite', {
    brightness: 0.82, contrast: 1.06, saturation: 0.8, tint: '#3f5cc8', tintAmount: 0.7, vignette: 0.3,
  }),
  preset('sunset', 'Entardecer', {
    brightness: 0.96, saturation: 1.12, sepia: 0.18, tint: '#ff833e', tintAmount: 0.16,
  }),
  preset('morning', 'Manhã', { brightness: 1.1, contrast: 0.97, tint: '#a9d8ff', tintAmount: 0.4 }),
  preset('memory', 'Memória', { brightness: 0.93, saturation: 0.8, sepia: 0.7, vignette: 0.3 }),
  preset('mono', 'Preto e branco', { saturation: 0 }),
  preset('dream', 'Sonho', {
    brightness: 1.14, contrast: 0.88, tint: '#ffe5fa', tintAmount: 0.14, blur: 2,
  }),
  preset('blur', 'Fundo desfocado', { blur: 6 }),
  preset('custom', 'Personalizado'),
];

export const LOOK_LIMITS = {
  brightness: [0.2, 2], contrast: [0.2, 2], saturation: [0, 2], sepia: [0, 1],
  tintAmount: [0, 1], vignette: [0, 1], blur: [0, 20],
} as const;
const keys = Object.keys(LOOK_LIMITS) as (keyof typeof LOOK_LIMITS)[];

function clamp(v: unknown, min: number, max: number, fallback: number) {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
}

export function normalizeLook(data: Record<string, unknown>): {
  target: LookTarget; value: LookValue | null; fade: number;
} {
  const target = data.target === 'background' ? 'background' : 'world';
  const fade = clamp(data.fade, 0, Infinity, 0);
  const custom = data.preset === 'custom';
  const source = custom ? data : LOOK_PRESETS.find(p => p.id === data.preset)?.value ?? NEUTRAL_LOOK;
  const amount = custom ? 1 : clamp(data.intensity, 0, 1, 1);
  const value = { ...NEUTRAL_LOOK, tint: isHexColor(source.tint) ? source.tint : NEUTRAL_LOOK.tint };
  for (const key of keys) {
    const base = NEUTRAL_LOOK[key];
    const [min, max] = LOOK_LIMITS[key];
    const v = clamp(source[key], min, max, base);
    value[key] = amount === 1 ? v : base + (v - base) * amount;
  }
  const neutral = keys.every(k => value[k] === NEUTRAL_LOOK[k]);
  return { target, value: neutral ? null : value, fade };
}

export function validStageLook(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const entries = Object.entries(raw);
  return entries.length > 0 && entries.every(([target, v]) => {
    if (target !== 'world' && target !== 'background') return false;
    if (!v || typeof v !== 'object' || !isHexColor(v.tint) || Object.keys(v).length !== keys.length + 1) return false;
    return keys.every(key => {
      const [min, max] = LOOK_LIMITS[key];
      return Number.isFinite(v[key]) && v[key] >= min && v[key] <= max;
    });
  });
}
