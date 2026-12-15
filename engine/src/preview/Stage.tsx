// Renderizador do jogo (D9). Usado pelo preview do editor e pelo modo jogador.
// Resolucao virtual 1280x720 escalada para o container.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Blocker, CardValue, EffectValue, Frame, GraphRef, LookTarget, LookValue, Project, ScreenEffect, StageCharacter, StageText, Transition } from '../core/types';
import type { StageMotion } from '../core/interpreter';
import { configOf } from '../core/graph';
import { actKeyframes, type StageAct } from '../core/fx/acts';
import { FULL_COMFORT, fxDef, type Comfort } from '../core/fx/registry';
import { DEFAULT_HUD_CONFIG } from '../core/systems/api';
import { dialogBoxClass, dialogBoxStyle, dialogTextStyle, hudBarStyle, hudButtonVars, HudMock } from './dialogBox';
import { stripMarkup } from '../core/text/markup';
import { CardLayer, cardCovers, cardMoves, cardOfBlocker, type CardClock } from './CardLayer';
import { StageTextBox, useReadingFit } from './TextLayer';
import { TypingText } from './TypingText';
import './stage.css';

export const VW = 1280;
export const VH = 720;

/**
 * Trechos ja apresentados. Vale para todos os palcos: destacar ou devolver a previa remonta o Stage,
 * e voltar no historico depois disso nao pode repetir entrada, reacao ou flash.
 */
const seen = new WeakSet<StageMotion>();

export interface StageProps {
  project: Project;
  frame: Frame & { motion?: StageMotion };
  /** muda para reproduzir as animacoes de entrada/digitacao */
  animKey: number;
  /** efeitos de tela a tocar (reproduz quando effectsKey muda) */
  screenEffects: ScreenEffect[];
  effectsKey: number;
  cps: number;
  assetUrl: (assetId: string | null | undefined) => string | null;
  editable?: boolean;
  still?: boolean;
  /** conforto do jogador (etapa 6): movimento reduzido e sem flashes. Ausente = completo. */
  comfort?: Comfort;
  /** tamanho de leitura do jogador (etapa 11). Ausente = 1, o tamanho do autor */
  textScale?: number;
  /** relogio do cartao em cena; parado (padrao) espera o clique */
  cardClock?: CardClock;
  /** id do node selecionado no editor (destaca o personagem de origem) */
  highlight?: GraphRef | null;
  onCharacterMove?: (source: GraphRef, x: number, y: number) => void;
  onCharacterClick?: (source: GraphRef) => void;
  onTextMove?: (source: GraphRef, x: number, y: number) => void;
  onTextClick?: (source: GraphRef) => void;
  /** clique para avancar (fala/fim/espera) */
  onAdvance?: () => void;
  onChoose?: (optionId: string) => void;
  onScreen?: (result: string) => void;
  onTypingDone?: () => void;
  /** desenho customizado de telas de sistema (modo jogador) */
  renderScreen?: (b: Extract<Blocker, { kind: 'screen' }>) => ReactNode;
  overlay?: ReactNode;
  /** botoes do HUD (modo jogador); o Stage decide onde ficam conforme o Config: HUD */
  hud?: ReactNode;
  /** editor: mostra botoes de mentira para ver o layout */
  hudMock?: boolean;
}

const animated = (t: { kind: string; duration: number } | null | undefined) => !!t && t.kind !== 'none' && t.duration > 0;

const sameRef = (a?: GraphRef | null, b?: GraphRef | null) => !!a && !!b && a.graphId === b.graphId && a.nodeId === b.nodeId;

const fxVars = (fx: EffectValue) => ({
  '--i': fx.intensity, '--s': fx.speed, '--c': fx.color ?? (fx.kind === 'silhouette' ? '#000000' : '#ffffff'),
}) as React.CSSProperties;

const REACH: Partial<Record<EffectValue['kind'], number>> = { shake: 10, float: 30, blur: 42, glow: 80 };

/**
 * Ponto de partida (ou de chegada, na saida) das transicoes com lado. Sem lado = direita, como na 0.8.0.
 * O ator e ancorado no centro-base: "de fora da tela" soma a distancia ate a borda, o proprio tamanho ja com escala
 * e o quanto os efeitos dele passam do corpo. min/max evita andar para o lado errado quando a posicao ja esta fora.
 */
