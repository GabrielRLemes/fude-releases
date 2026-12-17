// Marcacao de texto rico estilo BBCode (D6). Puro e tolerante: tag invalida vira texto literal.
//
// Spans: [b] [i] [u] [s] [color=#hex|nome] [size=1.5] [font=nome] [neon=#hex,intensidade] [glow=intensidade]
//        [wave=altura,velocidade] [shake=intensidade] [bounce=altura,velocidade] [rainbow=velocidade] [speed=2]  ...  [/tag]
//        Parametros sao opcionais; faltando, usa o padrao (FX_DEFAULTS).
// Self:  [pause=0.5]
// Escape: [[ vira "[" literal.

export type AnimFx = 'wave' | 'shake' | 'bounce' | 'rainbow';

export interface GlyphStyle {
  censor?: 'shuffle' | 'simbolos' | 'barra';
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  color: string | null;
  size: number;
  font: string | null;
  neon: string | null;
  glow: boolean;
  anim: AnimFx[];
  /** parametros numericos dos efeitos (sempre preenchidos com padrao) */
  fx: FxParams;
}

export interface FxParams {
  waveH: number; // px
  waveS: number; // multiplicador de velocidade
  shake: number; // px
  bounceH: number;
  bounceS: number;
  rainbowS: number;
  neonI: number; // multiplicador do brilho
  glowI: number;
}

export const FX_DEFAULTS: FxParams = { waveH: 8, waveS: 1, shake: 1.5, bounceH: 10, bounceS: 1, rainbowS: 1, neonI: 1, glowI: 1 };

