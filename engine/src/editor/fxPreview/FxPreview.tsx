/**
 * FxPreview recebe nodeType e data do catálogo, width em px (240 por padrão),
 * assetUrl resolvida para playAudio, imageUrl para as imagens do projeto (mascara e transicao por desenho) e reducedMotion para forçar a amostra estática.
 * hasFxPreview(nodeType) indica suporte. Não lê o projeto nem executa o grafo.
 */
import { memo, useLayoutEffect, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import corpo from '../../assets/fude/corpo.webp';
import { getDef } from '../../core/catalog';
import { cardOf } from '../../core/cards';
import { normalizeAct } from '../../core/fx/acts';
import { clampCamera, frameCharacter } from '../../core/fx/camera';
import { cameraOf, endOfTrack } from '../../core/fx/keys';
import { normalizeLook } from '../../core/fx/look';
import { stageLight, stageParticles } from '../../core/fx/particles';
import { MASK_SHAPES, stageMask } from '../../core/fx/rules';
import { normalizeEffect, normalizeQuickEffect } from '../../core/fx/registry';
import { transitionOf } from '../../core/interpreter';
import { parseMarkup, typingDuration } from '../../core/text/markup';
import { isReveal, textDuration, textOptions } from '../../core/text/stageText';
import type { MotionTrack, MoveEase, PoseValues, Project, ScreenEffect, StageCharacter, Transition } from '../../core/types';
import { Stage, type StageProps } from '../../preview/Stage';
import { poseOf } from '../../preview/tracks';
import { TypingText } from '../../preview/TypingText';
import { isMissing, loadImage } from '../../preview/imageGate';
import { TARGETS, targetOf } from '../../core/fx/targets';
import { keysOf } from '../keys/keys';
import './fxPreview.css';

export interface FxPreviewProps {
  nodeType: string;
  data: Record<string, unknown>;
  width?: number;
  assetUrl?: string;
  imageUrl?: (assetId: string) => string | null;
  reducedMotion?: boolean;
}

const supported = ['scene', 'background', 'showCharacter', 'hideCharacter', 'moveCharacter', 'camera', 'animate', 'particles', 'light', 'sceneMask', 'characterAction', 'screenEffect', 'colorLook', 'dialogue', 'textStyle', 'showText', 'hideText', 'playAudio', 'titleCard', 'passage', 'credits', 'end'];
export function hasFxPreview(nodeType: string): boolean {
  const def = getDef(nodeType);
  return supported.includes(nodeType) || (def?.category === 'Efeitos' && def.pure === true);
}

const project: Project = {
  formatVersion: 1, meta: { projectId: '', title: '', resolution: { w: 1280, h: 720 }, revision: 0 },
  graphs: [], variables: [], assets: [],
  characters: [{
    id: 'sample', name: '', color: '#bfd6de',
    expressions: [{ id: 'neutral', name: '', assetId: 'mascote' }], defaultExpressionId: 'neutral',
  }],
};
// a transicao por desenho recorta o fundo novo num canvas: precisa de uma imagem de verdade
const sky = (from: string, to: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='640' height='360'><linearGradient id='g' x1='0' y1='0' x2='.4' y2='1'><stop stop-color='${from}'/><stop offset='1' stop-color='${to}'/></linearGradient><rect width='640' height='360' fill='url(#g)'/></svg>`)}`;
const skies: Record<string, string> = { antes: sky('#30223f', '#d28468'), depois: sky('#192236', '#658c9f') };
const still: Transition = { kind: 'none', duration: 0 };
const phrase = '[wave]O mar[/wave] [shake]treme[/shake]…[pause=0.45] [neon=#6cfff2]A luz[/neon] [rainbow]dança[/rainbow] [glow]e[/glow] [bounce]salta[/bounce] [speed=2][size=1.3]no céu![/size][/speed]';
const query = '(prefers-reduced-motion: reduce)';
function subscribe(change: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener('change', change);
  return () => media.removeEventListener('change', change);
}

function AudioSample({ url, volume }: { url?: string; volume: number }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    const el = audio.current!;
    return () => el.pause();
  }, []);
  useEffect(() => { audio.current!.volume = Math.max(0, Math.min(1, volume)); }, [volume]);
  return <>
    <audio ref={audio} preload="none" src={url || undefined} onEnded={() => setPlaying(false)} onPause={() => setPlaying(false)} />
    <button type="button" disabled={!url} onClick={e => {
      e.stopPropagation();
      const el = audio.current!;
      if (!el.paused) { el.pause(); return; }
      setError(false);
      el.currentTime = 0;
      void el.play().then(() => setPlaying(true), () => setError(true));
    }}>{playing ? '■ Parar' : url ? '▶ Ouvir' : 'Selecione um áudio'}</button>
    {error && <span>Falha ao tocar áudio.</span>}
  </>;
}