function sideVars(t: Transition, { x, y, scale, effects }: StageCharacter): React.CSSProperties | undefined {
  const side = t.side ?? 'right';
  if (t.kind === 'slide') {
    const [dx, dy] = { left: ['-100%', '0'], right: ['100%', '0'], top: ['0', '-50%'], bottom: ['0', '50%'] }[side]!;
    return { '--from-x': dx, '--from-y': dy } as React.CSSProperties;
  }
  if (t.kind !== 'offscreen') return undefined;
  // quanto cada efeito avanca alem do corpo, em px (REACH) ou em fracao do tamanho (pulsar, respirar), ver stage.css
  const grow = effects.reduce((g, fx) => g * (1 + fx.intensity * (fx.kind === 'pulse' ? 0.1 : fx.kind === 'breathe' ? 0.03 : 0)), scale);
  const reach = grow * effects.reduce((r, fx) => r + (REACH[fx.kind] ?? 0) * fx.intensity, 20);
  const px = (x / 100) * VW;
  const py = (y / 100) * VH;
  const [dx, dy] = {
    left: [`min(0px, calc(${-px - reach}px - ${50 * grow}%))`, '0px'],
    right: [`max(0px, calc(${VW - px + reach}px + ${50 * grow}%))`, '0px'],
    top: ['0px', `min(0px, ${-py - reach}px)`],
    bottom: ['0px', `max(0px, calc(${VH - py + reach}px + ${100 * grow}%))`],
  }[side]!;
  return { '--from-x': dx, '--from-y': dy } as React.CSSProperties;
}

/** Transicao entre dois fundos: o que o novo, o antigo e a cor do meio fazem (chaves em stage.css). */
function backdropAnimation(t: Transition) {
  const side = t.side ?? 'right';
  const [x, y] = ({ left: [-100, 0], right: [100, 0], top: [0, -100], bottom: [0, 100] } as const)[side];
  const time = `${t.duration}s ease both`;
  const legacy = t.kind === 'fade' || t.kind === 'dissolve' || t.kind === 'slide';
  return {
    vars: {
      '--from-x': `${x}%`, '--from-y': `${y}%`, '--to-x': `${-x}%`, '--to-y': `${-y}%`,
      // o lado de onde a cortina vem e o primeiro a aparecer
      '--clip': { left: 'inset(0 100% 0 0)', right: 'inset(0 0 0 100%)', top: 'inset(0 0 100% 0)', bottom: 'inset(100% 0 0 0)' }[side],
    } as React.CSSProperties,
    next: legacy ? `stage-${t.kind} ${time}` : `bg-${t.kind} ${time}`,
    under: t.kind === 'push' || t.kind === 'zoom' || t.kind === 'blur' ? `bg-${t.kind}-out ${time}` : undefined,
    color: t.kind === 'color' ? `bg-color-mid ${t.duration}s linear both` : undefined,
  };
}

/** Clima de cor: filtro da camada. Lista sempre na mesma ordem, para o navegador interpolar de uma para outra. */
const lookFilter = (v: LookValue | undefined) =>
  v && `brightness(${v.brightness}) contrast(${v.contrast}) saturate(${v.saturation}) sepia(${v.sepia})`;

/** Tinta e vinheta do clima, por cima da camada filtrada. Continuam montadas depois do primeiro uso, para poder sumir aos poucos. */
function LookLayers({ value, time }: { value: LookValue | undefined; time: number }) {
  const transition = `opacity ${time}s ease, background-color ${time}s ease`;
  return <>
    <div className="look-tint" style={{ opacity: value?.tintAmount ?? 0, backgroundColor: value?.tint, transition }} />
    <div className="look-vignette" style={{ opacity: value?.vignette ?? 0, transition }} />
  </>;
}

/**
 * Empilha um wrapper por efeito para as transformacoes se somarem (R1.3: ordem importa).
 * `still` (storyboard, movimento reduzido): estado estatico do efeito; o que so move fica em repouso.
 */
function EffectStack({ effects, still, children }: { effects: EffectValue[]; still: boolean; children: ReactNode }) {
  return effects.reduceRight<ReactNode>((inner, fx, i) => {
    const def = fxDef(fx.kind);
    if (!def || def.layer === 'mask' || (still && def.moving)) return inner;
    return (
      <div key={i} className={`fx fx-${fx.kind} ${still ? 'fx-static' : ''}`} style={fxVars(fx)}>
        {inner}
      </div>
    );
  }, children);
}

