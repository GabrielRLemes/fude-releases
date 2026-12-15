import { isHexColor } from './fx/transitions';
import type { CardValue, GNode, Graph } from './types';

export const CARD_TYPES: readonly string[] = ['titleCard', 'passage', 'credits', 'end'];
export const CARD_LIMITS = { dim: [0, 1], fade: [0, 10], seconds: [0, 600] } as const;
const layouts = ['full', 'band', 'corner'] as const;
const corners = ['topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as const;
const backs = ['color', 'image', 'scene'] as const;
const entries = ['none', 'fade', 'rise', 'zoom', 'reveal'] as const;
const indicators = ['none', 'dots', 'bar'] as const;

export function cardDefaults(type: string) {
  const style = {
    back: 'color', bgAssetId: null, backColor: '#0b0d14', dim: 0.55,
    textColor: '#ffffff', enter: 'fade', fade: 0.6,
  };
  if (type === 'end') return {
    ...style, title: 'FIM', showName: true, text: '', back: 'scene', backColor: '#000000', dim: 0.7, enter: 'none',
  };
  const timed = { ...style, seconds: 3, manual: false };
  if (type === 'credits') return { ...timed, seconds: 4 };
  if (type === 'passage') return { ...timed, title: '', text: '', indicator: 'dots' };
  return { ...timed, layout: 'full', corner: 'topLeft', kicker: '', title: '{capitulo}', subtitle: '' };
}

function option<T extends string>(values: readonly T[], value: unknown, fallback: T): T {
  return values.includes(value as T) ? value as T : fallback;
}
function bounded(key: keyof typeof CARD_LIMITS, value: unknown, fallback: number) {
  const [min, max] = CARD_LIMITS[key];
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

export function cardSeconds(node: GNode) {
  return bounded('seconds', node.data.seconds, node.type === 'credits' ? 4 : 3);
}

export function cardOf(graph: Graph, node: GNode,
  text = (s: string) => s.replaceAll('{capitulo}', () => graph.name), index = 0): CardValue | null {
  if (!CARD_TYPES.includes(node.type)) return null;
  const kind = node.type === 'titleCard' ? 'title' : node.type as CardValue['kind'];
  const d = node.data;
  const defaults = cardDefaults(node.type);
  const pages = Array.isArray(d.pages) ? d.pages : [];
  const source = kind === 'credits' ? pages[index] : d;
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
  const line = (v: unknown, fallback = '') => text(typeof v === 'string' ? v : fallback);
  const layout = kind === 'title' ? option(layouts, d.layout, 'full') : 'full';
  const back = option(backs, d.back, kind === 'end' ? 'scene' : 'color');
  return {
    kind, layout, corner: option(corners, d.corner, 'topLeft'),
    kicker: kind === 'title' ? line(d.kicker) : '',
    title: line(source.title, kind === 'end' ? 'FIM' : kind === 'title' ? '{capitulo}' : ''),
    subtitle: kind === 'end' && d.showName !== false ? line(d.name) : kind === 'title' ? line(d.subtitle) : '',
    text: kind === 'title' ? '' : line(source.text),
    back, assetId: layout === 'full' && back === 'image' && typeof d.bgAssetId === 'string' && d.bgAssetId ? d.bgAssetId : null,
    backColor: isHexColor(d.backColor) ? d.backColor : defaults.backColor,
    dim: bounded('dim', d.dim, defaults.dim),
    textColor: isHexColor(d.textColor) ? d.textColor : defaults.textColor,
    enter: option(entries, d.enter, kind === 'end' ? 'none' : 'fade'), fade: bounded('fade', d.fade, defaults.fade),
    indicator: kind === 'passage' ? option(indicators, d.indicator, 'dots') : 'none',
    manual: kind !== 'end' && d.manual === true,
    ...(kind === 'credits' && { page: { index, total: pages.length } }),
  };
}

export function validCard(value: unknown): value is CardValue {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const c = value as CardValue;
  const p = c.page;
  return ['title', 'passage', 'credits', 'end'].includes(c.kind)
    && layouts.includes(c.layout) && (c.kind === 'title' || c.layout === 'full') && corners.includes(c.corner)
    && [c.kicker, c.title, c.subtitle, c.text].every(s => typeof s === 'string')
    && backs.includes(c.back) && (c.assetId === null || (typeof c.assetId === 'string' && !!c.assetId && c.back === 'image' && c.layout === 'full'))
    && isHexColor(c.backColor) && isHexColor(c.textColor)
    && bounded('dim', c.dim, NaN) === c.dim && bounded('fade', c.fade, NaN) === c.fade
    && entries.includes(c.enter) && indicators.includes(c.indicator) && typeof c.manual === 'boolean'
    && (c.kind !== 'credits' ? p === undefined : !!p && Number.isSafeInteger(p.index)
      && Number.isSafeInteger(p.total) && p.index >= 0 && p.index < p.total);
}
