// Renderizador do jogo (D9). Usado pelo preview do editor e pelo modo jogador.
// Resolucao virtual 1280x720 escalada para o container.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Blocker, CardValue, EffectValue, Frame, GraphRef, LookTarget, LookValue, Project, ScreenEffect, StageCamera, StageCharacter, StageLight, StageMask, StageParticles, StageText, Transition } from '../core/types';
import type { StageMotion } from '../core/interpreter';
import { configOf } from '../core/graph';
import { actKeyframes, type StageAct } from '../core/fx/acts';
import { CAMERA_LIMITS, clampCamera } from '../core/fx/camera';
import { FULL_COMFORT, fxDef, type Comfort } from '../core/fx/registry';
import { DEFAULT_HUD_CONFIG } from '../core/systems/api';
import { altOf } from '../core/a11y';
import { uiText } from '../core/i18n/ui';
import { choiceStyle, dialogBoxClass, dialogBoxStyle, dialogTextStyle, hudBarStyle, hudButtonVars, HudMock, uiVars } from './dialogBox';
import { stripMarkup } from '../core/text/markup';
import { CardLayer, cardCovers, cardMoves, cardOfBlocker, type CardClock } from './CardLayer';
import { MaskLayer } from './MaskLayer';
import { RuleLayer, rulePlan } from './RuleLayer';
import { StageTextBox, useReadingFit } from './TextLayer';
import { backgroundStyle, bodyTransform, cameraTransform, useTracks } from './tracks';
import { TypingText } from './TypingText';
import { firstTurn, LightLayer, nextTurn, ParticleLayer, particlesKey, PointHandle, type LayerPhase, type Turn } from './WeatherLayer';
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
  skip?: boolean;
  /** conforto do jogador (etapa 6): movimento reduzido e sem flashes. Ausente = completo. */
  comfort?: Comfort;
  /** tamanho de leitura do jogador (etapa 11). Ausente = 1, o tamanho do autor */
  textScale?: number;
  /** caixa solida e fonte simples: so o nome do ajuste, para medir de novo quando ele troca */
  reading?: string;
  /** relogio do cartao em cena; parado (padrao) espera o clique */
  cardClock?: CardClock;
  /** id do node selecionado no editor (destaca o personagem de origem) */
  highlight?: GraphRef | null;
  /** arraste do ator (x, y em % do mundo) ou da alca de tamanho (scale) */
  onCharacterMove?: (source: GraphRef, pose: { x: number; y: number } | { scale: number }) => void;
  /** editor: arrastar o palco e a roda mudam o enquadramento, no lugar dos atores */
  onCamera?: (camera: StageCamera) => void;
  /** editor: linhas de composicao; o arraste gruda nelas (Alt solta) */
  guides?: boolean;
  onCharacterClick?: (source: GraphRef) => void;
  onTextMove?: (source: GraphRef, x: number, y: number) => void;
  /** ponto da luz, em % do mundo */
  onLightMove?: (source: GraphRef, x: number, y: number) => void;
  /** centro da mascara da cena, em % da tela */
  onMaskMove?: (source: GraphRef, x: number, y: number) => void;
  /** amostra parada da transicao por desenho: ponto do caminho (0 a 1) */
  ruleAt?: number;
  onTextClick?: (source: GraphRef) => void;
  /** clique para avancar (fala/fim/espera) */
  onAdvance?: () => void;
  /** saída da tela de erro; sem isto só restava fechar o jogo */
  onMenu?: () => void;
  onChoose?: (optionId: string) => void;
  onScreen?: (result: string) => void;
  onCensor?: (len: number) => void;
  onTypingDone?: () => void;
  /** desenho customizado de telas de sistema (modo jogador) */
  renderScreen?: (b: Extract<Blocker, { kind: 'screen' }>) => ReactNode;
  overlay?: ReactNode;
  /** ha uma tela por cima: o que esta embaixo sai do teclado e da leitura */
  modal?: boolean;
  /** o host ja entrega a fala inteira ao leitor de tela; a versao letra por letra fica fora da leitura */
  spokenAside?: boolean;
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

const REACH: Partial<Record<EffectValue['kind'], number>> = { shake: 10, float: 30, blur: 42, glow: 80, outline: 12 };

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
/** o que de fato toca: sem o desenho pronto, ou cor com os claroes desligados, vira fade com a mesma duracao */
export const playedTransition = (t: Transition, ruled: boolean, noFlash: boolean): Transition =>
  (noFlash && t.kind === 'color') || (t.kind === 'rule' && !ruled) ? { kind: 'fade', duration: t.duration } : t;

