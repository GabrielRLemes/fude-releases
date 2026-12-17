// Textos na tela (etapa 11): blocos que ficam por cima da cena enquanto a historia segue.
// Ficam fora do mundo: clima de cor e tremor do cenario nao os pegam. A caixa de fala passa na frente.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { GraphRef, StageText } from '../core/types';
import { stripMarkup } from '../core/text/markup';
import { rgba } from './dialogBox';
import { TypingText } from './TypingText';

const VH = 720;

/**
 * Letra grande pedida pelo jogador nao pode empurrar o texto para fora da tela: encolhe ate caber e, se preciso, sobe ou desce.
 * Com a escala normal nao mexe em nada: a posicao e a que o autor escolheu. Elementos por posicao no palco (720 de altura).
 */
export function useReadingFit(scale: number, centered: boolean, deps: unknown[]) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.removeProperty('--ts');
    el.style.marginTop = '';
    if (scale <= 1) return;
    for (let s = scale; el.offsetHeight > VH - 48 && s > 1;) {
      s = Math.max(1, s - 0.1);
      el.style.setProperty('--ts', String(s));
    }
    const start = el.offsetTop - (centered ? el.offsetHeight / 2 : 0);
    // a etiqueta do nome fica acima da caixa
    const top = start + Math.min(0, el.querySelector<HTMLElement>('.speaker')?.offsetTop ?? 0);
    const over = Math.min(top - 8, Math.max(0, start + el.offsetHeight - (VH - 8)));
    const move = top < 8 ? 8 - top : over > 0 ? -over : 0;
    if (move) el.style.marginTop = `${move}px`;
  }, [scale, centered, ...deps]);
  return ref;
}

export interface StageTextBoxProps {
  text: StageText;
  /** in = entrando; out = saindo; still = parado */
  phase: 'in' | 'out' | 'still';
  /** storyboard: so o texto, sem letras separadas */
  plain: boolean;
  reduceMotion?: boolean;
  /** quantas letras ja apareceram (digitando) e, na copia que sai, quantas mostrar */
  progress?: { current?: number };
  only?: number;
  onCensor?: (len: number) => void;
  scale: number;
  reading?: string;
  highlight?: boolean;
  editable?: boolean;
  onMove?: (source: GraphRef, x: number, y: number) => void;
  onPick?: (source: GraphRef) => void;
  onOut?: () => void;
}

const round = (n: number) => Math.round(Math.min(100, Math.max(0, n)) * 10) / 10;

export function StageTextBox({ text: t, phase, plain, reduceMotion, progress, only, onCensor, scale, reading, highlight, editable, onMove, onPick, onOut }: StageTextBoxProps) {
  const [drag, setDrag] = useState<{ px: number; py: number; x: number; y: number; moved: boolean; held?: boolean } | null>(null);
  useEffect(() => setDrag(null), [t]); // quadro novo: vale a posicao gravada
  const x = drag?.x ?? t.x;
  const y = drag?.y ?? t.y;
  const ref = useReadingFit(scale, true, [t, y, reading]);
  const typing = phase === 'in' && t.enter === 'type';
  const animation = phase === 'out' ? `stage-fade ${t.duration}s ease reverse both`
    : phase === 'in' && t.duration > 0 && (t.enter === 'fade' || t.enter === 'rise') ? `${t.enter === 'fade' ? 'stage-fade' : 'card-rise'} ${t.duration}s ease both` : undefined;
  const active = editable && phase !== 'out';
  const at = (e: React.PointerEvent) => {
    const r = ref.current!.closest('.stage')!.getBoundingClientRect();
    return { px: ((e.clientX - r.left) / r.width) * 100, py: ((e.clientY - r.top) / r.height) * 100 };
  };
  return (
    <div
      ref={ref}
      className={`stage-text ${active ? 'stage-text-editable' : ''} ${highlight ? 'stage-text-hl' : ''}`}
      style={{
        left: `${x}%`, top: `${y}%`, width: `${t.width}%`, textAlign: t.align, color: t.color,
        fontSize: `calc(${t.size}px * var(--ts, 1))`, animation,
      }}
      title={active ? 'Arraste para mover; clique para abrir o node' : undefined}
      onAnimationEnd={onOut && (e => { if (e.target === e.currentTarget) onOut(); })}
      onPointerDown={active ? e => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ ...at(e), x: t.x, y: t.y, moved: false });
      } : undefined}
      onPointerMove={active && drag && !drag.held ? e => {
        const p = at(e);
        const nx = round(t.x + p.px - drag.px);
        const ny = round(t.y + p.py - drag.py);
        setDrag({ ...drag, x: nx, y: ny, moved: drag.moved || Math.abs(nx - t.x) + Math.abs(ny - t.y) > 0.3 });
      } : undefined}
      onPointerUp={active && drag && !drag.held ? () => {
        if (drag.moved) onMove?.(t.source, drag.x, drag.y);
        else onPick?.(t.source);
        setDrag(drag.moved ? { ...drag, held: true } : null);
      } : undefined}
      onPointerCancel={active ? () => setDrag(null) : undefined}
      onClick={active ? e => e.stopPropagation() : undefined}
    >
      <div className="stage-text-back" style={t.backOpacity > 0 ? { background: rgba(t.back, t.backOpacity, '#000000'), padding: '.35em .7em' } : undefined}>
        {plain ? <span style={{ whiteSpace: 'pre-wrap' }}>{stripMarkup(t.text)}</span>
          : <TypingText reduceMotion={reduceMotion} text={t.text} cps={0} nodeSpeed={1} style={t.style} playKey={0} complete={!typing} seconds={typing ? t.duration : undefined} progress={progress} only={only} onCensor={onCensor} />}
      </div>
    </div>
  );
}
