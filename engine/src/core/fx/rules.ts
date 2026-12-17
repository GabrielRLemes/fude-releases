import { barDefaults, sides } from './targets';
import { bounded } from './particles';
import { isHexColor } from './transitions';
import type { GraphRef, MaskShape, RulePattern, StageMask } from '../types';

export const RULE_W = 320, RULE_H = 180;
export const RULE_PATTERNS: Record<RulePattern, string> = {
  diagonal: 'Diagonal', clock: 'Relógio', blinds: 'Persianas', dots: 'Bolinhas', clouds: 'Nuvens', spiral: 'Espiral',
};

function stretch(values: Float32Array): Uint8Array {
  let min = Infinity, max = -Infinity;
  for (const v of values) {
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  const scale = max === min ? 0 : 255 / (max - min);
  return Uint8Array.from(values, v => Math.round((v - min) * scale));
}

export function ruleTable(pattern: RulePattern): Uint8Array {
  const values = new Float32Array(RULE_W * RULE_H);
  for (let i = 0; i < values.length; i++) {
    const x = i % RULE_W, y = Math.floor(i / RULE_W);
    const dx = x + 0.5 - RULE_W / 2, dy = y + 0.5 - RULE_H / 2;
    switch (pattern) {
      case 'diagonal': values[i] = x + y; break;
      case 'clock': values[i] = (1 + Math.atan2(dx, -dy) / (2 * Math.PI)) % 1; break;
      case 'blinds': values[i] = y % 20 + x / RULE_W; break;
      case 'dots': {
        // Cada fileira começa um pouco depois, sem deformar os círculos.
        const cell = Math.floor(y / 20) * (RULE_W / 20) + Math.floor(x / 20);
        values[i] = Math.hypot(x % 20 - 9.5, y % 20 - 9.5) + cell / 80;
        break;
      }
      case 'clouds':
        values[i] = Math.sin(x / 22 + Math.cos(y / 16)) + Math.cos(y / 13 + Math.sin(x / 18))
          + 0.45 * Math.sin((x + y) / 7) + 0.2 * Math.cos(x / 4 - y / 3);
        break;
      case 'spiral': values[i] = (1 + Math.atan2(dx, -dy) / (2 * Math.PI) + Math.hypot(dx, dy) / 70) % 1; break;
    }
  }
  return stretch(values);
}

export function tableFromPixels(rgba: Uint8ClampedArray): Uint8Array {
  const values = new Float32Array(rgba.length / 4);
  for (let i = 0, j = 0; i < values.length; i++, j += 4) {
    values[i] = rgba[j + 3] === 0 ? 256 : rgba[j]! * 0.2126 + rgba[j + 1]! * 0.7152 + rgba[j + 2]! * 0.0722;
  }
  return stretch(values);
}

export function ruleAlpha(table: Uint8Array, progress: number, soft: number, invert: boolean, out: Uint8ClampedArray): void {
  // Centros dos 256 intervalos evitam pixels acesos no início ou apagados no fim.
  const width = soft * 256;
  const edge = progress * (256 + width);
  for (let i = 0, j = 3; i < table.length; i++, j += 4) {
    const distance = edge - ((invert ? 255 - table[i]! : table[i]!) + 0.5);
    out[j] = distance <= 0 ? 0 : distance >= width ? 255 : 255 * distance / width;
  }
}

export const MASK_SHAPES: Record<MaskShape, string> = {
  bars: 'Faixas de cinema', circle: 'Círculo', keyhole: 'Fechadura', binoculars: 'Binóculo', eye: 'Olho', image: 'Imagem',
};

export function maskShape(shape: unknown): shape is MaskShape {
  return typeof shape === 'string' && Object.hasOwn(MASK_SHAPES, shape);
}

export function maskDuration(value: unknown): number {
  return bounded(value, 0.6, 0, 60);
}

export function stageMask(d: Record<string, unknown>, source: GraphRef): StageMask | undefined {
  if (!maskShape(d.shape)) return;
  const size = d.shape === 'bars' ? bounded(d.size, 12, 0, 50) : bounded(d.size, 60, 0, 200);
  const defaults = barDefaults(size);
  const bars: Partial<StageMask> = {};
  if (d.shape === 'bars') for (const side of sides) {
    const value = bounded(d[side], defaults[side], 0, 100);
    if (value !== defaults[side]) bars[side] = value;
  }
  return {
    shape: d.shape, source,
    assetId: d.shape === 'image' && typeof d.assetId === 'string' && d.assetId ? d.assetId : null,
    x: bounded(d.x, 50, 0, 100), y: bounded(d.y, 50, 0, 100),
    // 0 = olho fechado; faixas de 50 cobrem a tela toda
    size, ...bars,
    ...((d.ease === 'linear' || d.ease === 'in' || d.ease === 'out') && { ease: d.ease }),
    color: isHexColor(d.color) ? d.color : '#000000', strength: bounded(d.strength, 1, 0, 1),
    duration: maskDuration(d.duration), untilScene: d.untilScene !== false,
  };
}
