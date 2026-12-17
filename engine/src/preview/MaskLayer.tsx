// Mascara da cena (etapa 14): uma folha de cor com um buraco no formato escolhido.
// Entrar = o buraco encolhe ate o tamanho; sair = ele cresce ate a tela toda. Mudar so o tamanho ou o lugar da mesma
// forma anda de um para o outro, que e o que faz um olho fechar ou as faixas crescerem.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MaskShape, StageMask } from '../core/types';
import type { StageMotion } from '../core/interpreter';
import type { LayerDriver } from './tracks';
import { EASE_CSS } from '../core/fx/camera';
import { loadImage, readyImage } from './imageGate';

const VW = 1280;
const VH = 720;

const svg = (w: number, h: number, body: string) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${w} ${h}' preserveAspectRatio='none'>${body}</svg>`)}")`;

/** desenho do buraco, largura sobre altura, e o tamanho (% da altura) em que ele ja nao cobre nada, com o centro em qualquer canto */
const SHAPES: Record<Exclude<MaskShape, 'bars' | 'image'>, { image: string; ratio: number; open: number }> = {
  circle: { image: svg(100, 100, "<circle cx='50' cy='50' r='50'/>"), ratio: 1, open: 420 },
  keyhole: { image: svg(60, 100, "<circle cx='30' cy='30' r='30'/><path d='M20 46 L40 46 L54 100 L6 100 Z'/>"), ratio: 0.6, open: 900 },
  binoculars: { image: svg(180, 100, "<circle cx='50' cy='50' r='50'/><circle cx='130' cy='50' r='50'/>"), ratio: 1.8, open: 440 },
  eye: { image: svg(220, 100, "<path d='M0 50 C50 -14 170 -14 220 50 C170 114 50 114 0 50 Z'/>"), ratio: 2.2, open: 620 },
};

interface Look { maskSize: string; maskPosition: string; opacity: string }

/** estilo do buraco; `open` = do tamanho da tela, sem cobrir nada (imagem do autor nao tem esse ponto: some por opacidade) */
function lookOf(m: StageMask, ratio: number, open: boolean): Look {
  const opacity = String(open && m.shape === 'image' ? 0 : m.strength);
  const at = (w: number, h: number, x: number, y: number): Look => ({
    maskSize: `${w}px ${h}px, 100% 100%`, maskPosition: `${x * VW / 100 - w / 2}px ${y * VH / 100 - h / 2}px, 0px 0px`, opacity,
  });
  if (m.shape === 'bars') {
    if (open) return at(VW, VH, 50, 50);
    const { top = m.size, bottom = m.size, left = 0, right = 0 } = m;
    return at(VW * Math.max(0, 100 - left - right) / 100, VH * Math.max(0, 100 - top - bottom) / 100,
      50 + (left - right) / 2, 50 + (top - bottom) / 2);
  }
  const h = (open && m.shape !== 'image' ? SHAPES[m.shape].open : m.size) * VH / 100;
  return at(h * ratio, h, m.x, m.y);
}

