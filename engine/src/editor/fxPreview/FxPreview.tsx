/**
 * FxPreview recebe nodeType e data do catálogo, width em px (240 por padrão),
 * assetUrl resolvida para playAudio e reducedMotion para forçar a amostra estática.
 * hasFxPreview(nodeType) indica suporte. Não lê o projeto nem executa o grafo.
 */
import { memo, useLayoutEffect, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import corpo from '../../assets/fude/corpo.webp';
import { getDef } from '../../core/catalog';
import { cardOf } from '../../core/cards';
import { normalizeAct } from '../../core/fx/acts';
import { normalizeLook } from '../../core/fx/look';
import { normalizeEffect, normalizeQuickEffect } from '../../core/fx/registry';
import { transitionOf } from '../../core/interpreter';
import { parseMarkup, typingDuration } from '../../core/text/markup';
import { isReveal, textDuration, textOptions } from '../../core/text/stageText';
import type { Project, ScreenEffect, StageCharacter, Transition } from '../../core/types';
import { Stage, type StageProps } from '../../preview/Stage';
import { TypingText } from '../../preview/TypingText';
import './fxPreview.css';

export interface FxPreviewProps {
  nodeType: string;
  data: Record<string, unknown>;
  width?: number;
  assetUrl?: string;
  reducedMotion?: boolean;
}

const supported = ['scene', 'background', 'showCharacter', 'hideCharacter', 'characterAction', 'screenEffect', 'colorLook', 'dialogue', 'textStyle', 'showText', 'hideText', 'playAudio', 'titleCard', 'passage', 'credits', 'end'];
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

export function FxPreview({ nodeType, data, width = 240, assetUrl, reducedMotion }: FxPreviewProps) {
  const system = useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => true);
  if (!hasFxPreview(nodeType)) return null;
  const d = { ...getDef(nodeType)?.defaults(), ...data };
  const reduced = !!reducedMotion || system;
  const signature = JSON.stringify([nodeType, d, reduced]);
  return <div className={nodeType === 'background' ? 'fxp-root fxp-background' : 'fxp-root'} style={{ width }}>
    {nodeType === 'playAudio'
      ? <AudioSample key={assetUrl} url={assetUrl} volume={Number(d.volume)} />
      : <Sample key={signature} type={nodeType} d={d} reduced={reduced} />}
  </div>;
}

const Sample = memo(function Sample({ type, d, reduced }: { type: string; d: Record<string, unknown>; reduced: boolean }) {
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
  const transition = d.transition ? transitionOf(d.transition, !bg) : still;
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
    : card ? card.fade * 1.35 + 1 : floating ? floating.duration : look ? look.fade : act ? act.duration * act.times : screen[0]?.duration ?? (transition.kind === 'none' ? 0 : transition.duration);
  const continuous = effects.length > 0 && !show;
  const period = Math.max(2.2, duration + 1, ...effects.map(f => (f.kind === 'flash' ? 2 + .5 / f.speed : (f.kind === 'breathe' ? 3.6 : 2.4) / f.speed)));
  useEffect(() => {
    if (!playing || (continuous && !reduced)) return;
    const timer = window.setTimeout(() => setCycle(reduced ? 0 : cycle + 1), period * 1000);
    return () => window.clearTimeout(timer);
  }, [playing, continuous, reduced, cycle, period]);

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
    const character: StageCharacter = {
      characterId: 'sample', expressionId: show || hide || act || look || floating || continuous ? 'neutral' : null, source: { graphId: '', nodeId: '' },
      x: 50, y: 100, flip: false, scale: 1, enter: show ? transition : still, effects: before ? [] : effects,
    };
    const old = { assetId: null, name: '', transition: still };
    const frame: StageProps['frame'] = {
      background: { ...old, transition: bg ? transition : still },
      characters: (hide && !before) || (show && before) || text ? [] : [character],
      // a caixa de fala deixa ver o alcance do efeito de tela
      blocker: card && !before ? { kind: 'wait', ref: { graphId: '', nodeId: '' }, seconds: duration, card } : type === 'screenEffect' ? {
        kind: 'dialogue', ref: { graphId: '', nodeId: '' }, speakerId: null, speakerName: null, text: 'Fala', style: null, speed: 1,
      } : null,
      music: null,
      ...(floating && (type === 'showText' ? !before : before) && { texts: [floating] }),
      // o clima alterna entre ligado e desligado no mesmo palco, para a passagem aparecer
      ...(look?.value && !before && cycle % 2 === 0 && { look: { [look.target]: look.value } }),
      // parado, entrar ou sair com lado mostra o meio do caminho; assim cada lado tem um quadro proprio
      // sem motion o Stage trata o quadro como restaurado e descarta os efeitos de tela
      motion: playing || look || screen.length > 0 || ((act || sided) && !before) ? {
        background: bg ? old : undefined, entering: show ? ['sample'] : [],
        ...(act && !before && { acting: [{ ...act, characterId: 'sample' }] }),
        ...(look && playing && { look: { [look.target]: look.fade } }),
        ...(floating && { texts: type === 'showText' ? { entering: [floating.name], exiting: [] } : { entering: [], exiting: [floating] } }),
        ...(card && { card: { enter: true, same: false } }),
        exiting: hide && transition.kind !== 'none' && transition.duration > 0 ? [{ character, transition }] : [],
      } : undefined,
    };
    return <div className={before ? 'fxp-before' : 'fxp-after'}>
      {/* reduzido: parado mostra um quadro congelado; o movimento so toca no clique (pedido explicito), flash nunca */}
      <Stage key={look ? 'look' : cycle} project={project} frame={frame} animKey={cycle} effectsKey={cycle}
        comfort={reduced && playing ? { reduceMotion: false, noFlashes: true } : undefined}
        cardClock="run" screenEffects={before ? [] : screen} cps={0} assetUrl={id => id === 'mascote' ? corpo : null}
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
