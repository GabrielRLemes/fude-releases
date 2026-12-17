import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { glyphTimes, parseMarkup, typingDuration, wordSpans, type Glyph, type ParsedText } from '../core/text/markup';
import type { TextReveal, TextStyleValue } from '../core/types';

interface Props {
  text: string;
  /** caracteres por segundo (0 = instantaneo) */
  cps: number;
  nodeSpeed: number;
  style: TextStyleValue | null;
  /** muda para reiniciar a digitacao */
  playKey: number;
  /** mostrar tudo imediatamente */
  complete: boolean;
  reduceMotion?: boolean;
  onCensor?: (len: number) => void;
  onDone?: () => void;
  /** como cada letra aparece; a duracao total e a mesma em todos */
  reveal?: TextReveal;
  /** digita o texto todo neste tempo (s), com pausas e velocidades em proporcao, no lugar de cps */
  seconds?: number;
  /** recebe quantas letras ja apareceram; undefined = todas */
  progress?: { current?: number };
  /** parado, so com as primeiras letras: copia de um texto que saiu no meio da digitacao */
  only?: number;
}

function glyphClass(g: Glyph): string {
  const c = ['g'];
  for (const a of g.style.anim) c.push(`g-${a}`);
  if (g.style.censor === 'shuffle' && g.ch.trim()) c.push('g-shuffle');
  if (g.style.glow) c.push('g-glow');
  if (g.style.neon) c.push('g-neon');
  return c.join(' ');
}

function glyphStyle(g: Glyph, n: number): React.CSSProperties {
  const s: React.CSSProperties & Record<string, string | number> = { '--n': n };
  if (g.style.censor && g.ch === '█') s.letterSpacing = 0;
  if (g.style.bold) s.fontWeight = 700;
  if (g.style.italic) s.fontStyle = 'italic';
  const deco = [g.style.underline ? 'underline' : '', g.style.strike ? 'line-through' : ''].filter(Boolean).join(' ');
  if (deco) s.textDecoration = deco;
  if (g.style.color) s.color = g.style.color;
  if (g.style.size !== 1) s.fontSize = `${g.style.size}em`;
  if (g.style.font) s.fontFamily = g.style.font;
  if (g.style.censor === 'shuffle' && g.ch.trim()) s.fontFamily = 'monospace';
  if (g.style.neon) s['--neon'] = g.style.neon;
  const f = g.style.fx;
  for (const a of g.style.anim) {
    if (a === 'wave') Object.assign(s, { '--wh': `${f.waveH}px`, '--wd': `${1.1 / f.waveS}s` });
    else if (a === 'bounce') Object.assign(s, { '--bh': `${f.bounceH}px`, '--bd': `${0.45 / f.bounceS}s` });
    else if (a === 'shake') s['--sh'] = `${f.shake}px`;
    else if (a === 'rainbow') s['--rd'] = `${2 / f.rainbowS}s`;
  }
  if (g.style.neon) s['--ni'] = f.neonI;
  if (g.style.glow) s['--gi'] = f.glowI;
  return s;
}

/**
 * As letras, agrupadas por palavra: a linha so quebra entre palavras. Espaco fica em linha, para sumir na quebra.
 * Quem mostra cada letra e a classe `on`, posta fora do React: nada e redesenhado enquanto o texto aparece.
 */
const Glyphs = memo(function Glyphs({ parsed, words, only = 0 }: { parsed: ParsedText; words: ReturnType<typeof wordSpans>; only?: number }) {
  const glyph = (i: number, loose: boolean) => {
    const g = parsed.glyphs[i]!;
    return g.ch === '\n' ? <br key={i} className="g" /> : (
      <span key={`${i}:${g.ch}`} className={`${glyphClass(g)} ${loose ? 'g-space' : ''} ${i < only ? 'on' : ''}`} style={glyphStyle(g, i)}>{g.ch}</span>
    );
  };
  const out: React.ReactNode[] = [];
  let at = 0;
  const loose = (until: number) => { for (; at < until; at++) out.push(glyph(at, true)); };
  for (const { start, end } of words) {
    loose(start);
    out.push(<span key={`w${start}`} className="word">{Array.from({ length: end - start }, (_, k) => glyph(start + k, false))}</span>);
    at = end;
  }
  loose(parsed.glyphs.length);
  return <>{out}</>;
});

/** Uma letra = um elemento. Acima disto (texto colado por engano, arquivo enorme) o editor travava: mostra inteiro, sem animar. */
export const MAX_ANIMATED = 5000;

