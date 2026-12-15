import { isHexColor } from '../fx/transitions';
import type { GNode, StageText, TextPlace, TextReveal } from '../types';

export const MAX_TEXTS = 6;
export const textName = (name: unknown) => typeof name === 'string' ? name.trim() : '';
export const isReveal = (v: unknown): v is TextReveal => v === 'type' || v === 'fade' || v === 'rise' || v === 'word';
export const isPlace = (v: unknown): v is TextPlace => v === 'center' || v === 'bottom' || v === 'top';

const limit = (v: unknown, fallback: number, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

export const textDuration = (v: unknown) => limit(v, 0.5, 0, 30);

export function textOptions(d: GNode['data']): Omit<StageText, 'text' | 'style' | 'source'> {
  return {
    name: textName(d.name) || 'Texto',
    x: limit(d.x, 50, 0, 100),
    y: limit(d.y, 50, 0, 100),
    width: limit(d.width, 80, 1, 100),
    align: d.align === 'left' || d.align === 'right' ? d.align : 'center',
    size: limit(d.size, 40, 12, 120),
    color: isHexColor(d.color) ? d.color : '#ffffff',
    back: isHexColor(d.back) ? d.back : '#000000',
    backOpacity: limit(d.backOpacity, 0, 0, 1),
    enter: d.enter === 'none' || d.enter === 'rise' || d.enter === 'type' ? d.enter : 'fade',
    duration: textDuration(d.duration),
    untilScene: d.untilScene !== false,
  };
}

export function validTexts(texts: unknown): texts is StageText[] {
  if (!Array.isArray(texts) || !texts.length || texts.length > MAX_TEXTS) return false;
  const names = new Set<string>();
  for (const t of texts) {
    if (!t || typeof t !== 'object' || typeof t.text !== 'string' || !t.text.trim()
      || typeof t.source?.graphId !== 'string' || typeof t.source.nodeId !== 'string' || names.has(t.name)) return false;
    names.add(t.name);
    if (Object.entries(textOptions(t)).some(([k, v]) => t[k] !== v)) return false;
    const s = t.style;
    if (s !== null && (!s || typeof s !== 'object' || Array.isArray(s)
      || [s.font, s.color, s.outline].some(v => v !== undefined && typeof v !== 'string')
      || (s.size !== undefined && (!Number.isFinite(s.size) || s.size < 0.25 || s.size > 4)))) return false;
  }
  return true;
}