/** limites por parametro: [min, max] */
const FX_LIMITS = { h: [0, 60], s: [0.1, 10], i: [0, 5] } as const;
const num = (v: string | undefined, lim: readonly [number, number]): number | null => {
  if (v === undefined || v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= lim[0] && n <= lim[1] ? n : NaN;
};
/** valida e le "a,b" com limites; null = ausente; undefined = invalido */
function nums(value: string | undefined, lims: (readonly [number, number])[]): (number | null)[] | undefined {
  const parts = value === undefined ? [] : value.split(',');
  if (parts.length > lims.length) return undefined;
  const out = lims.map((l, k) => num(parts[k], l));
  return out.some((n) => Number.isNaN(n)) ? undefined : out;
}

export interface Glyph {
  ch: string;
  /** Só no primeiro símbolo do trecho. */
  censorLength?: number;
  style: GlyphStyle;
  /** multiplicador de velocidade da digitacao neste caractere */
  speed: number;
  /** pausa (s) antes de mostrar este caractere */
  pauseBefore: number;
}

export interface ParsedText {
  glyphs: Glyph[];
  /** pausa no fim (tags [pause] apos o ultimo caractere) */
  trailingPause: number;
}

const SPAN_TAGS = new Set(['b', 'i', 'u', 's', 'color', 'size', 'font', 'neon', 'glow', 'wave', 'shake', 'bounce', 'rainbow', 'speed', 'censor']);
const NEEDS_VALUE = new Set(['color', 'size', 'font', 'speed']);
const COLOR_RE = /^(#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,20})$/;

const GRAWLIX = '#@$%&!*';
type Frame = { name: string; censor?: { bar: boolean; first?: Glyph }; apply: (s: GlyphStyle, sp: { speed: number }) => void };

function validValue(name: string, value: string | undefined): boolean {
  if (NEEDS_VALUE.has(name) && (value === undefined || value === '')) return false;
  if (value === undefined) return true;
  switch (name) {
    case 'censor': return value === 'barra' || value === 'simbolos';
    case 'color':
      return COLOR_RE.test(value);
    case 'neon': {
      const [c, i, extra] = value.split(',');
      return extra === undefined && COLOR_RE.test(c ?? '') && nums(i, [FX_LIMITS.i]) !== undefined;
    }
    case 'wave':
    case 'bounce':
      return nums(value, [FX_LIMITS.h, FX_LIMITS.s]) !== undefined;
    case 'shake':
      return nums(value, [FX_LIMITS.h]) !== undefined;
    case 'rainbow':
      return nums(value, [FX_LIMITS.s]) !== undefined;
    case 'glow':
      return nums(value, [FX_LIMITS.i]) !== undefined;
    case 'size': {
      const n = Number(value);
      return Number.isFinite(n) && n >= 0.25 && n <= 4;
    }
    case 'speed': {
      const n = Number(value);
      return Number.isFinite(n) && n >= 0.1 && n <= 10;
    }
    case 'font':
      return /^[\w\s-]{1,40}$/.test(value);
    case 'pause': {
      const n = Number(value);
      return Number.isFinite(n) && n >= 0 && n <= 10;
    }
    default:
      // tags sem valor nao aceitam valor
      return false;
  }
}

function makeFrame(name: string, value: string | undefined): Frame {
  return {
    name,
    censor: name === 'censor' ? { bar: value === 'barra' } : undefined,
    apply: (s, sp) => {
      switch (name) {
        case 'censor': s.censor = value === 'barra' || value === 'simbolos' ? value : 'shuffle'; break;
        case 'b': s.bold = true; break;
        case 'i': s.italic = true; break;
        case 'u': s.underline = true; break;
        case 's': s.strike = true; break;
        case 'color': s.color = value!; break;
        case 'size': s.size *= Number(value); break;
        case 'font': s.font = value!; break;
        case 'neon': {
          const [c, i] = (value ?? '#00ffff').split(',');
          s.neon = c!;
          s.fx.neonI = nums(i, [FX_LIMITS.i])?.[0] ?? FX_DEFAULTS.neonI;
          break;
        }
        case 'glow':
          s.glow = true;
          s.fx.glowI = nums(value, [FX_LIMITS.i])?.[0] ?? FX_DEFAULTS.glowI;
          break;
        case 'wave':
        case 'shake':
        case 'bounce':
        case 'rainbow': {
          if (!s.anim.includes(name)) s.anim.push(name);
          if (name === 'wave') {
            const [h, sp2] = nums(value, [FX_LIMITS.h, FX_LIMITS.s]) ?? [];
            s.fx.waveH = h ?? FX_DEFAULTS.waveH;
            s.fx.waveS = sp2 ?? FX_DEFAULTS.waveS;
          } else if (name === 'bounce') {
            const [h, sp2] = nums(value, [FX_LIMITS.h, FX_LIMITS.s]) ?? [];
            s.fx.bounceH = h ?? FX_DEFAULTS.bounceH;
            s.fx.bounceS = sp2 ?? FX_DEFAULTS.bounceS;
          } else if (name === 'shake') s.fx.shake = nums(value, [FX_LIMITS.h])?.[0] ?? FX_DEFAULTS.shake;
          else s.fx.rainbowS = nums(value, [FX_LIMITS.s])?.[0] ?? FX_DEFAULTS.rainbowS;
          break;
        }
        case 'speed': sp.speed *= Number(value); break;
      }
    },
  };
}

const baseStyle = (): GlyphStyle => ({
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  color: null,
  size: 1,
  font: null,
  neon: null,
  glow: false,
  anim: [],
  fx: { ...FX_DEFAULTS },
});

const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const cjk = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\u30fc\uff01-\uff60]/u;

/** Intervalos [start, end) em glifos. A marcação não separa palavras. */
export function wordSpans(glyphs: Glyph[]): { start: number; end: number }[] {
  const spans = [];
  let i = 0;
  while (i < glyphs.length) {
    const start = i;
    const ch = glyphs[i++]!.ch;
    if (/\s/u.test(ch)) continue;
    if (!cjk.test(ch)) {
      while (i < glyphs.length && !/\s/u.test(glyphs[i]!.ch) && !cjk.test(glyphs[i]!.ch)) i++;
    }
    spans.push({ start, end: i });
  }
  return spans;
}

const TAG = /^(\/)?([a-z]+)(?:=(.*))?$/;

/** Usa a mesma gramática do renderizador para conferir traduções sem criar glifos. */
export function markupTags(text: string) {
  const tags: string[] = [], broken: string[] = [], stack: string[] = [];
  for (const [raw] of text.matchAll(/\[\[|\[[^\]]*\]/g)) {
    if (raw === '[[') continue;
    const m = TAG.exec(raw.slice(1, -1));
    const name = m?.[2];
    if (!name || (!SPAN_TAGS.has(name) && name !== 'pause')) continue;
    if (m[1]) {
      if (m[3] !== undefined || stack.at(-1) !== name) broken.push(raw);
      else stack.pop();
    } else if (!validValue(name, m[3]) || (name === 'pause' && m[3] === undefined)) broken.push(raw);
    else {
      tags.push(raw);
      if (name !== 'pause') stack.push(name);
    }
  }
  for (const name of stack) broken.push('[/' + name + ']');
  return { tags, broken };
}

/** O cursor usa índices UTF-16. Dentro de um token, avança até o fim dele. */
export function splitLine(text: string, at: number): [string, string] {
  if (at <= 0) return ['', text];
  if (at >= text.length) return [text, ''];
  const part = segmenter?.segment(text).containing(at);
  if (part && part.index < at) at = part.index + part.segment.length;
  else if (!segmenter && /[\uDC00-\uDFFF]/.test(text[at]!)) at++;
  const stack: { name: string; raw: string }[] = [];
  const tokens = /\[\[|\[[^\[\]{}]*\]|\{[A-Za-z_]\w*\}/g;
  for (const token of text.matchAll(tokens)) {
    const start = token.index!;
    if (start >= at) break;
    const raw = token[0];
    const m = TAG.exec(raw.slice(1, -1));
    const name = m?.[2] ?? '';
    if (raw.startsWith('[') && raw !== '[[') {
      if (!m) continue;
      if (m[1]) {
        const idx = stack.map(t => t.name).lastIndexOf(name);
        if (idx < 0 || m[3] !== undefined) continue;
        stack.splice(idx);
      } else if (SPAN_TAGS.has(name) && validValue(name, m[3])) stack.push({ name, raw });
      else if (name !== 'pause' || m[3] === undefined || !validValue(name, m[3])) continue;
    }
    at = Math.max(at, start + raw.length);
  }
  if (at >= text.length) return [text, ''];
  const open = stack.map(t => t.raw).join('');
  const close = stack.reverse().map(t => '[/' + t.name + ']').join('');
  return [text.slice(0, at) + close, open + text.slice(at)];
}

/** Teto dos campos de texto do editor. Uma fala comum tem centenas de letras; colar milhões travava a tela. */
export const MAX_TEXT = 20000;

export function parseMarkup(input: string): ParsedText {
  const glyphs: Glyph[] = [];
  const stack: Frame[] = [];
  let pendingPause = 0;
  let i = 0;

  const current = () => {
    const style = baseStyle();
    const sp = { speed: 1 };
    let censor: Frame['censor'];
    for (const f of stack) {
      f.apply(style, sp);
      if (f.censor) censor = f.censor;
    }
    return { style, speed: sp.speed, censor };
  };
  const pushText = (text: string) => {
    if (!text) return;
    const { style, speed, censor } = current();
    const chars = segmenter ? Array.from(segmenter.segment(text), part => part.segment) : Array.from(text);
    for (const ch of chars) {
      const glyph: Glyph = { ch, style: { ...style, anim: [...style.anim], fx: { ...style.fx } }, speed, pauseBefore: pendingPause };
      if (censor && !/\s/u.test(ch)) {
        censor.first ??= glyph;
        const index = censor.first.censorLength ?? 0;
        glyph.ch = censor.bar ? '█' : GRAWLIX[index % GRAWLIX.length]!;
        censor.first.censorLength = index + 1;
      }
      glyphs.push(glyph);
      pendingPause = 0;
    }
  };

  while (i < input.length) {
    const ch = input[i]!;
    if (ch !== '[') {
      const next = input.indexOf('[', i);
      const end = next === -1 ? input.length : next;
      pushText(input.slice(i, end));
      i = end;
      continue;
    }
    if (input[i + 1] === '[') {
      pushText('[');
      i += 2;
      continue;
    }
    const close = input.indexOf(']', i);
    if (close === -1) {
      pushText(input.slice(i));
      break;
    }
    const raw = input.slice(i + 1, close);
    const literal = () => {
      pushText(input.slice(i, close + 1));
      i = close + 1;
    };
    const m = TAG.exec(raw);
    if (!m) {
      literal();
      continue;
    }
    const [, slash, name = '', value] = m;
    if (slash) {
      if (value !== undefined) { literal(); continue; }
      const idx = stack.map((f) => f.name).lastIndexOf(name);
      if (idx === -1) { literal(); continue; }
      stack.splice(idx); // fecha tambem as tags internas nao fechadas
      i = close + 1;
      continue;
    }
    if (name === 'pause') {
      if (value === undefined || !validValue('pause', value)) { literal(); continue; }
      pendingPause += Number(value);
      i = close + 1;
      continue;
    }
    if (!SPAN_TAGS.has(name) || !validValue(name, value)) {
      literal();
      continue;
    }
    stack.push(makeFrame(name, value));
    i = close + 1;
  }
  return { glyphs, trailingPause: pendingPause };
}

const plain = new Map<string, string>();

/** Texto puro, sem marcacao (para log, metadados de save e acessibilidade). Guarda os ultimos: o editor pede o capitulo todo a cada letra. */
export function stripMarkup(input: string): string {
  let out = plain.get(input);
  if (out === undefined) {
    out = parseMarkup(input).glyphs.map((g) => g.ch).join('');
    if (plain.size >= 8000) plain.clear();
    plain.set(input, out);
  }
  return out;
}

/** Tempo total de digitacao (s) dado caracteres/segundo base. 0 cps = instantaneo. */
export function typingDuration(parsed: ParsedText, cps: number, nodeSpeed = 1): number {
  if (cps <= 0) return 0;
  let t = 0;
  for (const g of parsed.glyphs) t += g.pauseBefore + 1 / (cps * nodeSpeed * g.speed);
  return t + parsed.trailingPause;
}

/**
 * Instante (s) em que cada glifo aparece. Com `words`, a palavra aparece inteira na vez da primeira letra;
 * uma [pause] no meio dela ainda segura o resto.
 */
export function glyphTimes(parsed: ParsedText, cps: number, nodeSpeed = 1, words?: { start: number; end: number }[]): number[] {
  let t = 0;
  const times = parsed.glyphs.map((g) => (t += g.pauseBefore + 1 / (cps * nodeSpeed * g.speed)));
  for (const { start, end } of words ?? [])
    for (let i = start + 1; i < end; i++) if (!parsed.glyphs[i]!.pauseBefore) times[i] = times[i - 1]!;
  return times;
}

/** Quantos glifos estao visiveis apos `elapsed` segundos de digitacao. */
export function visibleCount(parsed: ParsedText, elapsed: number, cps: number, nodeSpeed = 1): number {
  if (cps <= 0) return parsed.glyphs.length;
  let t = 0;
  let n = 0;
  for (const g of parsed.glyphs) {
    t += g.pauseBefore + 1 / (cps * nodeSpeed * g.speed);
    if (t > elapsed) break;
    n += 1;
  }
  return n;
}

/** Envolve a selecao [start,end) com uma tag (barra de formatacao do inspetor). */
export function wrapSelection(text: string, start: number, end: number, tag: string, value?: string): { text: string; cursor: number } {
  const a = Math.max(0, Math.min(start, end));
  const b = Math.min(text.length, Math.max(start, end));
  if (tag === 'pause') {
    const ins = `[pause=${value ?? '0.5'}]`;
    return { text: text.slice(0, a) + ins + text.slice(a), cursor: a + ins.length };
  }
  const open = value !== undefined ? `[${tag}=${value}]` : `[${tag}]`;
  const closeTag = `[/${tag}]`;
  return { text: text.slice(0, a) + open + text.slice(a, b) + closeTag + text.slice(b), cursor: b + open.length + closeTag.length };
}