export function backdropAnimation(t: Transition) {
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
    next: t.kind === 'rule' ? undefined : legacy ? `stage-${t.kind} ${time}` : `bg-${t.kind} ${time}`,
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
  /** onde o ponteiro desceu, em px da tela: ate sair dali e clique, por mais devagar que o arraste va */
  from: { x: number; y: number };
  moved: boolean;
  /** alca de tamanho: escala no comeco e altura do ponto agarrado acima do pe do ator */
  scale?: { from: number; grab: number; now: number };
  /** solto: segura a posicao ate o quadro novo chegar, para o ator nao piscar de volta */
  held?: boolean;
  /** linhas em que o ator grudou, em % da tela */
  snap: { x?: number; y?: number };
}

const CENTER: StageCamera = { x: 50, y: 50, zoom: 1 };
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Edicao na previa: o quadro que vem ja esta como o autor deixou, entao nao repete entrada nem movimento. */
export function settle(frame: StageProps['frame']) {
  if (frame.motion) seen.add(frame.motion);
}

// Fala maior que a tela: a caixa para de crescer e o texto rola. Só nesse caso, porque rolar corta letras que tremem ou ondulam.
// O limite é o espaço livre até a borda do palco no lado para onde a caixa cresce (HUD no alto, no meio ou em Y livre).
function fitText(el: HTMLElement | null) {
  if (!el) return;
  const fit = () => {
    el.classList.remove('long');
    el.style.removeProperty('--fit');
    const box = el.parentElement;
    const view = el.closest('.stage')?.getBoundingClientRect();
    let limit = 540;
    if (box && view?.height) {
      const unit = 720 / view.height;
      const b = box.getBoundingClientRect();
      const chrome = (b.height - el.getBoundingClientRect().height) * unit;
      const css = getComputedStyle(box);
      const room = css.transform !== 'none' ? 720
        : css.top === 'auto' ? (Math.min(b.bottom, view.bottom) - view.top) * unit
        : (view.bottom - Math.max(b.top, view.top)) * unit;
      limit = Math.max(60, Math.min(540, room - 16 - chrome));
    }
    if (el.scrollHeight <= limit) return;
    el.style.setProperty('--fit', `${Math.floor(limit)}px`);
    el.classList.add('long');
  };
  fit();
  const watch = new ResizeObserver(() => { if (!el.classList.contains('long')) fit(); });
  watch.observe(el);
  return () => watch.disconnect();
}