function Shape({ driver, mask, entering, leaving, duration, url, cut, onGone }: {
  driver?: LayerDriver;
  mask: StageMask; entering: boolean; leaving: boolean;
  /** quanto dura a mudanca deste trecho (s) */
  duration: number;
  url: string | null; cut: boolean; onGone: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef<Look | null>(null);
  const running = useRef<Animation | null>(null);
  const gone = useRef(onGone);
  useEffect(() => { gone.current = onGone; });
  const img = mask.shape === 'image' && url ? readyImage(url) : null;
  // o storyboard nao espera as imagens: a proporcao certa chega quando ela carrega
  const [, loaded] = useState(0);
  useEffect(() => {
    if (mask.shape !== 'image' || !url || readyImage(url)) return;
    let alive = true;
    void loadImage(url).done.then(() => { if (alive) loaded(n => n + 1); });
    return () => { alive = false; };
  }, [mask.shape, url]);
  const ratio = mask.shape === 'image' ? (img ? img.naturalWidth / img.naturalHeight : VW / VH) : mask.shape === 'bars' ? 1 : SHAPES[mask.shape].ratio;
  const image = mask.shape === 'image' ? (url ? `url("${url}")` : 'none') : mask.shape === 'bars' ? 'linear-gradient(#000 0 0)' : SHAPES[mask.shape].image;
  const look = lookOf(mask, ratio, leaving);
  const now = JSON.stringify(look);
  useLayoutEffect(() => {
    const el = ref.current!;
    const first = !last.current;
    let from = last.current ?? (entering ? lookOf(mask, ratio, true) : null);
    if (running.current?.playState === 'running') { // interrompida: parte de onde esta
      const { maskSize, maskPosition, opacity } = getComputedStyle(el);
      from = { maskSize, maskPosition, opacity };
    }
    running.current?.cancel();
    running.current = null;
    last.current = look;
    if (driver?.current || cut || !from || duration <= 0 || JSON.stringify(from) === now) {
      if (leaving) gone.current();
      return;
    }
    // grande demais no comeco (ou no fim) para se ver: anda rapido la e devagar perto da forma
    const easing = mask.ease ? EASE_CSS[mask.ease] : leaving ? 'cubic-bezier(.7,0,.9,.5)' : entering && first ? 'cubic-bezier(.1,.6,.2,1)' : 'ease-in-out';
    const a = running.current = el.animate([{ ...from }, { ...look }], { duration: duration * 1000, easing });
    if (leaving) a.onfinish = () => gone.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now, leaving, cut]);
  useLayoutEffect(() => {
    if (!driver) return;
    const el = ref.current!;
    driver.take = () => {
      if (running.current?.playState !== 'running') return;
      const style = getComputedStyle(el);
      const [w, h] = style.maskSize.split(',')[0]!.split(' ').map(parseFloat);
      const [x, y] = style.maskPosition.split(',')[0]!.split(' ').map(parseFloat);
      const opacity = Number(style.opacity);
      running.current.cancel();
      running.current = null;
      if (![w, h, x, y].every(Number.isFinite)) return { opacity };
      return mask.shape === 'bars'
        ? { top: y! / VH * 100, bottom: (VH - y! - h!) / VH * 100, left: x! / VW * 100, right: (VW - x! - w!) / VW * 100, opacity }
        : { x: (x! + w! / 2) / VW * 100, y: (y! + h! / 2) / VH * 100, size: h! / VH * 100, opacity };
    };
    driver.paint = pose => {
      const live = pose ? lookOf({ ...mask, ...pose, strength: pose.opacity ?? mask.strength }, ratio, false) : look;
      Object.assign(el.style, live);
      last.current = live;
    };
    if (driver.current) driver.paint(driver.current);
    return () => { delete driver.paint; delete driver.take; };
  });
  // StrictMode desmonta e remonta: a entrada recomeca do inicio
  useEffect(() => () => { running.current?.cancel(); running.current = null; last.current = null; }, []);
  return (
    <div ref={ref} className="stage-mask" style={{ ...look, backgroundColor: mask.color, maskImage: `${image}, linear-gradient(#000 0 0)` }} />
  );
}

export interface MaskItem { id: number; mask: StageMask; entering: boolean; leaving: boolean; duration: number }

/** Mascaras na tela depois de um quadro. `change` so vem no quadro que trocou a mascara; sem ele, nada anda. */
export function nextMasks(old: MaskItem[], mask: StageMask | undefined, change: StageMotion['mask'], reset: boolean, cut: boolean, id: number): MaskItem[] {
  const current = old.find(i => !i.leaving);
  const same = !!mask && !!current && current.mask.shape === mask.shape && current.mask.assetId === mask.assetId;
  const still = (i: number): MaskItem[] => mask ? [{ id: i, mask, entering: false, leaving: false, duration: 0 }] : [];
  if (cut) return same ? still(current!.id) : mask || old.length ? still(id) : old;
  // duracao 0: tudo o que andava some na hora, e a nova nasce parada
  if (change && (mask ? mask.duration : change.out?.duration ?? 0) <= 0) return still(id);
  const kept = reset ? [] : old;
  if (!change) { // mesma mascara num quadro novo, ou arrastada na previa
    if (!mask) return kept.some(i => !i.leaving) ? kept.filter(i => i.leaving) : kept;
    if (same && !reset) return current!.mask === mask ? kept : kept.map(i => (i === current ? { ...i, mask, duration: 0 } : i));
    return [...kept.filter(i => i.leaving), ...still(id)];
  }
  if (mask && same && !reset) return kept.map(i => (i === current ? { ...i, mask, entering: false, duration: mask.duration } : i));
  return [
    // no maximo uma saindo: trocas seguidas (Skip) nao empilham mascaras
    ...kept.map(i => (i.leaving ? i : { ...i, leaving: true, duration: change.out?.duration ?? 0 })).slice(-1),
    ...(mask ? [{ id, mask, entering: change.entering, leaving: false, duration: mask.duration }] : []),
  ];
}

export function MaskLayer({ driver, mask, motion, cut, assetUrl }: {
  driver?: LayerDriver;
  mask: StageMask | undefined;
  motion: StageMotion | undefined;
  /** restaurado, movimento reduzido, storyboard ou atras de um cartao cheio: nada anda */
  cut: boolean;
  assetUrl: (assetId: string | null | undefined) => string | null;
}) {
  const [items, setItems] = useState<MaskItem[]>(() => (cut ? nextMasks([], mask, undefined, false, true, 0) : []));
  const applied = useRef<{ mask: typeof mask; motion: typeof motion; cut: boolean } | null>(null);
  const ids = useRef(1);
  useLayoutEffect(() => {
    const last = applied.current;
    if (last && last.mask === mask && last.motion === motion && last.cut === cut) return; // StrictMode repete o efeito
    applied.current = { mask, motion, cut };
    const fresh = last?.motion !== motion;
    const id = ids.current++;
    setItems(old => nextMasks(old, mask, fresh ? motion?.mask : undefined, fresh && !!motion?.reset, cut, id));
  }, [mask, motion, cut]);
  return <>{items.map(i => (
    <Shape driver={i.leaving ? undefined : driver} key={i.id} mask={i.mask} entering={i.entering} leaving={i.leaving} duration={i.duration} cut={cut}
      url={assetUrl(i.mask.assetId)} onGone={() => setItems(old => old.filter(o => o.id !== i.id))} />
  ))}</>;
}