export function FxPreview({ nodeType, data, width = 240, assetUrl, imageUrl, reducedMotion }: FxPreviewProps) {
  const [, loaded] = useState(0);
  const system = useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => true);
  const d = { ...getDef(nodeType)?.defaults(), ...data };
  const rule = nodeType === 'background' ? d.transition as Partial<Transition> | undefined : undefined;
  const pictures: Record<string, string> = rule?.kind === 'rule' ? { ...skies } : {};
  const picture = rule?.kind === 'rule' && rule.rule === 'image' ? rule.ruleAssetId : (nodeType === 'sceneMask' && d.shape === 'image') || (nodeType === 'particles' && d.kind === 'image') ? d.assetId : null;
  const url = typeof picture === 'string' ? imageUrl?.(picture) : null;
  if (url) pictures[picture as string] = url;
  // o canvas da transicao so desenha imagem ja decodificada
  const waiting = Object.values(pictures).map(loadImage).filter((e) => e.state === 'loading');
  const pending = waiting.length > 0;
  useEffect(() => {
    if (!pending) return;
    let alive = true;
    void Promise.all(waiting.map((e) => e.done)).then(() => { if (alive) loaded((n) => n + 1); });
    return () => { alive = false; };
  });
  if (!hasFxPreview(nodeType)) return null;
  const reduced = !!reducedMotion || system;
  const signature = JSON.stringify([nodeType, d, reduced, url]);
  return <div className={nodeType === 'background' ? 'fxp-root fxp-background' : 'fxp-root'} style={{ width }}>
    {nodeType === 'playAudio'
      ? <AudioSample key={assetUrl} url={assetUrl} volume={Number(d.volume)} />
      : !pending && <Sample key={signature} type={nodeType} d={d} reduced={reduced} pictures={pictures} />}
  </div>;
}

