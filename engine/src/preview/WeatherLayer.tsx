// Clima e luz (etapa 13): um canvas para chuva, neve, poeira, petalas ou faiscas, e uma camada de luz em CSS.
// A posicao de cada particula sai do indice, da semente e do tempo (core/fx/particles). Aqui so se desenha.

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { loadImage, readyImage } from './imageGate';
import type { LayerDriver } from './tracks';
import { particleClock, travelAt, type ParticleClock, type Travel, PARTICLE_PRESETS, particleAt, type Particle } from '../core/fx/particles';
import type { StageLight, StageParticles } from '../core/types';

const VW = 1280;
const VH = 720;

/** Uma coisa que entra, fica e sai: a atual e as copias que ainda estao sumindo. */
export interface Turn<T> {
  /** trecho ja aplicado */
  from: object | undefined;
  key: number;
  /** comeco do relogio das particulas; a copia que sai continua no mesmo */
  since: number;
  clock: ParticleClock;
  entering: boolean;
  /** quanto dura a entrada da atual */
  fadeIn: number;
  outs: Leaving<T>[];
}

interface Leaving<T> {
  key: number;
  since: number;
  clock: ParticleClock;
  value: T;
  /** saiu antes de acabar de entrar: parte da opacidade em que estava */
  held?: Held;
}

/** entrada parada no meio: duracao dela e quanto ja tinha tocado (s) */
export interface Held { duration: number; at: number }

export const firstTurn = <T,>(): Turn<T> => ({ from: undefined, key: 0, since: Date.now(), clock: particleClock(), entering: false, fadeIn: 0, outs: [] });

/** Proximo passo num trecho novo. `cut`: restaurado, movimento reduzido ou atras de um cartao; nada entra nem sai aos poucos. */
export function nextTurn<T extends { duration: number }>(
  old: Turn<T>, from: object | undefined, change: { entering: boolean; out?: T } | undefined, key: number, cut: boolean, fadeIn = 0,
): Turn<T> {
  if (cut) return old.entering || old.outs.length || old.from !== from ? { ...old, from, entering: false, outs: [] } : old;
  if (!change || old.from === from) return old;
  const at = (Date.now() - old.since) / 1000;
  const held = old.entering && at < old.fadeIn ? { duration: old.fadeIn, at } : undefined;
  const leaving = change.out && change.out.duration > 0 ? [{ key: old.key, since: old.since, clock: old.clock, value: change.out, ...(held && { held }) }] : [];
  return {
    clock: change.entering ? particleClock() : old.clock,
    from, key: change.entering ? key : old.key, since: change.entering ? Date.now() : old.since, entering: change.entering, fadeIn,
    outs: [...old.outs, ...leaving].slice(-4),
  };
}

export type LayerPhase = 'in' | 'still' | 'out';

const fade = (phase: LayerPhase, duration: number) => phase === 'still' || duration <= 0 ? undefined
  : `stage-fade ${duration}s ease ${phase === 'out' ? 'reverse ' : ''}both`;

/** Camada que entra e sai. A que e tirada no meio da entrada multiplica as duas: a entrada fica parada onde estava e a saida parte dali. */
function Fade({ className, phase, duration, held, onOut, children }: {
  className: string; phase: LayerPhase; duration: number; held?: Held; onOut?: () => void; children: ReactNode;
}) {
  return (
    <div className={className} style={{ animation: fade(phase, duration) }} onAnimationEnd={onOut && (e => { if (e.target === e.currentTarget) onOut(); })}>
      {held ? <div className="stage-held" style={{ animation: `stage-fade ${held.duration}s ease ${-held.at}s both paused` }}>{children}</div> : children}
    </div>
  );
}

/** so o que muda o desenho: duas copias com o mesmo visual sao a mesma chuva */
export const particlesKey = (p: StageParticles) => [p.kind, p.assetId, p.color, p.seed, p.direction, p.spin, p.sway].join();

