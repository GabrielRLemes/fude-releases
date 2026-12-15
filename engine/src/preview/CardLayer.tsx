// Cartoes (etapa 10): titulo de capitulo, tela de passagem, creditos e fim.
// O conteudo ja vem resolvido no bloqueante. Aqui so desenho: entrada e saida sao passageiras.

import { useLayoutEffect, useRef } from 'react';
import type { Blocker, CardValue } from '../core/types';

/** relogio do cartao: correndo, congelado (menu aberto) ou parado a espera do clique */
export type CardClock = 'run' | 'pause' | 'hold';

/** Maior letra que cabe numa caixa, contando as linhas escritas e as que vao quebrar. Estimativa: 0,55 em por letra. */
export function fitSize(text: string, max: number, min: number, width: number, height: number): number {
  const lines = text.split('\n');
  for (let size = max; size > min; size -= 2) {
    const perLine = Math.max(1, Math.floor(width / (size * 0.55)));
    const total = lines.reduce((n, l) => n + Math.max(1, Math.ceil(l.length / perLine)), 0);
    if (total * size * 1.5 <= height) return size;
  }
  return min;
}

/** Fim de save antigo, gravado antes de o cartao existir: o mesmo visual de sempre. */
export const plainEnd = (endingName: string): CardValue => ({
  kind: 'end', layout: 'full', corner: 'bottomLeft', kicker: '', title: 'FIM', subtitle: endingName, text: '',
  back: 'scene', assetId: null, backColor: '#000000', dim: 0.7, textColor: '#ffffff',
  enter: 'none', fade: 0, indicator: 'none', manual: true,
});

export const cardOfBlocker = (b: Blocker | null): CardValue | undefined =>
  b?.kind === 'end' ? b.card ?? plainEnd(b.endingName) : b?.kind === 'wait' ? b.card : undefined;

/**
 * Cartao que tampa a cena inteira. O que muda por baixo dele ja aparece pronto quando ele sai:
 * animar a partir da cena antiga a mostraria de novo.
 */
export const cardCovers = (c: CardValue | undefined) => !!c && c.layout === 'full' && c.back !== 'scene';

/** Clique colado na troca automatica era para o que estava na tela antes: o host ignora por este tempo (ms). */
export const CLICK_GRACE = 250;

/** o cartao tem passagem desenhavel (entrada ou saida)? */
export const cardMoves = (c: CardValue) => c.enter !== 'none' && c.fade > 0;

export interface CardLayerProps {
  card: CardValue;
  url: string | null;
  /** in = entrando; out = saindo por cima do quadro novo; still = parado */
  phase: 'in' | 'out' | 'still';
  /** pagina seguinte do mesmo node: o fundo fica e so o texto troca */
  same?: boolean;
  seconds?: number;
  clock: CardClock;
  calm: boolean;
  /** mostra que o clique segue */
  arrow?: boolean;
  /** tamanho de leitura do jogador: so nos textos corridos; o titulo e arte do autor */
  scale?: number;
  onOut?: () => void;
}

export function CardLayer({ card, url, phase, same, seconds = 0, clock, calm, arrow, scale = 1, onOut }: CardLayerProps) {
  const { layout, kind } = card;
  // a barra que ja andou para onde esta (Auto desligado) e continua dali, junto com o relogio do host
  const ran = useRef(false);
  if (clock === 'run') ran.current = true;
  const full = layout === 'full';
  const textSize = (s: number) => kind === 'credits' ? fitSize(card.text, 28 * s, 14, 1040, 500) : fitSize(card.text, 28 * s, 16, 900, s > 1 && full ? 300 : 170);
  // letra maior pedida pelo jogador: a estimativa erra a quebra de linha, entao mede e encolhe ate caber (no maximo volta ao tamanho do autor)
  const bodyRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = bodyRef.current;
    const text = el?.querySelector<HTMLElement>('.vcard-text');
    if (!el || !text || scale <= 1) return;
    const min = textSize(1);
    for (let size = textSize(scale); el.scrollHeight > el.clientHeight && size > min;) {
      size = Math.max(min, size - 2);
      text.style.fontSize = `${size}px`;
    }
  }, [card, scale]);
  const time = same ? card.fade / 2 : card.fade;
  const moving = phase !== 'still' && !calm && cardMoves(card);
  const fade = moving ? (phase === 'out' ? `card-hide ${time}s ease both` : `card-show ${time}s ease both`) : undefined;
  const body = !moving ? undefined : phase === 'out' ? fade
    : `card-${card.enter === 'fade' ? 'show' : card.enter} ${time}s ${same ? time : time * 0.35}s ease both`;
  // na troca de pagina quem sai leva so o texto; o fundo ja e do cartao novo
  const back = !(same && phase === 'out');
  return (
    <div
      className={`vcard vcard-k-${kind} vcard-l-${layout} vcard-c-${card.corner} ${phase === 'out' ? `vcard-leaving ${full && !same ? 'vcard-covering' : ''}` : ''}`}
      style={{ color: card.textColor, '--card-back': card.backColor } as React.CSSProperties}
      onAnimationEnd={onOut && (e => { if ((e.target as Element).classList.contains('vcard-body')) onOut(); })}
    >
      {back && full && (
        <div className="vcard-back" style={{ animation: same ? undefined : fade }}>
          {card.back !== 'scene' && <div style={{ background: card.backColor }} />}
          {card.back === 'image' && url && <img src={url} alt="" draggable={false} decoding="sync" />}
          {card.back !== 'color' && <div style={{ background: card.backColor, opacity: card.dim }} />}
        </div>
      )}
      {back && layout === 'band' && <div className="vcard-back vcard-strip" style={{ animation: same ? undefined : fade }}>
        <div style={{ background: card.backColor, opacity: card.dim }} />
      </div>}
      <div ref={bodyRef} className="vcard-body" style={{ animation: body }}>
        {card.kicker && <div className="vcard-kicker">{card.kicker}</div>}
        {card.title && <div className="vcard-title" style={full && kind !== 'credits' ? { fontSize: fitSize(card.title, 72, 34, 1080, 230) } : undefined}>{card.title}</div>}
        {card.subtitle && <div className="vcard-sub">{card.subtitle}</div>}
        {card.text && <div className="vcard-text" style={{ fontSize: textSize(scale) }}>{card.text}</div>}
      </div>
      {card.indicator === 'dots' && phase !== 'out' && <div className={`vcard-dots ${calm ? 'vcard-static' : ''}`}><i /><i /><i /></div>}
      {card.indicator === 'bar' && phase !== 'out' && (
        <div className="vcard-bar">
          <i style={calm || !ran.current ? undefined : { animation: `card-fill ${seconds}s linear both`, animationPlayState: clock === 'run' ? 'running' : 'paused' }} />
        </div>
      )}
      {arrow && <span className="vcard-next next-arrow">▼</span>}
    </div>
  );
}