const Sample = memo(function Sample({ type, d, reduced, pictures }: { type: string; d: Record<string, unknown>; reduced: boolean; pictures: Record<string, string> }) {
  const [cycle, setCycle] = useState(0);
  const playing = !reduced || cycle > 0;
  const show = type === 'showCharacter';
  const hide = type === 'hideCharacter';
  const scene = type === 'scene';
  const act = type === 'characterAction' ? normalizeAct(d) : null;
  const bg = type === 'background';
  const look = type === 'colorLook' ? normalizeLook(d) : null;
  const card = cardOf({ id: '', name: 'Capítulo 1', kind: 'story', nodes: [], edges: [] }, { id: '', type, position: { x: 0, y: 0 }, data: d });
  const text = type === 'textStyle' || type === 'dialogue';
  // texto na tela: o proprio bloco, no lugar e no tamanho dele; "tirar" mostra a saida
  const floating = type === 'showText' || type === 'hideText' ? {
    ...textOptions(type === 'showText' ? d : {}), text: String((type === 'showText' && d.text) || 'Três horas depois…'), style: null, source: { graphId: '', nodeId: '' },
    ...(type === 'hideText' && { duration: textDuration(d.duration) }),
  } : null;
  // camera e mover alternam entre a partida e o destino no mesmo palco, como o clima
  const keys = type === 'animate' ? keysOf(d) : null;
  const target = type === 'camera' ? 'camera' : keys ? targetOf(d) : 'character';
  const camera = type === 'camera' || (!!keys && target === 'camera');
  const layer = keys && target !== 'character' && target !== 'camera' ? target : null;
  const move = type === 'moveCharacter' || (!!keys && target === 'character');
  // clima e luz ficam ligados; "parar" e "apagar" mostram a saida de uma chuva ou de um halo
  const here = { graphId: '', nodeId: 'amostra' };
  const ambient = type === 'particles' || type === 'light';
  const stops = ambient && d.kind === 'stop';
  const fall = type === 'particles' ? stageParticles(stops ? { duration: d.duration } : d, here) ?? stageParticles({ kind: 'rain', duration: d.duration }, here) : undefined;
  const glow = type === 'light' ? stageLight(stops ? { duration: d.duration } : d, here) ?? stageLight({ kind: 'halo', duration: d.duration }, here) : undefined;
  // mascara: entra e sai no mesmo palco; "tirar" parte das faixas
  const masks = type === 'sceneMask';
  const mask = masks ? stageMask(d.shape === 'stop' ? { ...d, shape: Object.keys(MASK_SHAPES)[0], size: 12 } : d, here) : undefined;
  const toggles = !!layer || !!look || camera || move || stops || masks;
  const glide = camera || move || layer ? { duration: keys ? keys.at(-1)?.t ?? 0 : Math.max(0, Number(d.duration) || 0), ease: (d.ease ?? 'smooth') as MoveEase } : null;
  const transition = d.transition ? transitionOf(d.transition, !bg) : still;
  const ruled = bg && transition.kind === 'rule';
  const sided = (show || hide) && (transition.kind === 'slide' || transition.kind === 'offscreen') && transition.duration > 0;
  const effect = show ? normalizeQuickEffect(d) : getDef(type)?.category === 'Efeitos' ? normalizeEffect(d) : null;
  const effects = effect ? [effect] : [];
  const screen: ScreenEffect[] = [];
  if (type === 'screenEffect' || (scene && d.enterFx !== 'none')) screen.push({
    kind: (scene ? d.enterFx : d.kind) as ScreenEffect['kind'],
    duration: Number(scene ? d.enterDuration : d.duration),
    intensity: Number(scene ? d.enterIntensity : d.intensity),
    color: String(scene ? d.enterColor : d.color),
    ...(!scene && d.scope === 'world' && { scope: 'world' as const }),
  });
  const line = type === 'dialogue' ? String(d.text || phrase) : Number(d.size) > 2 ? 'Luz' : 'A noite chegou.';
  const speed = Number(d.speed ?? 1);
  const duration = text ? typingDuration(parseMarkup(line), 14, speed)
    : card ? card.fade * 1.35 + 1 : fall || glow ? (fall ?? glow)!.duration : mask ? mask.duration : floating ? floating.duration : glide ? glide.duration : look ? look.fade : act ? act.duration * act.times : screen[0]?.duration ?? (transition.kind === 'none' ? 0 : transition.duration);
  const continuous = (effects.length > 0 && !show) || (ambient && !stops);
  const period = Math.max(2.2, duration + 1, ...effects.map(f => (f.kind === 'flash' ? 2 + .5 / f.speed : (f.kind === 'breathe' ? 3.6 : 2.4) / f.speed)));
  useEffect(() => {
    if (!playing || (continuous && !reduced)) return;
    // reduzido: o clique mostra a partida por um instante (ciclo 1) e depois o movimento (ciclo 2)
    const starting = reduced && toggles && cycle === 1;
    const timer = window.setTimeout(() => setCycle(starting || !reduced ? cycle + 1 : 0), (starting ? 0.5 : period) * 1000);
    return () => window.clearTimeout(timer);
  }, [playing, continuous, reduced, toggles, cycle, period]);

  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (playing) return;
    // Congela o efeito no ponto representativo, inclusive animacoes da Web Animations API.
    const freeze = () => {
      for (const a of root.current!.getAnimations({ subtree: true })) {
        // transicao de CSS nao e do efeito: pausada, ela prenderia o palco no meio do ajuste de escala
        if ('transitionProperty' in a) continue;
        a.pause();
        const duration = Number(a.effect?.getTiming().duration ?? 0);
        const flash = type === 'fxFlash' || screen[0]?.kind === 'flash' || screen[0]?.kind === 'fadeIn';
        a.currentTime = duration * (flash ? .04 : act?.kind === 'startle' ? .1 : sided ? (hide ? .75 : .25) : bg && transition.kind === 'color' ? .7 : .5);
      }
    };
    freeze();
    // a reacao so comeca no segundo render do Stage, depois deste efeito e antes de pintar
    const raf = requestAnimationFrame(freeze);
    return () => cancelAnimationFrame(raf);
  });

  function render(before: boolean) {
    const there = !before && cycle % 2 === 0;
    const character: StageCharacter = {
      characterId: 'sample', expressionId: show || hide || act || toggles || floating || continuous ? 'neutral' : null, source: { graphId: '', nodeId: '' },
      x: 50, y: 100, flip: false, scale: 1, ...(move && !keys && there && {
        x: Number(d.x), y: Number(d.y), ...(d.changeScale === true && { scale: Number(d.scale) }), flip: d.side === 'flip',
      }), enter: show ? transition : still, effects: before ? [] : effects,
    };
    const goal = keys ? [...keys].reverse().find((k) => k.x !== undefined)?.x : Number(d.x);
    const aside = move && goal !== undefined && Math.abs(goal - 50) < 10 ? 20 : 50; // destino no meio: parte do lado
    // ida pela trilha do node, volta direta; a chave com o destino e a mesma que o jogo monta
    const home: PoseValues = layer ? TARGETS[layer].rest : camera ? { x: 50, y: 50, zoom: 1 } : { x: aside, y: 100, scale: 1, opacity: 1, angle: 0 };
    const end = keys && endOfTrack({ target, from: home, keys, duration: glide!.duration });
    if (move && !there) character.x = aside;
    if (keys && move && there) Object.assign(character, end);
    const spot = d.mode === 'point' ? { x: Number(d.x), y: Number(d.y) } : frameCharacter(character,
      d.framing === 'custom' ? Number(d.height) : d.framing === 'bust' ? 0.66 : d.framing === 'body' ? 0.5 : 0.82);
    // "voltar ao normal" parte de um close, para se ver a volta
    const lensOf = (there: boolean) => keys ? (camera && there ? cameraOf(end!) : undefined) : !camera || there === (d.mode === 'reset') ? undefined : clampCamera(spot.x, spot.y, d.mode === 'reset' ? 1.6 : Number(d.zoom));
    const lens = lensOf(there);
    const track: MotionTrack | null = !glide ? null : keys && there ? { target, from: home, keys, duration: glide.duration } : (() => {
      const normal = { x: 50, y: 50, zoom: 1 };
      const duration = keys ? Math.min(0.6, glide.duration) : glide.duration;
      const to = layer ? home : camera ? lens ?? normal : poseOf(character);
      const from = keys ? end! : camera ? lensOf(!there) ?? normal : there ? home : {
        ...home, x: Number(d.x), y: Number(d.y), ...(d.changeScale === true && { scale: Number(d.scale) }),
      };
      return { target, from, keys: [{ id: 'k1', t: duration, ease: glide.ease, ...to }], duration };
    })();
    const old = { assetId: ruled ? 'antes' : null, name: '', transition: still };
    const masked = !!mask && there === (d.shape !== 'stop');
    const frame: StageProps['frame'] = {
      background: { ...old, ...(ruled && !before && { assetId: 'depois' }), transition: bg ? transition : still },
      characters: (hide && !before) || (show && before) || text ? [] : [character],
      // a caixa de fala deixa ver o alcance do efeito de tela
      blocker: card && !before ? { kind: 'wait', ref: { graphId: '', nodeId: '' }, seconds: duration, card } : type === 'screenEffect' ? {
        kind: 'dialogue', ref: { graphId: '', nodeId: '' }, speakerId: null, speakerName: null, text: 'Fala', style: null, speed: 1,
      } : null,
      music: null,
      ...(floating && (type === 'showText' ? !before : before) && { texts: [floating] }),
      // o clima alterna entre ligado e desligado no mesmo palco, para a passagem aparecer
      ...(lens && { camera: lens }),
      ...(fall && !(stops && there) && { particles: fall }),
      ...(glow && !(stops && there) && { light: glow }),
      ...(masked && { mask }),
      ...(look?.value && there && { look: { [look.target]: look.value } }),
      // parado, entrar ou sair com lado mostra o meio do caminho; assim cada lado tem um quadro proprio
      // sem motion o Stage trata o quadro como restaurado e descarta os efeitos de tela
      motion: playing || toggles || screen.length > 0 || ((act || sided || ruled) && !before) ? {
        background: bg ? old : undefined, entering: show ? ['sample'] : [],
        ...(act && !before && { acting: [{ ...act, characterId: 'sample' }] }),
        ...(track && playing && { tracks: layer ? { [layer]: track } : camera ? { camera: track } : { actors: { sample: track } } }),
        ...(fall && playing && { particles: stops && there ? { entering: false, out: fall } : { entering: !reduced || !stops } }),
        ...(glow && playing && { light: stops && there ? { entering: false, out: glow } : { entering: !reduced || !stops } }),
        ...(mask && playing && { mask: masked ? { entering: true } : { entering: false, out: mask } }),
        ...(look && playing && { look: { [look.target]: look.fade } }),
        ...(floating && { texts: type === 'showText' ? { entering: [floating.name], exiting: [] } : { entering: [], exiting: [floating] } }),
        ...(card && { card: { enter: true, same: false } }),
        exiting: hide && transition.kind !== 'none' && transition.duration > 0 ? [{ character, transition }] : [],
      } : undefined,
    };
    if (layer) {
      if (layer === 'light') frame.light = stageLight({ kind: 'halo' }, here);
      if (layer === 'particles') frame.particles = stageParticles({ kind: 'rain' }, here);
      if (layer === 'mask') frame.mask = stageMask({ shape: keys?.some(k => k.top != null || k.bottom != null || k.left != null || k.right != null) ? 'bars' : 'circle' }, here);
      TARGETS[layer].write(frame, there && end ? end : home);
    }
    return <div className={before ? 'fxp-before' : 'fxp-after'}>
      {/* reduzido: parado mostra um quadro congelado; o movimento so toca no clique (pedido explicito), flash nunca */}
      <Stage key={toggles ? `look${reduced && playing}` : cycle} project={project} frame={frame} animKey={cycle} effectsKey={cycle}
        comfort={reduced && playing ? { reduceMotion: false, noFlashes: true } : (ambient || layer) && !playing ? { reduceMotion: true, noFlashes: true } : undefined}
        cardClock="run" screenEffects={before ? [] : screen} cps={0} ruleAt={playing ? undefined : 0.5} assetUrl={id => id === 'mascote' ? corpo : pictures[id ?? ''] && !isMissing(pictures[id!]!) ? pictures[id!]! : null}
        overlay={text && <div className="fxp-text">
          <TypingText text={line} cps={14} nodeSpeed={speed} style={type === 'textStyle' && !before ? d : null}
            playKey={cycle} complete={!playing} reveal={isReveal(d.reveal) ? d.reveal : 'type'} />
        </div>} />
    </div>;
  }
  return <div ref={root} className={playing ? reduced ? 'fxp-once' : 'fxp-live' : 'fxp-static'}>
    {!playing && render(true)}
    {render(false)}
    {!playing && <button type="button" aria-label="Reproduzir uma vez" onClick={e => {
      e.stopPropagation();
      setCycle(1);
    }}>▶</button>}
  </div>;
}, () => true); // A chave inclui todos os parametros. Render externo nao reinicia o efeito.