const spot: Particle = { x: 0, y: 0, size: 0, angle: 0, alpha: 0, tail: 0 };

/** Um quadro. `share`: parte da quantidade que o computador aguenta. */
function draw(ctx: CanvasRenderingContext2D, p: StageParticles, seconds: number, share: number, travel: Travel, image?: HTMLImageElement | null) {
  const k = ctx.canvas.width / VW;
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.clearRect(0, 0, VW, VH);
  ctx.fillStyle = ctx.strokeStyle = p.color || PARTICLE_PRESETS[p.kind].color;
  ctx.lineCap = 'round';
  const amount = PARTICLE_PRESETS[p.kind].max * p.density * share;
  const count = Math.ceil(amount);
  for (let i = 0; i < count; i++) {
    particleAt(p, i, seconds, spot, travel);
    spot.alpha *= Math.min(1, amount - i);
    const { x, y, size, angle, alpha, tail } = spot;
    ctx.globalAlpha = alpha;
    if (p.kind === 'image') {
      if (image) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(angle);
        const factor = 2 * size / Math.max(image.naturalWidth, image.naturalHeight);
        const w = image.naturalWidth * factor, h = image.naturalHeight * factor;
        ctx.drawImage(image, -w / 2, -h / 2, w, h);
        ctx.restore();
      }
      continue;
    }
    ctx.beginPath();
    if (p.kind === 'rain') {
      ctx.lineWidth = size;
      ctx.moveTo(x, y);
      ctx.lineTo(x - Math.cos(angle) * tail, y - Math.sin(angle) * tail);
      ctx.stroke();
      continue;
    }
    if (p.kind === 'petals') ctx.ellipse(x, y, size, size * 0.55, angle, 0, Math.PI * 2);
    else ctx.arc(x, y, size, 0, Math.PI * 2);
    ctx.fill();
    if (p.kind === 'dust' || p.kind === 'embers') { // brilho em volta
      ctx.globalAlpha = alpha * 0.25;
      ctx.beginPath();
      ctx.arc(x, y, size * 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/** quadros que entram em cada media, e a media (ms) a partir da qual se desenha menos */
const SAMPLE = 60;
const SLOW = 24;

export function ParticleLayer({ driver, clock, url, value, phase, held, since, scale, fixed, onOut }: {
  driver?: LayerDriver;
  url?: string | null;
  clock: ParticleClock;
  value: StageParticles;
  phase: LayerPhase;
  held?: Held;
  since: number;
  /** tamanho do palco na tela (1 = 1280 px): o canvas nunca e maior do que aparece */
  scale: number;
  /** um quadro so, sem laco: storyboard e movimento reduzido */
  fixed: boolean;
  onOut?: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const latest = useRef(value);
  latest.current = value;
  const look = fixed ? JSON.stringify(value) : particlesKey(value);
  useLayoutEffect(() => {
    const el = ref.current!;
    const view = el.ownerDocument.defaultView!;
    const width = Math.max(1, Math.round(Math.min(VW, VW * scale * view.devicePixelRatio)));
    const height = Math.round((width * VH) / VW);
    if (el.width !== width) el.width = width;
    if (el.height !== height) el.height = height;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    const paint = (share: number) => {
      const now = performance.now();
      const origin = since - performance.timeOrigin;
      const seconds = fixed ? 0 : Math.max(0, (now - origin) / 1000);
      const p = latest.current;
      const sample = driver?.sample;
      const travel = fixed ? { time: 0, wind: 0 } : travelAt(clock, seconds, p, sample && (s => sample(origin + s * 1000)));
      const live = sample && !fixed ? { ...p, ...sample(now) } : p;
      draw(ctx, live, seconds, share, travel, url ? readyImage(url) : null);
    };
    // Feche o intervalo com a trilha anterior antes que o palco passe a usar o destino.
    if (driver && !fixed) driver.settle = () => {
      const sample = driver.sample;
      if (!sample) return;
      const origin = since - performance.timeOrigin;
      const elapsed = Math.max(0, (performance.now() - origin) / 1000);
      Object.assign(clock, travelAt(clock, elapsed, latest.current, s => sample(origin + s * 1000)), { elapsed });
    };
    let alive = true;
    if (url && !readyImage(url)) void loadImage(url).done.then(() => { if (alive) paint(1); });
    paint(1);
    if (fixed) return () => { alive = false; };
    let share = 1;
    let shown = true;
    // o palco, nao a camada: no comeco da entrada a opacidade dela e 0
    const visible = () => el.closest('.stage')!.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    let frames = 0;
    let start = 0;
    let before = 0; // media de antes do corte; < 0 = cortar nao adiantou, nao mexe mais
    let raf = view.requestAnimationFrame(function loop(now) {
      raf = view.requestAnimationFrame(loop);
      // aba escondida: o laco segue so conferindo, sem desenhar
      if (!shown) {
        if (!visible()) return;
        frames = start = 0;
        shown = true;
      }
      if (frames % SAMPLE === 0) {
        shown = visible();
        const mean = (now - start) / SAMPLE;
        if (start && shown && before >= 0 && mean < 250) {
          if (before && mean > before * 0.9) { share = Math.min(1, share * 2); before = -1; }
          else if (mean > SLOW && share > 0.25) { share /= 2; before = mean; }
          else before = 0;
        }
        start = now;
      }
      frames++;
      if (shown) paint(share);
    });
    return () => {
      alive = false;
      if (driver) delete driver.settle;
      view.cancelAnimationFrame(raf);
    };
  }, [look, scale, since, fixed, url, driver, clock]);
  return (
    <Fade className={`stage-particles ${value.behind ? '' : 'in-front'}`} phase={fixed ? 'still' : phase} duration={value.duration} held={held} onOut={onOut}>
      <canvas ref={ref} />
    </Fade>
  );
}

export function LightLayer({ driver, value: l, phase, held, onOut }: { driver?: LayerDriver; value: StageLight; phase: LayerPhase; held?: Held; onOut?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!driver) return;
    driver.paint = pose => {
      const v = { ...l, ...pose };
      Object.assign(ref.current!.style, { left: v.x + '%', top: v.y + '%', width: v.size + '%', opacity: String(v.intensity), color: v.color });
    };
    if (driver.current) driver.paint(driver.current);
    return () => { delete driver.paint; };
  });
  return (
    <Fade className="stage-light" phase={phase} duration={l.duration} held={held} onOut={onOut}>
      <div ref={ref} className={`light-${l.kind}`} style={{ left: `${l.x}%`, top: `${l.y}%`, width: `${l.size}%`, opacity: l.intensity, color: l.color }} />
    </Fade>
  );
}

/** Editor: ponto da luz ou da mascara, para arrastar. Em % da tela; quem chama converte para o mundo. */
export function PointHandle({ at, title, onDrag, onDrop }: {
  at: { x: number; y: number };
  title: string;
  onDrag: (clientX: number, clientY: number) => void;
  onDrop: (moved: boolean) => void;
}) {
  const [from, setFrom] = useState<{ x: number; y: number; moved: boolean } | null>(null);
  const inside = (v: number, margin: number) => Math.min(100 - margin, Math.max(margin, v));
  return (
    <div
      className="light-handle" title={title}
      style={{ left: `${inside(at.x, 1.5)}%`, top: `${inside(at.y, 2.5)}%` }}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        setFrom({ x: e.clientX, y: e.clientY, moved: false });
      }}
      onPointerMove={(e) => {
        if (!from || (!from.moved && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 4)) return;
        if (!from.moved) setFrom({ ...from, moved: true });
        onDrag(e.clientX, e.clientY);
      }}
      onPointerUp={() => {
        if (from) onDrop(from.moved);
        setFrom(null);
      }}
      onPointerCancel={() => {
        onDrop(false);
        setFrom(null);
      }}
      onClick={(e) => e.stopPropagation()}
    />
  );
}