export function Stage(props: StageProps) {
  const { frame, project, assetUrl, still } = props;
  const comfort = props.comfort ?? FULL_COMFORT;
  /** sem animacao decorativa: storyboard ou movimento reduzido (mesmo estado estatico) */
  const calm = !!still || comfort.reduceMotion;
  const noFlash = calm || comfort.noFlashes;
  /** com o enquadramento em edicao, o arraste e da camera: atores e textos ficam atras dele */
  const editable = !still && props.editable && !props.onCamera;
  const hud = configOf(project, 'hudConfig', DEFAULT_HUD_CONFIG);
  const t = useMemo(() => uiText(project), [project]);
  const boxStyle = dialogBoxStyle(hud);
  const hudButtons = still ? null : props.hud ?? (props.hudMock ? <HudMock hud={hud} t={t} /> : null);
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
  const [exits, setExits] = useState<(StageMotion['exiting'][number] & { side?: number })[]>([]);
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
  const [fall, setFall] = useState(firstTurn<StageParticles>);
  const [glow, setGlow] = useState(firstTurn<StageLight>);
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
    // nova partida: nada do que ainda saia da anterior continua em cena
    const reset = !!motion?.reset;
    // Uma fala curta nao interrompe a saida. Reaparecer ou restaurar cancela a copia.
    if (drop || reset || motion.background !== undefined || motion.tracks?.background) {
      setBackdrop(!drop && !covered && !motion.tracks?.background && motion.background !== undefined ? { key: props.animKey, under: motion.background } : null);
    }
    if (drop) {
      cardCut.current = motion;
      setLeaving(null);
    }
    else if (out) setLeaving(cardMoves(out) ? { key: props.animKey, card: out, same: !!motion.card?.same } : null);
    else if (reset) setLeaving(null);
    setEntries(old => {
      if (drop) return new Map();
      const next = new Map(reset ? [] : old);
      // a chave so muda numa entrada animada: trocar a expressao no meio de um movimento nao pode recriar o ator
      for (const id of motion?.entering ?? []) if (animated(frame.characters.find(c => c.characterId === id)?.enter)) next.set(id, props.animKey);
      for (const e of motion?.exiting ?? []) next.delete(e.character.characterId);
      return next;
    });
    // quem sai no meio de um movimento sai de onde estava (lido antes de a trilha ser largada)
    const leavers = motion?.exiting.filter(e => animated(e.transition)).map(e => ({ ...e, ...tracks.live(e.character) })) ?? [];
    // Saida sem animacao (nenhuma transicao ou movimento reduzido) some na hora: nao ha animationend para esperar.
    setExits(old => !drop && !covered ? [
      ...(reset ? [] : old).filter(e => !motion.entering.includes(e.character.characterId)
        && !motion.exiting.some(n => n.character.characterId === e.character.characterId)),
      ...leavers,
    ] : []);
    const turn = <T extends { duration: number }>(old: Turn<T>, change: { entering: boolean; out?: T } | undefined, now: T | undefined) =>
      nextTurn(reset && old.from !== motion ? { ...old, entering: false, outs: [] } : old, motion, change, props.animKey, drop || covered, now?.duration);
    setFall(old => turn(old, motion?.particles, frame.particles));
    setGlow(old => turn(old, motion?.light, frame.light));
    const texts = motion?.texts;
    const shown = texts?.exiting.map(t => textProgress.current.get(t.name)?.current) ?? [];
    setTextEntries(old => {
      if (drop) return new Map();
      if (!texts) return reset ? new Map() : old;
      const next = new Map(reset ? [] : old);
      for (const t of texts.exiting) next.delete(t.name);
      for (const name of texts.entering) next.set(name, props.animKey);
      return next;
    });
    setTextExits(old => drop || covered ? [] : !texts ? (reset ? [] : old) : [
      ...(reset ? [] : old).filter(e => !e.key.startsWith(`${props.animKey}-`) && !texts.entering.includes(e.text.name)),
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
    setFall(old => nextTurn(old, old.from, undefined, 0, true));
    setGlow(old => nextTurn(old, old.from, undefined, 0, true));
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

  // ---------------- camera (etapa 12): transforma fundo e atores; o resto do palco nao se mexe
  const [pan, setPan] = useState<{ camera: StageCamera; at: { x: number; y: number } | null; moved: boolean } | null>(null);
  const camera = pan?.camera ?? frame.camera;
  const lens = camera ?? CENTER;
  const panning = !still && !!props.onCamera;
  /** luz ou mascara sendo arrastada; depois de solta, fica ate o quadro novo chegar */
  const [lamp, setLamp] = useState<{ source: GraphRef; x: number; y: number } | null>(null);
  /** clique que terminou um arraste do enquadramento nao avanca a fala */
  const panned = useRef(false);
  const toScreen = (p: { x: number; y: number }) => ({ x: 50 + (p.x - lens.x) * lens.zoom, y: 50 + (p.y - lens.y) * lens.zoom });
  const toWorld = (p: { x: number; y: number }) => ({ x: lens.x + (p.x - 50) / lens.zoom, y: lens.y + (p.y - 50) / lens.zoom });
  const toPct = (clientX: number, clientY: number) => {
    const r = inner.current!.getBoundingClientRect();
    return { x: ((clientX - r.left) / r.width) * 100, y: ((clientY - r.top) / r.height) * 100 };
  };
  const panTo = (x: number, y: number, zoom: number) => clampCamera(x, y, zoom) ?? CENTER;
  const onPanDown = (e: React.PointerEvent) => {
    if ((e.target as Element).closest('button, .choices, .hud, .dialogue-hud')) return;
    panned.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
    tracks.stopCamera();
    setPan({ camera: pan?.camera ?? lens, at: toPct(e.clientX, e.clientY), moved: false });
  };
  const onPanMove = (e: React.PointerEvent) => {
    if (!pan?.at) return;
    const p = toPct(e.clientX, e.clientY);
    if (!pan.moved && Math.abs(p.x - pan.at.x) + Math.abs(p.y - pan.at.y) < 0.6) return;
    const { x, y, zoom } = pan.camera;
    setPan({ camera: panTo(x - (p.x - pan.at.x) / zoom, y - (p.y - pan.at.y) / zoom, zoom), at: p, moved: true });
  };
  const commitPan = () => {
    if (!pan) return;
    if (pan.moved) {
      panned.current = true;
      props.onCamera?.({ x: round1(pan.camera.x), y: round1(pan.camera.y), zoom: Math.round(pan.camera.zoom * 100) / 100 });
      setPan({ ...pan, at: null, moved: false }); // segura o rascunho ate o quadro novo chegar
    } else setPan(null);
  };
  useEffect(() => {
    setPan(null);
    setDrag(null);
    setLamp(null);
  }, [frame]);
  const onWheel = useRef<(e: WheelEvent) => void>(() => {});
  const wheelTimer = useRef(0);
  const commitRef = useRef(commitPan);
  commitRef.current = commitPan;
  onWheel.current = (e) => {
    e.preventDefault();
    tracks.stopCamera();
    const now = pan?.camera ?? lens;
    const zoom = Math.min(CAMERA_LIMITS.zoom[1], Math.max(CAMERA_LIMITS.zoom[0], now.zoom * Math.exp(-e.deltaY / 800)));
    setPan({ camera: panTo(now.x, now.y, zoom), at: pan?.at ?? null, moved: true });
    const view = outer.current!.ownerDocument.defaultView!;
    view.clearTimeout(wheelTimer.current);
    wheelTimer.current = view.setTimeout(() => commitRef.current(), 350);
  };
  useEffect(() => {
    const el = outer.current;
    if (!panning || !el) return;
    const wheel = (e: WheelEvent) => onWheel.current(e);
    el.addEventListener('wheel', wheel, { passive: false }); // passivo, o painel rolaria junto
    return () => {
      el.removeEventListener('wheel', wheel);
      el.ownerDocument.defaultView?.clearTimeout(wheelTimer.current);
      setPan(null);
    };
  }, [panning]);

  // linhas de composicao da tela; o chao e a altura dos outros atores sao do mundo
  const snapped = (p: { x: number; y: number }, characterId: string) => {
    const reach = 1.2 / lens.zoom;
    const near = (v: number, list: number[]) => list.reduce<number | undefined>((best, t) =>
      Math.abs(t - v) <= reach && (best === undefined || Math.abs(t - v) < Math.abs(best - v)) ? t : best, undefined);
    const x = near(p.x, [100 / 3, 50, 200 / 3].map(sx => toWorld({ x: sx, y: 0 }).x));
    const y = near(p.y, [100, ...frame.characters.filter(c => c.characterId !== characterId).map(c => c.y)]);
    return { x: x ?? p.x, y: y ?? p.y, snap: { x: x === undefined ? undefined : toScreen({ x, y: 0 }).x, y: y === undefined ? undefined : toScreen({ x: 0, y }).y } };
  };

  const onCharDown = (e: React.PointerEvent, c: StageCharacter) => {
    e.stopPropagation();
    if (!editable) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    tracks.stopActor(c.characterId);
    const p = toWorld(toPct(e.clientX, e.clientY));
    const grab = Math.max(1, c.y - p.y);
    setDrag({ source: c.source, characterId: c.characterId, dx: c.x - p.x, dy: c.y - p.y, x: c.x, y: c.y, from: { x: e.clientX, y: e.clientY }, moved: false, snap: {},
      scale: (e.target as Element).closest('.char-handle') ? { from: c.scale, grab, now: c.scale } : undefined });
  };
  const onCharMove = (e: React.PointerEvent) => {
    if (!drag || drag.held) return;
    const p = toWorld(toPct(e.clientX, e.clientY));
    if (drag.scale) {
      const now = Math.round(Math.min(4, Math.max(0.1, (drag.scale.from * Math.max(1, drag.y - p.y)) / drag.scale.grab)) * 100) / 100;
      setDrag({ ...drag, scale: { ...drag.scale, now }, moved: now !== drag.scale.from });
      return;
    }
    if (!drag.moved && Math.hypot(e.clientX - drag.from.x, e.clientY - drag.from.y) < 4) return;
    const free = { x: p.x + drag.dx, y: p.y + drag.dy };
    const to = props.guides && !e.altKey ? snapped(free, drag.characterId) : { ...free, snap: {} };
    const [x, y] = [round1(to.x), round1(to.y)];
    setDrag({ ...drag, x, y, snap: to.snap, moved: true });
  };
  const onCharUp = (c: StageCharacter) => {
    if (drag?.held) return;
    if (drag?.moved) props.onCharacterMove?.(drag.source, drag.scale ? { scale: drag.scale.now } : { x: drag.x, y: drag.y });
    else props.onCharacterClick?.(c.source);
    setDrag(drag?.moved ? { ...drag, held: true, snap: {} } : null);
  };

  const b = frame.blocker;
  // cartao cheio ainda saindo: o primeiro clique termina a saida, como termina a digitacao de uma fala
  const covering = !!leaving && !calm && leaving.card.layout === 'full' && !leaving.same;
  const clickAdvance = () => {
    if (panned.current) {
      panned.current = false;
      return;
    }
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
  const boxRef = useReadingFit(textScale, place ? place === 'center' : hud.dialogPosition === 'middle', [b, hud, place, hudButtons !== null, props.reading]);
  const hudInBox = hud.hudPosition === 'box' && !place;
  const background = frame.background;
  // sem clarões, passar por uma cor vira uma fusão simples
  const asked = background?.transition;
  // Por desenho: decidido uma vez por troca. Sem o desenho ou o fundo prontos, fade.
  const rule = useMemo(() => (backdrop && !calm && asked?.kind === 'rule' && asked.duration > 0
    ? rulePlan(asked, assetUrl(asked.ruleAssetId), assetUrl(background?.assetId)) : null),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [backdrop?.key, calm, asked?.kind === 'rule']);
  const bgTransition = asked && playedTransition(asked, !!rule, noFlash);
  const ruling = !!rule && !!backdrop && !backdrop.done;
  const change = !calm && backdrop && bgTransition && animated(bgTransition) ? backdropAnimation(bgTransition) : null;

  // Clima de cor: a troca so e gradual no trecho que a fez. Voltar, carregar ou remontar cai direto no destino.
  const lookUsed = useRef(false);
  if (frame.look) lookUsed.current = true;
  const fresh = !!motion && (current.current === motion || !seen.has(motion));
  const lookTime = (target: LookTarget) => calm || !fresh || cardCovers(motion?.card?.out) ? 0 : motion?.look?.[target] ?? 0;
  const { world: worldLook, background: backLook } = frame.look ?? {};
  // Movimento de camera e de ator: so no trecho que o pediu. Um que ja corre atravessa os trechos seguintes;
  // voltar, carregar e reduzir movimento cortam.
  const cut = !!props.skip || calm || !fresh || cardCovers(motion?.card?.out);
  const tracks = useTracks({ frame, motion, host: world, actors, cut });
  const bgPose = useRef<HTMLDivElement>(null);
  tracks.drivers.background.take = () => {
    const outer = bgPose.current?.parentElement;
    if (!outer || !outer.getAnimations().some(a => a.playState === 'running')) return;
    const style = getComputedStyle(outer);
    const matrix = new DOMMatrix(style.transform === 'none' ? undefined : style.transform);
    const opacity = Number(style.opacity);
    outer.getAnimations().forEach(a => a.cancel());
    return { x: matrix.e / VW * 100, y: matrix.f / VH * 100, zoom: matrix.a, opacity };
  };
  tracks.drivers.background.paint = pose => {
    if (bgPose.current && background) Object.assign(bgPose.current.style, backgroundStyle(pose ?? background));
  };
  // Fundo e atores levam a mesma transformacao em camadas separadas: a vinheta do fundo fica entre eles, presa a tela.
  const cameraStyle: React.CSSProperties = { transform: cameraTransform(camera) };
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
  // A chuva e a luz que saem vem antes: a nova aparece por cima. A copia que sai tem chave propria, porque
  // inverter a animacao de entrada no mesmo elemento nao a toca de novo.
  const turns = <T,>(turn: Turn<T>, now: T | undefined) => [
    ...(calm ? [] : turn.outs.map(o => ({ ...o, held: o.held, phase: 'out' as LayerPhase }))),
    ...(now ? [{ key: turn.key, since: turn.since, clock: turn.clock, value: now, held: undefined, phase: (turn.entering && !calm ? 'in' : 'still') as LayerPhase }] : []),
  ];
  const particles = turns(fall, frame.particles);
  const particleLayers = (behind: boolean) => particles.filter(p => p.value.behind === behind).map(p => (
    <ParticleLayer clock={p.clock} driver={p.phase === 'out' ? undefined : tracks.drivers.particles} url={assetUrl(p.value.assetId)} key={`${p.key}:${p.phase === 'out'}:${particlesKey(p.value)}`} value={p.value} phase={p.phase} held={p.held} since={p.since} scale={scale} fixed={calm}
      onOut={p.phase === 'out' ? () => setFall(old => ({ ...old, outs: old.outs.filter(o => o.key !== p.key) })) : undefined} />
  ));
  const behind = particleLayers(true);
  const dragged = <T extends StageLight | StageMask>(v: T | undefined): T | undefined => (v && lamp && sameRef(lamp.source, v.source) ? { ...v, x: lamp.x, y: lamp.y } : v);
  const light = dragged(frame.light);
  const lights = turns(glow, light);
  const mask = dragged(frame.mask);
  const picked = !editable ? null : light && sameRef(props.highlight, light.source) ? { at: toScreen(light), source: light.source, world: true }
    : mask && mask.shape !== 'bars' && sameRef(props.highlight, mask.source) ? { at: mask, source: mask.source, world: false } : null;
  const bgLayer = (bg: NonNullable<Frame['background']>, under: boolean) => {
    const url = assetUrl(bg.assetId);
    const animation = under ? change?.under : change?.next;
    return (
      <div
        className={`bg ${under ? 'bg-under' : ''}`}
        style={animation ? { ...change!.vars, animation } : ruling && !under ? { visibility: 'hidden' } : undefined}
        onAnimationEnd={under || !change ? undefined : e => {
          // terminou: o fundo antigo sai da arvore (nao aparece por tras de imagem com transparencia)
          if (e.target === e.currentTarget) setBackdrop(old => old && { ...old, under: null, done: true });
        }}
      >
        <div ref={under ? undefined : bgPose} style={{ position: 'absolute', inset: 0, ...backgroundStyle(bg) }}>
          {url ? <img src={url} alt={under ? '' : project.assets.find(a => a.id === bg.assetId)?.alt ?? ''} draggable={false} decoding="sync" /> : <div className="bg-placeholder">{under ? '' : bg.name || 'Fundo'}</div>}
        </div>
      </div>
    );
  };

  return (
    <div className={`stage-outer ${calm ? 'stage-calm' : ''}`} ref={outer} inert={still}>
      <div
        className="stage"
        ref={inner}
        style={{ width: VW, height: VH, transform: `scale(${scale})`, ...(textScale !== 1 && { '--ts': textScale }), ...uiVars(hud) } as React.CSSProperties}
        onClick={still ? undefined : clickAdvance}
        {...(panning && { onPointerDown: onPanDown, onPointerMove: onPanMove, onPointerUp: commitPan, onPointerCancel: () => setPan(null) })}
      >
        <div ref={content} className="stage-content" inert={props.modal}>
          {screenLayers(undefined)}
          <div ref={world} className="stage-world">
          {screenLayers('world')}
          <div className="stage-look" style={{
            filter: lookFilter(worldLook),
            transition: `filter ${lookTime('world')}s ease`,
          }}>
          <div className="stage-camera" style={cameraStyle}>
          <div className="stage-back" style={backStyle('background', lookFilter(backLook), backLook?.blur)}>
          <div className="stage-back-blur" style={backStyle('world', undefined, worldLook?.blur)}>
            {/* chave por troca: reaproveitar o elemento manteria a saida anterior pela metade */}
            {change && backdrop?.under && <div key={`under${backdrop.key}`}>{bgLayer(backdrop.under, true)}</div>}
            {background && <div key={`bg${backdrop?.key}`}>{bgLayer(background, false)}</div>}
            {ruling && <RuleLayer key={`rule${backdrop.key}`} plan={rule} scale={scale} at={props.ruleAt} onDone={() => setBackdrop(old => old && { ...old, under: null, done: true })} />}
            {change?.color && !backdrop?.done && (
              <div key={`mid${backdrop?.key}`} className="bg" style={{ background: bgTransition!.color ?? '#000000', animation: change.color }} />
            )}
          </div>
          </div>
          </div>
          {lookUsed.current && <div className="look-back"><LookLayers value={backLook} time={lookTime('background')} /></div>}

          {behind.length > 0 && <div className="stage-camera" style={cameraStyle}>{behind}</div>}
          <div className="stage-camera" style={cameraStyle}>
          {(still ? frame.characters : [...frame.characters, ...exits.map(e => e.character)]).map((c) => {
            const ch = project.characters.find((x) => x.id === c.characterId);
            const expr = ch?.expressions.find((e) => e.id === c.expressionId);
            const url = assetUrl(expr?.assetId);
            const isDrag = !still && drag?.characterId === c.characterId;
            const x = isDrag ? drag!.x : c.x;
            const y = isDrag ? drag!.y : c.y;
            const size = isDrag && drag!.scale ? drag!.scale.now : c.scale;
            const exit = still ? undefined : exits.find(e => e.character === c);
            const transition = calm ? null : exit?.transition ?? (entries.has(c.characterId) ? c.enter : null);
            const animation = transition && animated(transition)
              ? `stage-${transition.kind} ${transition.duration}s ease ${exit ? 'reverse' : 'normal'} both` : undefined;
            if (exit && !animation) return null;
            const speaking = !exit && hud.speakerGrow > 0 && speakerId === c.characterId;
            // silhueta esconde quem e: nada de nome, expressao ou cor do ator no palco
            const hidden = c.effects.some(fx => fx.kind === 'silhouette');
            return (
              <div
                key={`${c.characterId}:${exit ? 'exit' : entries.get(c.characterId) ?? 0}`}
                onAnimationEnd={exit ? e => {
                  if (e.target === e.currentTarget) setExits(old => old.filter(item => item !== exit));
                } : undefined}
                aria-hidden={!!exit || c.opacity === 0 || undefined}
                className={`char ${editable ? 'char-editable' : ''} ${!still && sameRef(props.highlight, c.source) ? 'char-hl' : ''}`}
                style={{ ...(animation && sideVars(transition!, c)), left: `${x}%`, top: `${y}%`, animation, pointerEvents: exit || panning ? 'none' : undefined }}
                onPointerDown={still ? undefined : (e) => onCharDown(e, c)}
                onPointerMove={still ? undefined : onCharMove}
                onPointerUp={still ? undefined : () => onCharUp(c)}
                onPointerCancel={still ? undefined : () => setDrag(null)}
                onClick={editable ? e => e.stopPropagation() : undefined}
                title={editable ? 'Arraste para mover; clique para abrir o node' : undefined}
              >
                <div
                  className="char-body"
                  style={{
                    transform: bodyTransform(size, c.angle ?? 0, exit?.side ?? (c.flip ? -1 : 1)), transformOrigin: '50% 100%', opacity: c.opacity,
                    scale: speaking ? String(1 + Math.min(0.3, hud.speakerGrow)) : undefined,
                    transition: calm ? undefined : 'filter .25s ease, scale .35s ease',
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
                        <img src={url} alt={exit ? '' : hidden ? t('silhouette') : altOf(project, c.characterId, c.expressionId)} draggable={false} decoding="sync" style={hidden ? { filter: 'brightness(0)' } : undefined} />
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
                {editable && !exit && sameRef(props.highlight, c.source) && (
                  <div className="char-handle" style={{
                    // mesmo tamanho na tela com qualquer zoom, e inteira dentro do quadro (30 = a alca com folga)
                    transform: `scale(${1 / lens.zoom})`, bottom: `min(${100 * size}%, ${((y - toWorld({ x: 0, y: 0 }).y) / 100) * VH - 30 / lens.zoom}px)`,
                  }} title="Arraste para mudar o tamanho" />
                )}
                {isDrag && drag!.moved && !drag!.held && (
                  <div className="char-pose">{drag!.scale ? `tamanho ${size}` : `X ${x} · Y ${y}`}</div>
                )}
              </div>
            );
          })}
          </div>
          {lights.length > 0 && (
            <div className="stage-camera stage-lights" style={cameraStyle}>
              {lights.map(l => (
                <LightLayer driver={l.phase === 'out' ? undefined : tracks.drivers.light} key={`${l.key}:${l.phase === 'out'}`} value={l.value} phase={l.phase} held={l.held}
                  onOut={l.phase === 'out' ? () => setGlow(old => ({ ...old, outs: old.outs.filter(o => o.key !== l.key) })) : undefined} />
              ))}
            </div>
          )}
          {particleLayers(false)}
          </div>
          {lookUsed.current && <div className="look-world"><LookLayers value={worldLook} time={lookTime('world')} /></div>}
          </div>

          <MaskLayer driver={tracks.drivers.mask} mask={mask} motion={motion} cut={cut} assetUrl={assetUrl} />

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
                reduceMotion={calm}
                progress={exit ? undefined : progressOf(text.name)}
                only={exit?.only}
                onCensor={entry === undefined ? undefined : props.onCensor}
                scale={textScale}
                reading={props.reading}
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
                <div className="speaker" aria-hidden={props.spokenAside} style={{ background: project.characters.find((c) => c.id === b.speakerId)?.color ?? '#555' }}>
                  {b.speakerName}
                </div>
              )}
              <div key={props.animKey} ref={fitText} className="dialogue-text" aria-hidden={props.spokenAside} style={dialogTextStyle(hud)}>
                {still ? <span style={{ whiteSpace: 'pre-wrap' }}>{stripMarkup(b.text)}</span> : <TypingText
                  key={`${props.animKey}:${skipKey}`}
                  text={b.text}
                  cps={props.cps}
                  nodeSpeed={b.speed}
                  style={b.style}
                  playKey={props.animKey}
                  complete={typingDone}
                  reduceMotion={calm}
                  onCensor={typingDone ? undefined : props.onCensor}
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
            <div className={`choices choices-${hud.choiceLayout}`} role="group" aria-label={t('choice')} style={choiceStyle(hud)} inert={covering} onClick={still ? undefined : e => e.stopPropagation()}>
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
              {props.onMenu && <button className="menu-btn" onClick={props.onMenu}>{t('mainMenu')}</button>}
            </div>
          )}

          {b?.kind === 'screen' &&
            (!still && props.renderScreen ? (
              <div className="screen-layer" onClick={still ? undefined : e => e.stopPropagation()}>
                {props.renderScreen(b)}
              </div>
            ) : (
              <div className="screen-layer screen-default" onClick={still ? undefined : e => e.stopPropagation()}>
                <h2>{b.screen === 'mainMenu' ? String(b.data.title ?? 'Menu') : ({ load: 'Carregar', save: 'Salvar', settings: 'Configurações', continue: 'Continuar', quit: 'Sair' } as Record<string, string>)[b.screen] ?? b.screen}</h2>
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
          <div className={`hud hud-${hud.hudPosition === 'box' ? 'bottom-right' : hud.hudPosition} ${card?.layout === 'full' ? 'hud-quiet' : ''} ${place && hud.hudPosition === 'box' ? 'hud-dark' : ''}`} style={hudBarStyle(hud.hudPosition === 'box' ? { ...hud, hudPosition: 'bottom-right' } : hud)} inert={covering || props.modal} onClick={still ? undefined : e => e.stopPropagation()}>
            {hudButtons}
          </div>
        )}
        {props.guides && !still && (
          <div className="stage-guides">
            {[100 / 3, 200 / 3].map(n => <i key={n} style={{ left: `${n}%` }} />)}
            {[100 / 3, 200 / 3].map(n => <b key={n} style={{ top: `${n}%` }} />)}
            <i className="mid" style={{ left: '50%' }} />
            {(b?.kind !== 'dialogue' || place) && <div className="dialogue-box" style={boxStyle} />}
            {drag?.snap.x !== undefined && <i className="on" style={{ left: `${drag.snap.x}%` }} />}
            {drag?.snap.y !== undefined && <b className="on" style={{ top: `min(${drag.snap.y}%, 100% - 2px)` }} />}
          </div>
        )}
        {picked && (
          <PointHandle
            at={picked.at} title={picked.world ? 'Arraste para mover a luz' : 'Arraste para mover a máscara'}
            onDrag={(clientX, clientY) => {
              const at = toPct(clientX, clientY);
              const p = picked.world ? toWorld(at) : at;
              const onStage = (v: number) => round1(Math.min(100, Math.max(0, v)));
              setLamp({ source: picked.source, x: onStage(p.x), y: onStage(p.y) });
            }}
            onDrop={(moved) => {
              if (moved && lamp) (picked.world ? props.onLightMove : props.onMaskMove)?.(picked.source, lamp.x, lamp.y);
              else setLamp(null);
            }}
          />
        )}
        {panning && pan && <div className="stage-lens">zoom {lens.zoom.toFixed(2)}× · centro {Math.round(lens.x)}, {Math.round(lens.y)}</div>}
        {!still && props.overlay && (
          <div className="stage-overlay" onClick={still ? undefined : e => e.stopPropagation()}>
            {props.overlay}
          </div>
        )}
      </div>
    </div>
  );
}
