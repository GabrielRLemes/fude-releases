import { useEffect, useMemo, useRef, useState } from 'react';
import { parseMarkup, typingDuration, visibleCount, type Glyph } from '../core/text/markup';
import type { TextStyleValue } from '../core/types';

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
  onDone?: () => void;
}

function glyphClass(g: Glyph): string {
  const c = ['g'];
  for (const a of g.style.anim) c.push(`g-${a}`);
  if (g.style.glow) c.push('g-glow');
  if (g.style.neon) c.push('g-neon');
  return c.join(' ');
}

function glyphStyle(g: Glyph, n: number): React.CSSProperties {
  const s: React.CSSProperties & Record<string, string | number> = { '--n': n };
  if (g.style.bold) s.fontWeight = 700;
  if (g.style.italic) s.fontStyle = 'italic';
  const deco = [g.style.underline ? 'underline' : '', g.style.strike ? 'line-through' : ''].filter(Boolean).join(' ');
  if (deco) s.textDecoration = deco;
  if (g.style.color) s.color = g.style.color;
  if (g.style.size !== 1) s.fontSize = `${g.style.size}em`;
  if (g.style.font) s.fontFamily = g.style.font;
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

export function TypingText({ text, cps, nodeSpeed, style, playKey, complete, onDone }: Props) {
  const root = useRef<HTMLSpanElement>(null);
  const parsed = useMemo(() => parseMarkup(text), [text]);
  const [shown, setShown] = useState(complete ? parsed.glyphs.length : 0);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const fired = useRef<number | null>(null);
  const fire = () => {
    if (fired.current === playKey) return; // avisa "terminou" uma unica vez por texto
    fired.current = playKey;
    doneRef.current?.();
  };

  useEffect(() => {
    if (complete || cps <= 0) {
      setShown(parsed.glyphs.length);
      fire();
      return;
    }
    setShown(0);
    const total = typingDuration(parsed, cps, nodeSpeed);
    const view = root.current?.ownerDocument.defaultView;
    if (!view) return;
    const t0 = view.performance.now();
    let raf = 0;
    const tick = () => {
      const elapsed = (view.performance.now() - t0) / 1000;
      setShown(visibleCount(parsed, elapsed, cps, nodeSpeed));
      if (elapsed >= total) {
        setShown(parsed.glyphs.length);
        fire();
        return;
      }
      raf = view.requestAnimationFrame(tick);
    };
    raf = view.requestAnimationFrame(tick);
    return () => view.cancelAnimationFrame(raf);
  }, [parsed, cps, nodeSpeed, playKey, complete]);

  const box: React.CSSProperties = {};
  if (style?.color) box.color = style.color;
  if (style?.font) box.fontFamily = style.font;
  if (style?.size) box.fontSize = `${style.size}em`;
  if (style?.outline) box.textShadow = `-1px -1px 0 ${style.outline}, 1px -1px 0 ${style.outline}, -1px 1px 0 ${style.outline}, 1px 1px 0 ${style.outline}`;

  return (
    <span ref={root} className="typing" style={box}>
      {parsed.glyphs.map((g, i) =>
        g.ch === '\n' ? (
          <br key={i} />
        ) : (
          <span key={i} className={glyphClass(g)} style={{ ...glyphStyle(g, i), visibility: i < shown ? 'visible' : 'hidden' }}>
            {g.ch === ' ' ? ' ' : g.ch}
          </span>
        ),
      )}
    </span>
  );
}