interface DragState {
  source: GraphRef;
  characterId: string;
  dx: number;
  dy: number;
  x: number;
  y: number;
  moved: boolean;
}

export function Stage(props: StageProps) {
  const { frame, project, assetUrl, still } = props;
  const comfort = props.comfort ?? FULL_COMFORT;
  /** sem animacao decorativa: storyboard ou movimento reduzido (mesmo estado estatico) */
  const calm = !!still || comfort.reduceMotion;
  const noFlash = calm || comfort.noFlashes;
  const editable = !still && props.editable;
  const hud = configOf(project, 'hudConfig', DEFAULT_HUD_CONFIG);
  const boxStyle = dialogBoxStyle(hud);
  const hudButtons = still ? null : props.hud ?? (props.hudMock ? <HudMock hud={hud} /> : null);
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  const [completedKey, setCompletedKey] = useState<number | null>(null);
  const typingDone = completedKey === props.animKey;
  const [skipKey, setSkipKey] = useState(0);
  const [drag, setDrag] = useState<DragState | null>(null);
  const motion = still ? undefined : frame.motion;
  const current = useRef<StageMotion | undefined>(undefined);
  const [screen, setScreen] = useState({ effects: props.screenEffects, key: props.effectsKey });
  const [exits, setExits] = useState<StageMotion['exiting']>([]);
  const [entries, setEntries] = useState(new Map<string, number>());
  /** textos na tela: os que sairam (some a copia) e em que trecho cada um entrou */
  const [textExits, setTextExits] = useState<{ key: string; text: StageText; only?: number }[]>([]);
  const [textEntries, setTextEntries] = useState(new Map<string, number>());
  /** letras ja digitadas de cada texto: sair no meio nao pode revelar o resto */
  const textProgress = useRef(new Map<string, { current?: number }>());
  const progressOf = (name: string) => {
    let p = textProgress.current.get(name);
    if (!p) textProgress.current.set(name, p = {});
    return p;
  };
  const [backdrop, setBackdrop] = useState<{ key: number; under: Frame['background']; done?: boolean } | null>(null);
  /** cartao que saiu, desenhado por cima do quadro novo: um cartao opaco cobre a troca de cena */
  const [leaving, setLeaving] = useState<{ key: number; card: CardValue; same: boolean } | null>(null);
  /** trecho restaurado ou cortado por uma troca de conforto: a entrada do cartao dele nao toca */
  const cardCut = useRef<StageMotion | undefined>(undefined);
  const content = useRef<HTMLDivElement>(null);
  /** fundo e atores; a caixa de fala, as escolhas e as telas ficam fora */
  const world = useRef<HTMLDivElement>(null);
  const [acts, setActs] = useState<{ from: StageMotion; list: StageAct[] } | null>(null);
  const actors = useRef(new Map<string, HTMLDivElement>());
  const acting = useRef(new Map<string, Animation[]>());
  const stopActs = () => {
    for (const list of acting.current.values()) list.forEach(a => a.cancel());
    acting.current.clear();
    setActs(null);
  };

  useLayoutEffect(() => {
    if (still) return;
    // O historico do editor reutiliza snapshots. Voltar nao deve repetir a saida.
    const restore = !motion || (current.current !== motion && seen.has(motion));
    // movimento reduzido: nada transitorio entra no estado (reativar depois nao pode tocar o que foi pulado)
    const drop = restore || comfort.reduceMotion;
    current.current = motion;
    if (motion) seen.add(motion);
    if (drop || props.screenEffects.length) {
      setScreen(old => {
        const effects = drop ? [] : comfort.noFlashes ? props.screenEffects.filter(fx => fx.kind !== 'flash') : props.screenEffects;
        return old.key === props.effectsKey && old.effects === effects ? old : { effects, key: props.effectsKey };
      });
    }
    const out = motion?.card?.out;
    const covered = cardCovers(out);
    // Uma fala curta nao interrompe a saida. Reaparecer ou restaurar cancela a copia.
    if (drop || motion.background !== undefined) {
      setBackdrop(!drop && !covered ? { key: props.animKey, under: motion.background ?? null } : null);
    }
    if (drop) {
      cardCut.current = motion;
      setLeaving(null);
    }
    else if (out) setLeaving(cardMoves(out) ? { key: props.animKey, card: out, same: !!motion.card?.same } : null);
    setEntries(old => {
      if (drop) return new Map();
      const next = new Map(old);
      for (const id of motion?.entering ?? []) next.set(id, props.animKey);
      for (const e of motion?.exiting ?? []) next.delete(e.character.characterId);
      return next;
    });
    // Saida sem animacao (nenhuma transicao ou movimento reduzido) some na hora: nao ha animationend para esperar.
    setExits(old => !drop && !covered ? [
      ...old.filter(e => !motion.entering.includes(e.character.characterId)
        && !motion.exiting.some(n => n.character.characterId === e.character.characterId)),
      ...motion.exiting.filter(e => animated(e.transition)),
    ] : []);
    const texts = motion?.texts;
    const shown = texts?.exiting.map(t => textProgress.current.get(t.name)?.current) ?? [];
    setTextEntries(old => {
      if (drop) return new Map();
      if (!texts) return old;
      const next = new Map(old);
      for (const t of texts.exiting) next.delete(t.name);
      for (const name of texts.entering) next.set(name, props.animKey);
      return next;
    });
    setTextExits(old => drop || covered ? [] : !texts ? old : [
      ...old.filter(e => !e.key.startsWith(`${props.animKey}-`) && !texts.entering.includes(e.text.name)),
      ...texts.exiting.flatMap((text, i) => {
        if (text.duration <= 0) return [];
        // quem vai digitar no mesmo lugar precisa dele livre logo
        const typed = texts.entering.includes(text.name) && frame.texts?.some(t => t.name === text.name && t.enter === 'type');
        return [{ key: `${props.animKey}-${i}`, only: shown[i], text: typed ? { ...text, duration: Math.min(text.duration, 0.2) } : text }];
      }),
    ]);
    if (drop) stopActs();
    else if (motion.acting?.length) {
      const list = motion.acting;
      setActs(old => old?.from === motion ? old : { from: motion, list });
    }
  }, [still, motion, props.animKey, props.effectsKey]);

  // Sem animationend (palco escondido no meio da saida) o cartao sai pelo relogio: nada fica coberto para sempre.
  useEffect(() => {
    if (!leaving) return;
    const view = outer.current?.ownerDocument.defaultView ?? window;
    const t = view.setTimeout(() => setLeaving(old => (old === leaving ? null : old)), leaving.card.fade * 1000 + 300);
    return () => view.clearTimeout(t);
  }, [leaving]);

  // Trocar o conforto com o quadro montado descarta o que estava em andamento (saidas, entradas, efeitos de tela).
  // Sem isso, reativar o movimento ressuscitaria um ator que ja saiu ou repetiria um flash antigo.
  const comfortKey = `${comfort.reduceMotion}:${comfort.noFlashes}`;
  const lastComfort = useRef(comfortKey);
  useLayoutEffect(() => {
    if (lastComfort.current === comfortKey) return;
    lastComfort.current = comfortKey;
    setScreen(old => ({ effects: [], key: old.key }));
    setExits([]);
    setEntries(new Map());
    setTextExits([]);
    setTextEntries(new Map());
    setBackdrop(null);
    setLeaving(null);
    cardCut.current = current.current;
    stopActs();
  }, [comfortKey]);

  // Reacoes de ator: evento unico, sobre o elemento ja montado com a chave de entrada definitiva.
  useLayoutEffect(() => {
    if (!acts) return;
    const ids = new Set(acts.list.map(a => a.characterId));
    for (const id of ids) {
      acting.current.get(id)?.forEach(a => a.cancel());
      const el = actors.current.get(id);
      if (!el) continue;
      // espera o que falta da entrada (deste trecho ou do anterior); reacoes seguidas tocam uma depois da outra
      let delay = Math.max(0, ...(el.closest('.char')?.getAnimations() ?? [])
        .map(a => Number(a.effect?.getComputedTiming().endTime ?? 0) - Number(a.currentTime ?? 0)));
      acting.current.set(id, acts.list.filter(a => a.characterId === id).map(a => {
        const animation = el.animate(actKeyframes(a.kind, a.intensity), { duration: a.duration * 1000, iterations: a.times, delay });
        delay += a.duration * a.times * 1000;
        return animation;
      }));
    }
  }, [acts]);

  // Animacoes independentes evitam que o desfoque sobrescreva o tremor.
  useLayoutEffect(() => {
    if (still) return;
    const animations = screen.effects.flatMap(({ kind, duration, intensity, scope }) => {
      if (duration <= 0 || comfort.reduceMotion) return [];
      const el = (scope === 'world' ? world : content).current!;
      const options = { duration: duration * 1000, composite: 'add' as const };
      if (kind === 'blur') return [el.animate({ filter: ['blur(0px)', `blur(${14 * intensity}px)`, 'blur(0px)'] }, options)];
      if (kind !== 'shake') return [];
      return [el.animate([0, -1, 1, -1, 1, -1, 0].map(n => ({
        transform: `translate(${24 * intensity * n}px, ${-10 * intensity * n}px)`,
      })), options)];
    });
    return () => animations.forEach(a => a.cancel());
  }, [still, screen, comfort.reduceMotion]);

  useLayoutEffect(() => {
    const el = outer.current;
    const view = el?.ownerDocument.defaultView;
    if (!el || !view) return;
    const ro = new view.ResizeObserver(() => setScale(el.clientWidth / VW));
    ro.observe(el);
    setScale(el.clientWidth / VW);
    return () => ro.disconnect();
  }, []);

  const toPct = (clientX: number, clientY: number) => {
    const r = inner.current!.getBoundingClientRect();
    return { x: ((clientX - r.left) / r.width) * 100, y: ((clientY - r.top) / r.height) * 100 };
  };

  const onCharDown = (e: React.PointerEvent, c: StageCharacter) => {
    e.stopPropagation();
    if (!editable) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    const p = toPct(e.clientX, e.clientY);
    setDrag({ source: c.source, characterId: c.characterId, dx: c.x - p.x, dy: c.y - p.y, x: c.x, y: c.y, moved: false });
  };
  const onCharMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const p = toPct(e.clientX, e.clientY);
    const x = Math.round((p.x + drag.dx) * 10) / 10;
    const y = Math.round((p.y + drag.dy) * 10) / 10;
    setDrag({ ...drag, x, y, moved: drag.moved || Math.abs(x - drag.x) + Math.abs(y - drag.y) > 0.3 });
  };
  const onCharUp = (c: StageCharacter) => {
    if (drag?.moved) props.onCharacterMove?.(drag.source, drag.x, drag.y);
    else props.onCharacterClick?.(c.source);
    setDrag(null);
  };

  const b = frame.blocker;
  // cartao cheio ainda saindo: o primeiro clique termina a saida, como termina a digitacao de uma fala
  const covering = !!leaving && !calm && leaving.card.layout === 'full' && !leaving.same;
  const clickAdvance = () => {
    if (covering) {
      setLeaving(null);
      return;
    }
    if (!b) return;
    if (b.kind === 'dialogue' && !typingDone) {
      setSkipKey((k) => k + 1);
      setCompletedKey(props.animKey);
      return;
    }
    if (b.kind === 'dialogue' || b.kind === 'end' || b.kind === 'wait') props.onAdvance?.();
  };

  const card = cardOfBlocker(b);
  const textScale = props.textScale ?? 1;
  /** fala fora da caixa: legenda embaixo, no centro ou em cima */
  const place = b?.kind === 'dialogue' ? b.place : undefined;
  const boxRef = useReadingFit(textScale, place ? place === 'center' : hud.dialogPosition === 'middle', [b, hud, place, hudButtons !== null]);
  const hudInBox = hud.hudPosition === 'box' && !place;
  const background = frame.background;
  // sem clarões, passar por uma cor vira uma fusão simples
  const bgTransition: Transition | undefined = noFlash && background?.transition.kind === 'color'
    ? { kind: 'fade', duration: background.transition.duration } : background?.transition;
  const change = !calm && backdrop && bgTransition && animated(bgTransition) ? backdropAnimation(bgTransition) : null;

  // Clima de cor: a troca so e gradual no trecho que a fez. Voltar, carregar ou remontar cai direto no destino.
  const lookUsed = useRef(false);
  if (frame.look) lookUsed.current = true;
  const fresh = !!motion && (current.current === motion || !seen.has(motion));
  const lookTime = (target: LookTarget) => calm || !fresh || cardCovers(motion?.card?.out) ? 0 : motion?.look?.[target] ?? 0;
  const { world: worldLook, background: backLook } = frame.look ?? {};
  // O desfoque e sempre so do fundo. Cada vaga tem a sua camada e o seu tempo: trocar uma nao arrasta a outra.
  const backStyle = (target: LookTarget, filter: string | undefined, blur = 0): React.CSSProperties => ({
    filter: filter || blur ? `${filter ?? ''} blur(${blur}px)`.trim() : undefined,
    transform: blur ? `scale(${1 + blur / 180})` : undefined, // esconde a borda que o desfoque deixaria transparente
    transition: `filter ${lookTime(target)}s ease, transform ${lookTime(target)}s ease`,
  });
  // tinta e piscar usam mascara; parados viram a tinta fixa (o piscar, fraca)
  // silhueta: cor opaca na mesma camada, sempre parada
  const tintLayers = (effects: EffectValue[]) => effects.map((fx, index) => {
    const def = fxDef(fx.kind);
    if (def?.layer !== 'mask') return null;
    const fixed = calm || (def.flashy && noFlash);
    return (
      <div key={index} className={`fx-${fx.kind} ${fixed ? 'fx-static' : ''}`} style={fxVars(fx)}><div className="tint-layer" /></div>
    );
  });
  // destaque de quem fala: escurece os outros atores durante a fala (narrador ou falante fora de cena: ninguem)
  const speakerId = b?.kind === 'dialogue' ? b.speakerId : null;
  const focusOn = hud.speakerFocus === 'dim' && !!speakerId && frame.characters.some((c) => c.characterId === speakerId);
  const dimmed = (characterId: string) => focusOn && characterId !== speakerId;
  const dimFilter = `brightness(${1 - Math.min(1, Math.max(0, hud.speakerDim)) * 0.6})`;
  const screenLayers = (scope: ScreenEffect['scope']) => !calm && screen.effects.map((fx, i) => fx.scope === scope
    && fx.duration > 0 && fx.kind !== 'shake' && fx.kind !== 'blur' && !(fx.kind === 'flash' && noFlash) && (
    <div key={`${screen.key}-${i}`} className={`scr-${fx.kind}`} style={{
      [`--${fx.kind}-d`]: `${fx.duration}s`, [`--${fx.kind}-i`]: fx.intensity, [`--${fx.kind}-c`]: fx.color,
    } as React.CSSProperties} />
  ));
  const bgLayer = (bg: NonNullable<Frame['background']>, under: boolean) => {
    const url = assetUrl(bg.assetId);
    const animation = under ? change?.under : change?.next;
    return (
      <div
        className={`bg ${under ? 'bg-under' : ''}`}
        style={animation ? { ...change!.vars, animation } : undefined}
        onAnimationEnd={under || !change ? undefined : e => {
          // terminou: o fundo antigo sai da arvore (nao aparece por tras de imagem com transparencia)
          if (e.target === e.currentTarget) setBackdrop(old => old && { ...old, under: null, done: true });
        }}
      >
        {url ? <img src={url} alt="" draggable={false} decoding="sync" /> : <div className="bg-placeholder">{under ? '' : bg.name || 'Fundo'}</div>}
      </div>
    );
  };

  return (
    <div className={`stage-outer ${calm ? 'stage-calm' : ''}`} ref={outer} inert={still}>
      <div
        className="stage"
        ref={inner}
        style={{ width: VW, height: VH, transform: `scale(${scale})`, ...(textScale !== 1 && { '--ts': textScale }) } as React.CSSProperties}
        onClick={still ? undefined : clickAdvance}
      >
        <div ref={content} className="stage-content">
          {screenLayers(undefined)}
          <div ref={world} className="stage-world">
          {screenLayers('world')}
          <div className="stage-look" style={{ filter: lookFilter(worldLook), transition: `filter ${lookTime('world')}s ease` }}>
          <div className="stage-back" style={backStyle('background', lookFilter(backLook), backLook?.blur)}>
          <div className="stage-back-blur" style={backStyle('world', undefined, worldLook?.blur)}>
            {/* chave por troca: reaproveitar o elemento manteria a saida anterior pela metade */}
            {change && backdrop?.under && <div key={`under${backdrop.key}`}>{bgLayer(backdrop.under, true)}</div>}
            {background && <div key={`bg${backdrop?.key}`}>{bgLayer(background, false)}</div>}
            {change?.color && !backdrop?.done && (
              <div key={`mid${backdrop?.key}`} className="bg" style={{ background: bgTransition!.color ?? '#000000', animation: change.color }} />
            )}
          </div>
          </div>
          {lookUsed.current && <div className="look-back"><LookLayers value={backLook} time={lookTime('background')} /></div>}

          {(still ? frame.characters : [...frame.characters, ...exits.map(e => e.character)]).map((c) => {
            const ch = project.characters.find((x) => x.id === c.characterId);
            const expr = ch?.expressions.find((e) => e.id === c.expressionId);
            const url = assetUrl(expr?.assetId);
            const isDrag = !still && drag?.characterId === c.characterId;
            const x = isDrag ? drag!.x : c.x;
            const y = isDrag ? drag!.y : c.y;
            const exit = still ? undefined : exits.find(e => e.character === c);
            const transition = calm ? null : exit?.transition ?? (entries.has(c.characterId) ? c.enter : null);
            const animation = transition && animated(transition)
              ? `stage-${transition.kind} ${transition.duration}s ease ${exit ? 'reverse' : 'normal'} both` : undefined;
            if (exit && !animation) return null;
            // silhueta esconde quem e: nada de nome, expressao ou cor do ator no palco
            const hidden = c.effects.some(fx => fx.kind === 'silhouette');
            return (
              <div
                key={`${c.characterId}:${exit ? 'exit' : animation ? entries.get(c.characterId) : 0}`}
                onAnimationEnd={exit ? e => {
                  if (e.target === e.currentTarget) setExits(old => old.filter(item => item !== exit));
                } : undefined}
                className={`char ${editable ? 'char-editable' : ''} ${!still && sameRef(props.highlight, c.source) ? 'char-hl' : ''}`}
                style={{ ...(animation && sideVars(transition!, c)), left: `${x}%`, top: `${y}%`, animation, pointerEvents: exit ? 'none' : undefined }}
                onPointerDown={still ? undefined : (e) => onCharDown(e, c)}
                onPointerMove={still ? undefined : onCharMove}
                onPointerUp={still ? undefined : () => onCharUp(c)}
                onClick={editable ? e => e.stopPropagation() : undefined}
                title={editable ? 'Arraste para mover; clique para abrir o node' : undefined}
              >
                <div
                  className="char-body"
                  style={{
                    transform: `scale(${c.scale}) scaleX(${c.flip ? -1 : 1})`, transformOrigin: '50% 100%',
                    filter: !exit && dimmed(c.characterId) ? dimFilter : undefined,
                  }}
                >
                  <div
                    className="char-act"
                    ref={exit ? undefined : el => { if (el) actors.current.set(c.characterId, el); else actors.current.delete(c.characterId); }}
                  >
                  <EffectStack effects={c.effects} still={calm}>
                    {url ? (
                      <div className="char-img" style={{ '--mask': `url("${url}")` } as React.CSSProperties}>
                        <img src={url} alt={hidden ? 'Silhueta' : ch?.name ?? ''} draggable={false} decoding="sync" style={hidden ? { filter: 'brightness(0)' } : undefined} />
                        {tintLayers(c.effects)}
                      </div>
                    ) : (
                      <div className="char-silhouette" style={{ background: hidden ? '#000' : ch?.color ?? '#888' }}>
                        {tintLayers(c.effects)}
                        {!hidden && <span>{ch?.name ?? '?'}</span>}
                        {!hidden && <small>{expr?.name ?? ''}</small>}
                      </div>
                    )}
                  </EffectStack>
                  </div>
                </div>
              </div>
            );
          })}
          </div>
          {lookUsed.current && <div className="look-world"><LookLayers value={worldLook} time={lookTime('world')} /></div>}
          </div>

          {(still ? frame.texts ?? [] : [...(frame.texts ?? []), ...textExits]).map((item) => {
            const exit = 'key' in item ? item : null;
            const text = exit ? exit.text : item as StageText;
            const entry = calm || exit ? undefined : textEntries.get(text.name);
            return (
              <StageTextBox
                key={`${text.name}:${exit ? `exit${exit.key}` : entry ?? 0}`}
                text={text}
                phase={exit ? 'out' : entry === undefined ? 'still' : 'in'}
                plain={!!still}
                progress={exit ? undefined : progressOf(text.name)}
                only={exit?.only}
                scale={textScale}
                highlight={!still && !exit && sameRef(props.highlight, text.source)}
                editable={editable}
                onMove={props.onTextMove}
                onPick={props.onTextClick}
                onOut={exit ? () => setTextExits(old => old.filter(e => e !== exit)) : undefined}
              />
            );
          })}

          {b?.kind === 'dialogue' && (
            <div ref={boxRef} className={place ? `dialogue-free free-${place} speaker-${hud.speakerStyle === 'hidden' ? 'hidden' : 'inside'}` : dialogBoxClass(hud)} style={place ? undefined : boxStyle}>
              {b.speakerName && (
                <div className="speaker" style={{ background: project.characters.find((c) => c.id === b.speakerId)?.color ?? '#555' }}>
                  {b.speakerName}
                </div>
              )}
              <div className="dialogue-text" style={dialogTextStyle(hud)}>
                {still ? <span style={{ whiteSpace: 'pre-wrap' }}>{stripMarkup(b.text)}</span> : <TypingText
                  key={`${props.animKey}:${skipKey}`}
                  text={b.text}
                  cps={props.cps}
                  nodeSpeed={b.speed}
                  style={b.style}
                  playKey={props.animKey}
                  complete={typingDone}
                  reveal={b.reveal ?? hud.textReveal}
                  onDone={() => {
                    setCompletedKey(props.animKey);
                    props.onTypingDone?.();
                  }}
                />}
                {!still && typingDone && <span className="next-arrow">▼</span>}
              </div>
              {hudButtons && hudInBox && (
                <div className="dialogue-hud" inert={covering} style={hudButtonVars(hud)} onClick={still ? undefined : e => e.stopPropagation()}>
                  {hudButtons}
                </div>
              )}
            </div>
          )}

          {b?.kind === 'choice' && (
            <div className="choices" inert={covering} onClick={still ? undefined : e => e.stopPropagation()}>
              {b.options.map((o) => (
                <button key={o.id} className="choice-btn" onClick={still ? undefined : () => props.onChoose?.(o.id)}>
                  {o.text}
                </button>
              ))}
            </div>
          )}

          {card && (
            <CardLayer
              key={`card${props.animKey}`}
              card={card}
              url={assetUrl(card.assetId)}
              phase={fresh && motion?.card?.enter && cardCut.current !== motion ? 'in' : 'still'}
              same={motion?.card?.same}
              seconds={b?.kind === 'wait' ? b.seconds : 0}
              clock={props.cardClock ?? 'hold'}
              calm={calm}
              scale={textScale}
              arrow={!still && b?.kind === 'wait' && (card.manual || (props.cardClock ?? 'hold') === 'hold')}
            />
          )}
          {leaving && !calm && (
            <CardLayer key={`leaving${leaving.key}`} card={leaving.card} url={assetUrl(leaving.card.assetId)} phase="out" same={leaving.same}
              clock="hold" calm={false} scale={textScale} onOut={() => setLeaving(old => (old === leaving ? null : old))} />
          )}

          {b?.kind === 'wait' && !card && editable && <div className="wait-indicator">⏳ {b.seconds}s</div>}

          {b?.kind === 'error' && (
            <div className="error-card" onClick={still ? undefined : e => e.stopPropagation()}>
              ⚠ {b.message}
            </div>
          )}

          {b?.kind === 'screen' &&
            (!still && props.renderScreen ? (
              <div className="screen-layer" onClick={still ? undefined : e => e.stopPropagation()}>
                {props.renderScreen(b)}
              </div>
            ) : (
              <div className="screen-layer screen-default" onClick={still ? undefined : e => e.stopPropagation()}>
                <h2>{b.screen === 'mainMenu' ? String(b.data.title ?? 'Menu') : `Tela: ${b.screen}`}</h2>
                {b.screen !== 'mainMenu' && <p className="muted">Esta tela funciona de verdade no modo Jogar.</p>}
                {b.results.map((r) => (
                  <button key={r.id} className="menu-btn" onClick={still ? undefined : () => props.onScreen?.(r.id)}>
                    {r.label}
                  </button>
                ))}
              </div>
            ))}
        </div>
        {hudButtons && (!hudInBox || b?.kind !== 'dialogue') && (
          <div className={`hud hud-${hud.hudPosition === 'box' ? 'bottom-right' : hud.hudPosition} ${card?.layout === 'full' ? 'hud-quiet' : ''} ${place && hud.hudPosition === 'box' ? 'hud-dark' : ''}`} style={hudBarStyle(hud.hudPosition === 'box' ? { ...hud, hudPosition: 'bottom-right' } : hud)} inert={covering} onClick={still ? undefined : e => e.stopPropagation()}>
            {hudButtons}
          </div>
        )}
        {!still && props.overlay && (
          <div className="stage-overlay" onClick={still ? undefined : e => e.stopPropagation()}>
            {props.overlay}
          </div>
        )}
      </div>
    </div>
  );
}