export function TypingText({ text, cps, nodeSpeed, style, playKey, complete, reduceMotion, onCensor, onDone, reveal = 'type', seconds, progress, only }: Props) {
  const root = useRef<HTMLSpanElement>(null);
  const parsed = useMemo(() => parseMarkup(text), [text]);
  const huge = parsed.glyphs.length > MAX_ANIMATED;
  const words = useMemo(() => huge ? [] : wordSpans(parsed.glyphs), [parsed, huge]);
  const atOnce = only === undefined && (huge || complete || (seconds === undefined ? cps <= 0 : seconds <= 0));
  /** tudo de uma vez, sem a animacao das letras. Terminar sozinho nao liga isto: cortaria as ultimas letras no meio */
  const [whole, setWhole] = useState(atOnce);
  const censorRef = useRef(onCensor);
  censorRef.current = onCensor;
  const started = useRef<{ parsed: ParsedText; playKey: number } | null>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const fired = useRef<number | null>(null);
  /** o texto que ja terminou de aparecer sozinho: as letras dele estao todas com `on` */
  const typed = useRef<ParsedText | null>(null);
  const fire = () => {
    if (fired.current === playKey) return; // avisa "terminou" uma unica vez por texto
    fired.current = playKey;
    doneRef.current?.();
  };

  useEffect(() => {
    const box = root.current;
    const view = box?.ownerDocument.defaultView;
    if (!box || !view || reduceMotion || huge || only !== undefined || !parsed.glyphs.some(g => g.style.censor === 'shuffle')) return;
    const letters = Array.from(box.querySelectorAll('.g-shuffle'), el => ({ el, mask: el.textContent, next: 0 }));
    if (!letters.length) return;
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ#@$%&!*';
    const timer = view.setInterval(() => {
      const now = view.performance.now();
      for (const letter of letters) {
        if (now < letter.next || (!atOnce && !letter.el.classList.contains('on'))) continue;
        letter.el.textContent = alphabet[Math.floor(Math.random() * alphabet.length)]!;
        letter.next = now + 40 + Math.random() * 25;
      }
    }, 20);
    return () => {
      view.clearInterval(timer);
      for (const { el, mask } of letters) el.textContent = mask;
    };
  }, [parsed, reduceMotion, huge, only, atOnce]);

  useEffect(() => {
    if (only !== undefined) return;
    const fresh = started.current?.parsed !== parsed || started.current.playKey !== playKey;
    started.current = { parsed, playKey };
    if (atOnce) {
      if (fresh && censorRef.current) {
        const len = parsed.glyphs.find(g => g.censorLength)?.censorLength;
        if (len) censorRef.current(len);
      }
      if (progress) progress.current = undefined;
      if (typed.current !== parsed) setWhole(true); // inclui trocar o texto com a mesma chave (voltar na previa)
      fire();
      return;
    }
    setWhole(false);
    typed.current = null;
    const view = root.current?.ownerDocument.defaultView;
    if (!view) return;
    const letters = [...root.current!.querySelectorAll('.g')];
    letters.forEach(el => el.classList.remove('on'));
    // instante em que cada letra aparece, calculado uma vez
    const rate = seconds === undefined ? cps : 40;
    const natural = typingDuration(parsed, rate, nodeSpeed);
    const stretch = seconds === undefined || !natural ? 1 : seconds / natural;
    const times = glyphTimes(parsed, rate, nodeSpeed, reveal === 'word' ? words : undefined).map(t => t * stretch);
    const total = natural * stretch;
    const t0 = view.performance.now();
    let n = 0;
    if (progress) progress.current = 0;
    let raf = 0;
    const tick = () => {
      const elapsed = (view.performance.now() - t0) / 1000;
      const over = elapsed >= total;
      while (n < times.length && (over || times[n]! <= elapsed)) {
        const len = parsed.glyphs[n]!.censorLength;
        letters[n++]?.classList.add('on');
        if (len) censorRef.current?.(len);
      }
      if (progress) progress.current = over ? undefined : n;
      if (over) {
        typed.current = parsed;
        fire();
        return;
      }
      raf = view.requestAnimationFrame(tick);
    };
    raf = view.requestAnimationFrame(tick);
    return () => view.cancelAnimationFrame(raf);
  }, [parsed, words, cps, nodeSpeed, playKey, atOnce, reveal, seconds, only]);

  const box: React.CSSProperties = {};
  if (style?.color) box.color = style.color;
  if (style?.font) box.fontFamily = style.font;
  if (style?.size) box.fontSize = `${style.size}em`;
  if (style?.outline) box.textShadow = `-1px -1px 0 ${style.outline}, 1px -1px 0 ${style.outline}, -1px 1px 0 ${style.outline}, 1px 1px 0 ${style.outline}`;

  return (
    <span ref={root} className={`typing typing-${reveal} ${whole ? 'typing-whole' : ''}`} style={box}>
      {huge ? <span style={{ whiteSpace: 'pre-wrap' }}>{parsed.glyphs.map(g => g.ch).join('')}</span>
        : <Glyphs parsed={parsed} words={words} only={only} />}
    </span>
  );
}
