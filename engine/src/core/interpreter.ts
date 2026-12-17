// Interpretador puro (D7 + R1.4/R1.6/R1.9). Nao toca armazenamento nem DOM.
// advance() resolve o bloqueante atual com a entrada do host e executa ate o proximo bloqueante.

import { getDef } from './catalog';
import { flowOrder, replaceFront } from './flow';
import { menuReturn, resolveMenuAction } from './menu';
import { uiText } from './i18n/ui';
import { optionExit, type TrailStep } from './trail';
export { optionExit } from './trail';
import { cardOf, cardSeconds } from './cards';
import { isPlace, isReveal, MAX_TEXTS, textDuration, textName, textOptions } from './text/stageText';
import { pullInputs } from './data';
import { normalizeAct, type StageAct } from './fx/acts';
import { maskDuration, RULE_PATTERNS, stageMask } from './fx/rules';
import { fadeDuration, stageLight, stageParticles } from './fx/particles';
import { readPose, TARGETS, targetOf } from './fx/targets';
import type { KeyTarget } from './types';
import { cameraOf, endOfTrack, normalizeKeys } from './fx/keys';
import { CAMERA_LIMITS, clampCamera, frameCharacter } from './fx/camera';
import { LOOK_PRESETS, normalizeLook } from './fx/look';
import { isHexColor, transitionDef } from './fx/transitions';
import { normalizeQuickEffect } from './fx/registry';
import { bootRef, condOf, findNode, graphById, targetsOf, variableById } from './graph';
import type {
  AdvanceInput,
  AdvanceResult,
  AudioChannel,
  Blocker,
  CardValue,
  Clause,
  Cond,
  EffectValue,
  Frame,
  GameEvent,
  GNode,
  Graph,
  GraphRef,
  LookTarget,
  MoveEase,
  MotionTrack,
  MotionKey,
  PoseValues,
  ID,
  Project,
  RunState,
  ScreenEffect,
  StageParticles,
  StageLight,
  StageMask,
  StageCharacter,
  StageText,
  TextStyleValue,
  Transition,
  VarValue,
} from './types';
import { refKey } from './types';

const SCREEN_FX: ScreenEffect['kind'][] = ['shake', 'flash', 'fade', 'blur', 'fadeIn', 'wipe'];

export const DEFAULT_MAX_STEPS = 5000;

export interface AdvanceOptions {
  trace?: boolean;
  /** Busca do editor. Retornar false encerra este ramo antes de executar o node. */
  visitNode?: (ref: GraphRef, vars: RunState['vars'], resumed: boolean, state: RunState) => boolean;
  /** Pesquisa passo a passo, sem percorrer páginas que não mudam o fluxo. */
  singleStep?: boolean;
  skipPages?: boolean;
  /** limite de nodes executados neste advance (protecao contra loop sem bloqueante) */
  maxSteps?: number;
  /** para quando ESTE node for executado (usado pelo replay do preview) */
  stopAt?: GraphRef;
  /** Interrompe antes de executar o primeiro node fora deste grafo. */
  stopBeforeLeavingGraph?: string;
  /** Para tambem em erros recuperaveis, para inspecao do caminho. */
  stopOnError?: boolean;
}

export interface AdvanceOutcome extends AdvanceResult {
  /** Nodes executados nesta chamada, inclusive o bloqueante final. */
  path: GraphRef[];
  /** true se parou por stopAt */
  stopped: boolean;
  /** estado imediatamente antes de executar stopAt (para animar so o alvo) */
  beforeTarget: RunState | null;
  /** quantos nodes foram executados */
  steps: number;
  leftTo?: GraphRef;
  stepLimitReached?: boolean;
}

// ---------------------------------------------------------------- estado

export function defaultVars(project: Project): Record<string, VarValue> {
  const vars: Record<string, VarValue> = {};
  for (const v of project.variables) vars[v.id] = v.default;
  return vars;
}

export function newRunState(project: Project, cursor: GraphRef | null = bootRef(project)): RunState {
  return {
    v: 1,
    ...(project.languages?.current && { lang: project.languages.current }),
    cursor,
    blocker: null,
    vars: defaultVars(project),
    background: null,
    characters: [],
    music: null,
    log: [],
    memories: [],
    seenInRun: [],
    sceneName: null,
    dialogueCount: 0,
  };
}

// Eventos visuais de um unico advance. A associacao nao passa para clones nem saves.
export interface StageMotion {
  /** nova partida: o que ainda saia da partida anterior some na hora */
  reset?: true;
  particles?: { entering: boolean; out?: StageParticles };
  light?: { entering: boolean; out?: StageLight };
  mask?: { entering: boolean; out?: StageMask };
  tracks?: { actors?: Record<ID, MotionTrack> } & Partial<Record<Exclude<KeyTarget, 'character'>, MotionTrack>>;
  card?: { enter: boolean; out?: CardValue; same: boolean };
  background?: Frame['background'];
  texts?: { entering: string[]; exiting: StageText[] };
  look?: Partial<Record<LookTarget, number>>;
  entering: string[];
  acting?: StageAct[];
  exiting: { character: StageCharacter; transition: Transition }[];
}
const motions = new WeakMap<RunState, StageMotion>();

/** Frame desenhavel a partir do estado (restore nao reexecuta efeitos: R1.9). */
export function frameOf(state: RunState): Frame & { motion?: StageMotion } {
  const frame: Frame = {
    background: state.background,
    ...(state.texts && { texts: state.texts }),
    ...(state.particles && { particles: state.particles }),
    ...(state.mask && { mask: state.mask }),
    ...(state.light && { light: state.light }),
    ...(state.camera && { camera: state.camera }),
    ...(state.look && { look: state.look }),
    characters: state.characters,
    blocker: state.blocker,
    music: state.music,
  };
  // O quadro canonico continua identico apos restore (R1.9). Apenas o Stage
  // consulta a animacao associada, fora da enumeracao e da serializacao.
  return Object.defineProperty(frame, 'motion', { value: motions.get(state) });
}

const clone = <T>(v: T): T => structuredClone(v);

// ---------------------------------------------------------------- condicoes (R1.4)

function evalClause(project: Project, vars: Record<string, VarValue>, c: Clause): boolean {
  const def = variableById(project, c.varId);
  if (!def) return false;
  const cur = vars[c.varId] ?? def.default;
  switch (def.type) {
    case 'bool': {
      const want = c.value === true || c.value === 'true';
      if (c.op === 'is') return cur === want;
      if (c.op === 'isNot') return cur !== want;
      return false;
    }
    case 'number': {
      const a = Number(cur);
      const b = Number(c.value);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
      switch (c.op) {
        case '==': return a === b;
        case '!=': return a !== b;
        case '<': return a < b;
        case '<=': return a <= b;
        case '>': return a > b;
        case '>=': return a >= b;
        default: return false;
      }
    }
    case 'string': {
      const a = String(cur);
      const b = String(c.value);
      if (c.op === '==') return a === b;
      if (c.op === '!=') return a !== b;
      if (c.op === 'contains') return a.includes(b);
      return false;
    }
  }
}

export function evalCond(project: Project, vars: Record<string, VarValue>, cond: unknown): boolean {
  const { mode, clauses } = condOf(cond);
  const ok = (cl: Clause) => evalClause(project, vars, cl);
  return !clauses.length || (mode === 'all' ? clauses.every(ok) : clauses.some(ok));
}

// ---------------------------------------------------------------- helpers

const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** Transicao do projeto, com tipo, lado e cor conferidos. A amostra do editor tambem passa por aqui. */
export function transitionOf(v: unknown, actor = false): Transition {
  const t = (v ?? {}) as Partial<Transition>;
  const def = transitionDef(t.kind, actor);
  const kind = actor && t.kind === 'rule' ? 'fade' : def?.value ?? 'none';
  const transition: Transition = { kind, duration: Math.max(0, num(t.duration, 0.4)) };
  if (kind === 'rule') {
    transition.rule = t.rule && (t.rule === 'image' || typeof t.rule === 'string' && Object.hasOwn(RULE_PATTERNS, t.rule))
      ? t.rule : 'diagonal';
    if (transition.rule === 'image') transition.ruleAssetId = strOrNull(t.ruleAssetId);
    transition.soft = Math.max(0, Math.min(1, num(t.soft, 0.2)));
    transition.invert = t.invert === true;
  }
  const side = t.side;
  if (def?.colored) transition.color = isHexColor(t.color) ? t.color : '#000000';
  if (def?.sided
    && (side === 'left' || side === 'right' || side === 'top' || side === 'bottom')) transition.side = side;
  return transition;
}

// Só o efeito visível antes deste avanço pode sair. Não anime os intermediários.
function changeEffect<K extends 'particles' | 'light' | 'mask'>(
  state: RunState, motion: StageMotion, key: K, next: RunState[K], duration: number,
) {
  if (motion.tracks) delete motion.tracks[key];
  const previous = state[key];
  if (!previous && !next) return;
  const out = motion[key]?.out ?? (!motion[key]?.entering && previous ? { ...previous, duration } : undefined);
  if (next) state[key] = next;
  else delete state[key];
  if (out || next) motion[key] = { entering: !!next, ...(out && { out }) } as StageMotion[K];
  else delete motion[key];
}

function removeTexts(state: RunState, motion: StageMotion, matches: (t: StageText) => boolean, duration?: number) {
  if (!state.texts) return;
  state.texts = state.texts.filter(t => {
    if (!matches(t)) return true;
    const changes = motion.texts ??= { entering: [], exiting: [] };
    // entrou e saiu no mesmo avanço: nunca apareceu, entao nao ha saida para mostrar
    if (changes.entering.includes(t.name)) {
      changes.entering = changes.entering.filter(name => name !== t.name);
      return false;
    }
    changes.exiting.push({ ...t, duration: duration ?? t.duration });
    return false;
  });
  if (!state.texts.length) delete state.texts;
}

function actorTracks(motion: StageMotion): Record<ID, MotionTrack> {
  return (motion.tracks ??= {}).actors ??= Object.create(null);
}

function discardTrack(motion: StageMotion, characterId: ID) {
  const tracks = motion.tracks;
  if (!tracks?.actors) return;
  delete tracks.actors[characterId];
  if (!Object.keys(tracks.actors).length) delete tracks.actors;
  if (!Object.keys(tracks).length) delete motion.tracks;
}

function actorPose({ x, y, scale, opacity = 1, angle = 0 }: StageCharacter): PoseValues {
  return { x, y, scale, opacity, angle };
}

const normalCamera = { x: 50, y: 50, zoom: 1 };

function playCamera(state: RunState, motion: StageMotion, keys: MotionKey[], duration: number) {
  const tracks = motion.tracks ??= {};
  const from = tracks.camera?.from ?? { ...(state.camera ?? normalCamera) };
  tracks.camera = { target: 'camera', from, keys, duration };
  const target = cameraOf(endOfTrack(tracks.camera));
  if (target) state.camera = target;
  else delete state.camera;
}

function discardCharacterMotion(motion: StageMotion, characterId: string) {
  discardTrack(motion, characterId);
  if (!motion.acting) return;
  motion.acting = motion.acting.filter(a => a.characterId !== characterId);
  if (!motion.acting.length) delete motion.acting;
}

/** Substitui {nomeDaVariavel} pelo valor atual. Chaves desconhecidas ficam como estao. */
export function interpolate(project: Project, vars: Record<string, VarValue>, text: string, chapter?: string, args?: Record<string, string>): string {
  return text.replace(/\{([A-Za-z_][\w]*)\}/g, (whole, name: string) => {
    const def = project.variables.find((v) => v.name === name);
    if (!def) return name === 'capitulo' ? chapter ?? whole : whole;
    const value = String(vars[def.id] ?? def.default);
    if (args) args[name] = value;
    return value;
  });
}

function rendered(project: Project, state: RunState, source: string, chapter?: string) {
  const args: Record<string, string> | undefined = project.languages && source.includes('{') ? Object.create(null) : undefined;
  const text = interpolate(project, state.vars, source, chapter, args);
  return args && Object.keys(args).length ? { text, args } : { text };
}

type Items = { id: string; [k: string]: unknown }[];
export const itemsOf = (node: GNode, key: string): Items =>
  Array.isArray(node.data[key]) ? (node.data[key] as Items).filter((i) => i && typeof i.id === 'string') : [];

function traceCondition(project: Project, vars: RunState['vars'], cond: unknown): NonNullable<TrailStep['cond']> {
  const { mode, clauses: list } = condOf(cond);
  const clauses = list.map(cl => {
    const def = variableById(project, cl.varId);
    return { varId: cl.varId, name: def?.name ?? cl.varId, op: cl.op, want: cl.value,
      have: vars[cl.varId] ?? def?.default ?? '—', ok: evalClause(project, vars, cl) };
  });
  const ok = !clauses.length || (mode === 'all' ? clauses.every(c => c.ok) : clauses.some(c => c.ok));
  return { mode, clauses, ok };
}

function visibleOptions(project: Project, state: RunState, node: GNode, step?: TrailStep): { id: string; text: string }[] {
  if (step) {
    const options = itemsOf(node, 'options').map(o => {
      const cond = o.cond ? traceCondition(project, state.vars, o.cond) : undefined;
      return { id: o.id, text: interpolate(project, state.vars, String(o.text ?? '')), visible: cond?.ok ?? true, cond };
    });
    step.choice = { visit: 1, chosen: null, options };
    return options.filter(o => o.visible).map(({ id, text }) => ({ id, text }));
  }
  return itemsOf(node, 'options')
    .filter((o) => evalCond(project, state.vars, o.cond))
    .map((o) => ({ id: o.id, text: interpolate(project, state.vars, String(o.text ?? '')) }));
}

function coerce(type: 'bool' | 'number' | 'string', v: unknown): VarValue {
  if (type === 'bool') return v === true || v === 'true';
  if (type === 'number') {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }
  return String(v ?? '');
}

function errorBlocker(ref: GraphRef | null, message: string): Blocker {
  return { kind: 'error', ref, message };
}

// ---------------------------------------------------------------- execucao de um node

const looseEnd = (ref: GraphRef, node: GNode): Blocker =>
  errorBlocker(ref, `A história para em “${getDef(node.type)?.label ?? node.type}”: a saída não está ligada. Ligue em outro node ou em Fim.`);

type StepResult = { next: GraphRef[]; block?: undefined } | { block: Blocker; next?: undefined };

/** Palco vazio e sem música: nova partida e volta ao menu depois do fim. */
function clearStage(state: RunState, motion: StageMotion) {
  Object.assign(state, { background: null, characters: [], music: null } satisfies Partial<RunState>);
  delete state.texts;
  delete state.look;
  delete state.particles;
  delete state.light;
  delete state.mask;
  delete state.camera;
  // nada do que este avanco ja tinha feito na partida anterior entra nem sai na nova
  for (const key of Object.keys(motion)) delete motion[key as keyof StageMotion];
  Object.assign(motion, { entering: [], exiting: [], reset: true } satisfies StageMotion);
}

function resetGame(project: Project, target: GraphRef, state: RunState, events: GameEvent[], motion: StageMotion, step?: TrailStep) {
  delete state.fronts;
  const fresh = newRunState(project, null);
  if (step) for (const def of project.variables) {
    const from = state.vars[def.id] ?? def.default;
    if (from !== def.default)
      (step.changes ??= []).push({ varId: def.id, name: def.name, from, to: def.default });
  }
  Object.assign(state, fresh);
  state.route = { start: { graphId: target.graphId, nodeId: target.nodeId }, picks: [] };
  delete state.sceneRef;
  clearStage(state, motion);
  events.push({ type: 'newGame', ref: target });
}

function sceneDelay(d: GNode['data']) {
  const enter = SCREEN_FX.includes(d.enterFx as ScreenEffect['kind']);
  const duration = enter ? Math.max(0.05, num(d.enterDuration, 0.8)) : 0;
  return { duration, hold: Math.max(0, num(d.startDelay, 0)) + (d.waitTransition === true ? duration : 0) };
}

function moveDuration(node: GNode) {
  const [min, max] = CAMERA_LIMITS.duration;
  return Math.min(max, Math.max(min, num(node.data.duration, node.type === 'camera' ? 0.8 : 0.6)));
}

/** Consulta sem efeitos. Reavaliar após cada mudança de variável ou de elenco. */
export function willBlock(project: Project, state: RunState, ref: GraphRef): boolean {
  const found = findNode(project, ref);
  if (!found) return true;
  const { graph, node } = found;
  const d = node.data;
  const present = () => state.characters.some(c => c.characterId === d.characterId);
  switch (node.type) {
    case 'scene': return sceneDelay(d).hold > 0;
    case 'background': {
      const t = transitionOf(d.transition);
      return d.waitTransition === true && t.kind !== 'none' && t.duration > 0;
    }
    case 'camera':
    case 'moveCharacter':
      return d.waitMove === true && moveDuration(node) > 0 &&
        ((node.type === 'camera' && (d.mode === 'point' || d.mode === 'reset')) || present());
    case 'animate': {
      const target = targetOf(d);
      return d.waitMove === true && !!readPose(state, target, d.characterId) &&
        (normalizeKeys(d.keys, target).at(-1)?.t ?? 0) > 0;
    }
    case 'credits': return !!cardOf(graph, node);
    case 'choice': return itemsOf(node, 'options').some(o => evalCond(project, state.vars, o.cond))
      || !targetsOf(graph, node.id, 'fallback').length;
    default: return !!getDef(node.type)?.blocking;
  }
}

function execNode(project: Project, graph: Graph, node: GNode, state: RunState, events: GameEvent[], motion: StageMotion, resumed = false, step?: TrailStep): StepResult {
  const ref: GraphRef = { graphId: graph.id, nodeId: node.id };
  const out = (handle = 'out') => {
    const next = targetsOf(graph, node.id, handle);
    if (step && next.length) step.exit = handle;
    return next;
  };
  const d = node.data;

  switch (node.type) {
    case 'start':
    case 'gameBoot':
      return { next: out() };

    case 'scene': {
      if (state.particles?.untilScene) changeEffect(state, motion, 'particles', undefined, state.particles.duration);
      if (state.mask?.untilScene) changeEffect(state, motion, 'mask', undefined, state.mask.duration);
      if (state.light?.untilScene) changeEffect(state, motion, 'light', undefined, state.light.duration);
      removeTexts(state, motion, t => t.untilScene);
      const name = String(d.name ?? '');
      state.sceneName = name;
      if (project.languages) state.sceneRef = ref;
      events.push({ type: 'sceneEnter', ref, name });
      // atalhos no proprio node: fundo e transicao de entrada
      const bg = strOrNull(d.bgAssetId);
      if (bg) {
        if (motion.tracks) delete motion.tracks.background;
        motion.background = state.background;
        state.background = { assetId: bg, name, transition: { kind: 'none', duration: 0 } };
      }
      const enter = String(d.enterFx ?? 'none');
      const { duration, hold } = sceneDelay(d);
      if (duration) {
        const effect: ScreenEffect = {
          kind: enter as ScreenEffect['kind'],
          intensity: Math.min(1, Math.max(0, num(d.enterIntensity, 1))),
          duration,
        };
        const color = strOrNull(d.enterColor);
        if (color) effect.color = color;
        events.push({ type: 'screenEffect', effect });
      }
      // a cena so comeca de fato depois da transicao/espera (caixa de dialogo some)
      if (hold > 0) return { block: { kind: 'wait', ref, seconds: Math.round(hold * 100) / 100 } };
      return { next: out() };
    }

    case 'jump': {
      const target = d.target as GraphRef | null;
      if (!target || !findNode(project, target)) return { block: errorBlocker(ref, 'Ir para cena: destino inexistente.') };
      return { next: [target] };
    }

    case 'titleCard':
    case 'passage':
    case 'credits': {
      const card = cardOf(graph, node, s => interpolate(project, state.vars, s, graph.name));
      if (!card) return { next: out() };
      events.push({ type: 'cardShown', ref });
      motion.card = { ...motion.card, enter: true, same: false };
      return { block: { kind: 'wait', ref, seconds: cardSeconds(node), card } };
    }
    case 'end': {
      const name = String(d.name ?? '');
      events.push({ type: 'endingReached', ref, name });
      const card = cardOf(graph, node, s => interpolate(project, state.vars, s, graph.name))!;
      motion.card = { ...motion.card, enter: true, same: false };
      return { block: { kind: 'end', ref, endingName: name, card } };
    }

    case 'background': {
      if (motion.tracks) delete motion.tracks.background;
      motion.background = state.background;
      state.background = {
        assetId: strOrNull(d.assetId),
        name: String(d.name ?? ''),
        transition: transitionOf(d.transition),
      };
      const { kind, duration } = state.background.transition;
      if (d.waitTransition === true && kind !== 'none' && duration > 0)
        return { block: { kind: 'wait', ref, seconds: duration } };
      return { next: out() };
    }

    case 'colorLook': {
      if (!LOOK_PRESETS.some(p => p.id === d.preset)) return { next: out() };
      const { target, value, fade } = normalizeLook(d);
      if (value) (state.look ??= {})[target] = value;
      else if (state.look) {
        delete state.look[target];
        if (!state.look.world && !state.look.background) delete state.look;
      }
      (motion.look ??= {})[target] = fade;
      return { next: out() };
    }

    case 'particles': {
      const next = stageParticles(d, ref);
      if (next || d.kind === 'stop') changeEffect(state, motion, 'particles', next, fadeDuration(d.duration));
      return { next: out() };
    }

    case 'sceneMask': {
      const next = stageMask(d, ref);
      if (next || d.shape === 'stop') changeEffect(state, motion, 'mask', next, maskDuration(d.duration));
      return { next: out() };
    }
    case 'light': {
      const next = stageLight(d, ref);
      if (next || d.kind === 'stop') changeEffect(state, motion, 'light', next, fadeDuration(d.duration));
      return { next: out() };
    }

    case 'animate': {
      const target = targetOf(d);
      const keys = normalizeKeys(d.keys, target);
      if (!keys.length) return { next: out() };
      const duration = keys[keys.length - 1]!.t;
      const pose = readPose(state, target, d.characterId);
      if (!pose) {
        events.push({ type: 'error', ref, message: 'Animar: ' + TARGETS[target].label.toLowerCase() +
          (target === 'particles' ? ' não estão em cena.' : ' não está em cena.') });
        return { next: out() };
      }
      const tracks = motion.tracks ??= {};
      const id = String(d.characterId);
      const from = (target === 'character' ? tracks.actors?.[id] : tracks[target])?.from ?? pose;
      const track = { target, from, keys, duration, ...(d.waitMove === true && { wait: true }) };
      if (target === 'character') {
        actorTracks(motion)[id] = track;
        state.characters.find(c => c.characterId === id)!.source = ref;
      } else tracks[target] = track;
      TARGETS[target].write(state, endOfTrack(track), id);
      if (d.waitMove === true && duration > 0)
        return { block: { kind: 'wait', ref, seconds: duration } };
      return { next: out() };
    }

    case 'camera':
    case 'moveCharacter': {
      const camera = node.type === 'camera';
      const duration = moveDuration(node);
      const ease: MoveEase = d.ease === 'linear' || d.ease === 'in' || d.ease === 'out' ? d.ease : 'smooth';
      let x = num(d.x, 50);
      let y = num(d.y, camera ? 50 : 100);
      if (!camera || (d.mode !== 'point' && d.mode !== 'reset')) {
        const actor = state.characters.find(c => c.characterId === d.characterId);
        if (!actor) {
          const label = camera ? 'Câmera' : 'Mover personagem';
          events.push({ type: 'error', ref, message: `${label}: personagem não está em cena.` });
          return { next: out() };
        }
        if (camera) {
          const height = d.framing === 'custom' ? Math.min(1, Math.max(0, num(d.height, 0.82)))
            : d.framing === 'bust' ? 0.66 : d.framing === 'body' ? 0.5 : 0.82;
          ({ x, y } = frameCharacter(actor, height));
        } else {
          const from = motion.tracks?.actors?.[actor.characterId]?.from ?? actorPose(actor);
          actor.x = x;
          actor.y = y;
          actor.source = ref;
          if (d.changeScale === true) actor.scale = Math.min(4, Math.max(0.1, num(d.scale, 1)));
          if (d.side === 'flip' || d.side === 'normal') actor.flip = d.side === 'flip';
          if (motion.entering.includes(actor.characterId)) discardTrack(motion, actor.characterId);
          else {
            const actors = actorTracks(motion);
            // so o que este trecho muda: um Animar anterior que ainda some ou gira segue no ritmo dele
            const { x: toX, y: toY, ...rest } = actorPose(actor);
            const changed = Object.fromEntries(Object.entries(rest).filter(([k, v]) => v !== from[k as keyof PoseValues]));
            actors[actor.characterId] = { target: 'character', from, keys: [{ id: 'k1', t: duration, ease, x: toX, y: toY, ...changed }], duration };
          }
        }
      }
      if (camera) {
        const target = d.mode === 'reset' ? undefined : clampCamera(x, y, num(d.zoom, 1.6));
        playCamera(state, motion, [{ id: 'k1', t: duration, ease, ...(target ?? normalCamera) }], duration);
      }
      if (d.waitMove === true && duration > 0)
        return { block: { kind: 'wait', ref, seconds: duration } };
      return { next: out() };
    }

    case 'showCharacter': {
      const characterId = strOrNull(d.characterId);
      const ch = project.characters.find((c) => c.id === characterId);
      if (!ch) {
        events.push({ type: 'error', ref, message: 'Mostrar personagem: personagem não definido.' });
        return { next: out() };
      }
      const effects = pullInputs(graph, node, 'effects') as EffectValue[];
      const quick = normalizeQuickEffect(d);
      if (quick) effects.push(quick);
      const sc: StageCharacter = {
        characterId: ch.id,
        expressionId: strOrNull(d.expressionId) ?? ch.defaultExpressionId,
        x: num(d.x, 50),
        y: num(d.y, 100),
        scale: num(d.scale, 1),
        flip: d.flip === true,
        effects,
        enter: transitionOf(d.transition, true),
        source: ref,
      };
      if (!motion.entering.includes(ch.id)) motion.entering.push(ch.id);
      discardCharacterMotion(motion, ch.id);
      motion.exiting = motion.exiting.filter(e => e.character.characterId !== ch.id);
      const i = state.characters.findIndex((c) => c.characterId === ch.id);
      if (i >= 0) state.characters[i] = sc;
      else state.characters.push(sc);
      return { next: out() };
    }

    case 'hideCharacter': {
      const characterId = strOrNull(d.characterId);
      const character = state.characters.find(c => c.characterId === characterId);
      const transition = transitionOf(d.transition, true);
      if (character) discardCharacterMotion(motion, character.characterId);
      if (character && transition.kind !== 'none' && transition.duration > 0) {
        motion.exiting.push({ character, transition });
      }
      state.characters = state.characters.filter((c) => c.characterId !== characterId);
      return { next: out() };
    }

    case 'characterAction': {
      const characterId = strOrNull(d.characterId);
      if (!characterId || !state.characters.some(c => c.characterId === characterId)) {
        events.push({ type: 'error', ref, message: 'Reação do personagem: personagem não está em cena.' });
        return { next: out() };
      }
      (motion.acting ??= []).push({ characterId, ...normalizeAct(d) });
      return { next: out() };
    }

    case 'expression': {
      const characterId = strOrNull(d.characterId);
      const sc = state.characters.find((c) => c.characterId === characterId);
      if (!sc) {
        events.push({ type: 'error', ref, message: 'Trocar expressão: personagem não está em cena.' });
        return { next: out() };
      }
      sc.expressionId = strOrNull(d.expressionId);
      // source continua sendo o ultimo showCharacter, moveCharacter ou animate que definiu a pose (drag/clique no preview editam esse node)
      if (!motion.entering.includes(sc.characterId)) sc.enter = { kind: 'none', duration: 0 };
      return { next: out() };
    }

    case 'screenEffect': {
      const kind = SCREEN_FX.includes(d.kind as ScreenEffect['kind']) ? (d.kind as ScreenEffect['kind']) : 'shake';
      const effect: ScreenEffect = {
        kind,
        intensity: Math.min(1, Math.max(0, num(d.intensity, 0.5))),
        duration: Math.max(0, num(d.duration, 0.5)),
      };
      if (d.scope === 'world') effect.scope = 'world';
      const color = strOrNull(d.color);
      if (color) effect.color = color;
      events.push({ type: 'screenEffect', effect });
      return { next: out() };
    }

    case 'showText': {
      const line = rendered(project, state, typeof d.text === 'string' ? d.text : '', graph.name);
      if (!line.text.trim()) return { next: out() };
      const options = textOptions(d);
      const style = (pullInputs(graph, node, 'style')[0] as TextStyleValue | undefined) ?? null;
      const duration = options.enter === 'none' ? 0 : options.duration;
      removeTexts(state, motion, t => t.name === options.name, duration);
      if (state.texts && state.texts.length >= MAX_TEXTS) {
        const oldest = state.texts[0]!;
        removeTexts(state, motion, t => t === oldest, duration);
      }
      (state.texts ??= []).push({ ...options, ...line, style, source: ref });
      (motion.texts ??= { entering: [], exiting: [] }).entering.push(options.name);
      return { next: out() };
    }

    case 'hideText': {
      const name = textName(d.name);
      removeTexts(state, motion, t => !name || t.name === name, textDuration(d.duration));
      return { next: out() };
    }

    case 'dialogue': {
      const delay = Math.max(0, num(d.delayBefore, 0));
      if (delay > 0 && !resumed) return { block: { kind: 'wait', ref, seconds: delay, resume: 'self' } };
      const speaker = project.characters.find((c) => c.id === d.speakerId) ?? null;
      const style = (pullInputs(graph, node, 'style')[0] as TextStyleValue | undefined) ?? null;
      const line = rendered(project, state, String(d.text ?? ''));
      const { text } = line;
      const key = refKey(ref);
      if (!state.seenInRun.includes(key)) state.seenInRun.push(key);
      state.dialogueCount += 1;
      state.log.push({ speakerName: speaker?.name ?? null, ...line, ref });
      events.push({ type: 'dialogueShown', ref });
      return {
        block: {
          kind: 'dialogue',
          ...(typeof d.censorAssetId === 'string' && d.censorAssetId && { censorAssetId: d.censorAssetId }),
          ...(isReveal(d.reveal) && { reveal: d.reveal }),
          ...(isPlace(d.place) && { place: d.place }),
          ref,
          speakerId: speaker?.id ?? null,
          speakerName: speaker?.name ?? null,
          text,
          style,
          speed: Math.max(0.1, num(d.speed, 1)),
        },
      };
    }

    case 'choice': {
      const options = visibleOptions(project, state, node, step);
      if (options.length === 0) {
        const fb = out('fallback');
        if (fb.length) return { next: fb };
        events.push({ type: 'error', ref, message: 'Escolha sem opções visíveis e sem saída "nenhuma visível".' });
        return { block: errorBlocker(ref, 'Nenhuma opção desta escolha está liberada agora. Ligue a saída “nenhuma visível” a outro node para esse caso.') };
      }
      return { block: { kind: 'choice', ref, options } };
    }

    case 'setVariable': {
      const def = variableById(project, d.varId);
      if (!def) {
        events.push({ type: 'error', ref, message: 'Definir variável: variável inexistente.' });
        return { next: out() };
      }
      const cur = state.vars[def.id] ?? def.default;
      let value: VarValue = cur;
      const op = String(d.op ?? 'set');
      if (def.type === 'bool') value = op === 'toggle' ? !cur : coerce('bool', d.value);
      else if (def.type === 'number') {
        const v = Number(coerce('number', d.value));
        // save antigo com outro tipo vira 0; somar sem fim para no maior número (Infinity e NaN viram null no save)
        const base = Number.isFinite(Number(cur)) ? Number(cur) : 0;
        const sum = op === 'add' ? base + v : op === 'sub' ? base - v : v;
        value = Math.max(-Number.MAX_VALUE, Math.min(Number.MAX_VALUE, sum));
      } else value = coerce('string', d.value);
      if (step && cur !== value) step.changes = [{ varId: def.id, name: def.name, from: cur, to: value }];
      state.vars[def.id] = value;
      events.push({ type: 'variableChanged', varId: def.id, value });
      return { next: out() };
    }

    case 'remember': {
      const def = variableById(project, d.varId);
      if (!def) {
        events.push({ type: 'error', ref, message: 'Lembrar: memória inexistente.' });
        return { next: out() };
      }
      const line = rendered(project, state, String(d.text ?? ''));
      const { text } = line;
      if (step && state.vars[def.id] !== true)
        step.changes = [{ varId: def.id, name: def.name, from: state.vars[def.id] ?? def.default, to: true }];
      state.vars[def.id] = true;
      if (!state.memories.some((m) => m.varId === def.id)) state.memories.push({ varId: def.id, ...line, ref });
      events.push({ type: 'memoryAdded', varId: def.id, text, ref });
      return { next: out() };
    }

    case 'forget': {
      const def = variableById(project, d.varId);
      if (def) {
        if (step && state.vars[def.id] !== false)
          step.changes = [{ varId: def.id, name: def.name, from: state.vars[def.id] ?? def.default, to: false }];
        state.vars[def.id] = false;
        state.memories = state.memories.filter((m) => m.varId !== def.id);
        events.push({ type: 'memoryRemoved', varId: def.id, ref });
      }
      return { next: out() };
    }

    case 'condition':
      if (step) step.cond = traceCondition(project, state.vars, d.cond);
      return { next: out((step?.cond?.ok ?? evalCond(project, state.vars, d.cond)) ? 'true' : 'false') };

    case 'switch': {
      const def = variableById(project, d.varId);
      if (!def) {
        if (step) step.cases = { varId: String(d.varId ?? ''), name: String(d.varId ?? ''), have: '—', hit: null };
        return { next: out('default') };
      }
      const cur = state.vars[def.id] ?? def.default;
      const hit = itemsOf(node, 'cases').find((c) => coerce(def.type, c.value) === cur);
      if (step) step.cases = { varId: def.id, name: def.name, have: cur, hit: hit?.id ?? null };
      return { next: out(hit ? `out:${hit.id}` : 'default') };
    }

    case 'wait':
      return { block: { kind: 'wait', ref, seconds: Math.max(0, num(d.seconds, 1)) } };

    case 'playAudio': {
      const channel = (['music', 'sfx', 'voice'].includes(String(d.channel)) ? d.channel : 'music') as AudioChannel;
      const assetId = strOrNull(d.assetId);
      const volume = Math.min(1, Math.max(0, num(d.volume, 1)));
      const loop = d.loop === true;
      if (assetId) {
        if (channel === 'music') state.music = { assetId, volume, loop };
        events.push({ type: 'audio', action: 'play', channel, assetId, volume, loop });
      }
      return { next: out() };
    }

    case 'stopAudio': {
      const channel = (['music', 'sfx', 'voice'].includes(String(d.channel)) ? d.channel : 'music') as AudioChannel;
      if (channel === 'music') state.music = null;
      events.push({ type: 'audio', action: 'stop', channel });
      return { next: out() };
    }

    // ------------------------------------------------ sistema
    case 'mainMenu':
      return {
        block: {
          kind: 'screen',
          ref,
          screen: 'mainMenu',
          results: itemsOf(node, 'buttons').map((b) => ({ id: b.id, label: String(b.label ?? '') })),
          data: { title: String(d.title ?? ''), backgroundAssetId: strOrNull(d.backgroundAssetId) },
        },
      };

    case 'newGame': {
      const target = d.target as GraphRef | null;
      if (!target || findNode(project, target)?.node.type !== 'start')
        return { block: errorBlocker(ref, 'Novo jogo: história (Início) não definida.') };
      resetGame(project, target, state, events, motion, step);
      return { next: [target] };
    }

    case 'continueGame':
      return { block: { kind: 'screen', ref, screen: 'continue', results: [{ id: 'none', label: project.languages ? uiText(project)('whyNotFound') : 'Sem save' }], data: {} } };
    case 'loadScreen':
      return { block: { kind: 'screen', ref, screen: 'load', results: [{ id: 'back', label: uiText(project)('back') }], data: {} } };
    case 'saveScreen':
      return { block: { kind: 'screen', ref, screen: 'save', results: [{ id: 'back', label: uiText(project)('back') }], data: {} } };
    case 'settingsScreen':
      return {
        block: {
          kind: 'screen',
          ref,
          screen: 'settings',
          results: [{ id: 'back', label: uiText(project)('back') }],
          data: { showTextSpeed: d.showTextSpeed !== false, showAutoDelay: d.showAutoDelay !== false, showVolumes: d.showVolumes !== false },
        },
      };
    case 'quitGame':
      return { block: { kind: 'screen', ref, screen: 'quit', results: [], data: {} } };

    default:
      return { block: errorBlocker(ref, `“${getDef(node.type)?.label ?? node.type}” não pode ser executado no fluxo.`) };
  }
}

// ---------------------------------------------------------------- resolucao do bloqueante

function resolveBlocker(project: Project, state: RunState, input: AdvanceInput, events: GameEvent[], motion: StageMotion, skipPages?: boolean): GraphRef[] | Blocker {
  const b = state.blocker;
  if (!b) return state.cursor ? [state.cursor] : [];
  const ref = b.ref;
  if (!ref) return [];
  const graph = graphById(project, ref.graphId);
  if (!graph) return errorBlocker(ref, 'O capítulo onde a história parou foi apagado. Volte ao menu principal.');

  switch (b.kind) {
    case 'dialogue':
      return targetsOf(graph, ref.nodeId, 'out');
    case 'wait':
      if (b.card) {
        motion.card = { enter: false, out: b.card, same: false };
        const page = b.card.page;
        if (page && !skipPages) {
          const node = graph.nodes.find(n => n.id === ref.nodeId);
          if (node?.type === 'credits' && Array.isArray(node.data.pages) && node.data.pages[page.index]) {
            const card = cardOf(graph, node, s => interpolate(project, state.vars, s, graph.name), page.index + 1);
            if (card) {
              motion.card.enter = motion.card.same = true;
              return { ...b, seconds: cardSeconds(node), card };
            }
          }
        }
      }
      return b.resume === 'self' ? [{ ...ref }] : targetsOf(graph, ref.nodeId, 'out');
    case 'choice': {
      if (input.kind !== 'choose') return b; // continua esperando
      const node = graph.nodes.find((n) => n.id === ref.nodeId);
      if (!node) return errorBlocker(ref, 'Escolha não existe mais.');
      const visible = visibleOptions(project, state, node);
      if (!visible.some((o) => o.id === input.optionId)) return b;
      state.route?.picks.push({ ref, optionId: input.optionId });
      events.push({ type: 'choiceMade', ref, optionId: input.optionId });
      return targetsOf(graph, ref.nodeId, optionExit(b, input.optionId));
    }
    case 'end': {
      delete state.fronts;
      const boot = bootRef(project);
      if (boot) {
        clearStage(state, motion);
        for (const channel of ['music', 'sfx', 'voice'] as const) events.push({ type: 'audio', action: 'stop', channel });
      }
      return boot ? [boot] : [];
    }
    case 'screen': {
      if (input.kind !== 'screen') return b;
      if (!b.results.some((r) => r.id === input.result)) return b;
      if (b.screen === 'mainMenu') {
        const action = resolveMenuAction(project, ref, input.result);
        if (action.kind === 'wire') return action.targets.length ? action.targets : b;
        if (action.kind === 'screen') return action.block;
        if (!action.target) return errorBlocker(ref, 'Novo jogo: escolha um capítulo com Início.');
        resetGame(project, action.target, state, events, motion);
        return [action.target];
      }
      const targets = targetsOf(graph, ref.nodeId, input.result);
      if (targets.length) return targets;
      delete state.fronts;
      const menu = b.buttonId !== undefined ? ref : menuReturn(project, ref);
      if (!menu) return errorBlocker(ref, 'Adicione um Menu principal ou um Início do jogo para voltar.');
      return [menu];
    }
    case 'error':
      return b;
  }
}

const isBlocker = (v: unknown): v is Blocker => !!v && typeof v === 'object' && 'kind' in v;

// ---------------------------------------------------------------- advance

export function advance(project: Project, prev: RunState, input: AdvanceInput, opts: AdvanceOptions = {}): AdvanceOutcome {
  if (!opts.trace) return execute(project, prev, input, opts);
  const trail: TrailStep[] = [];
  const result = execute(project, prev, input, opts, trail);
  result.trail = trail;
  return result;
}

function execute(project: Project, prev: RunState, input: AdvanceInput, opts: AdvanceOptions, trail?: TrailStep[]): AdvanceOutcome {
  const state = clone(prev);
  const motion: StageMotion = { entering: [], exiting: [] };
  motions.set(state, motion);
  const events: GameEvent[] = [];
  const path: GraphRef[] = [];
  const maxSteps = opts.maxSteps ?? DEFAULT_MAX_STEPS;
  let beforeTarget: RunState | null = null;

  const resolved = resolveBlocker(project, state, input, events, motion, opts.skipPages);
  if (isBlocker(resolved)) {
    // bloqueante continua (entrada invalida), muda de página ou erro
    state.blocker = resolved;
    return { state, events, path, stopped: false, beforeTarget, steps: 0 };
  }
  // atraso antes da fala terminou: o mesmo node roda de novo, agora sem esperar
  const resumeSelf = prev.blocker?.kind === 'wait' && prev.blocker.resume === 'self';
  state.blocker = null;
  let queue = state.fronts && prev.cursor ? replaceFront([prev.cursor, ...state.fronts], 0, resolved) : resolved;
  let order: ReturnType<typeof flowOrder> | undefined;
  let steps = 0;

  // Entre passos do editor, guarde a fila na ordem original. O próximo instantâneo
  // pode estar no meio dela e precisa devolver os filhos à mesma posição.
  function storeQueue() {
    state.cursor = queue[0] ?? null;
    if (queue.length > 1) state.fronts = queue.slice(1);
    else delete state.fronts;
  }

  while (queue.length) {
    const index = queue.length === 1 ? 0 : (order ??= flowOrder(project)).choose(queue, ref => willBlock(project, state, ref));
    const cursor = queue[index]!;
    if (opts.stopBeforeLeavingGraph !== undefined && cursor.graphId !== opts.stopBeforeLeavingGraph) {
      storeQueue();
      return { state, events, path, stopped: false, beforeTarget, steps, leftTo: cursor };
    }
    if (opts.visitNode) {
      storeQueue();
      if (!opts.visitNode(cursor, state.vars, resumeSelf && steps === 0, state))
        return { state, events, path, stopped: false, beforeTarget, steps };
    }
    if (steps >= maxSteps) {
      const msg = `A história passou por mais de ${maxSteps} nodes sem parar: deve haver um ciclo sem fala nem escolha.`;
      events.push({ type: 'error', ref: cursor, message: msg });
      state.blocker = errorBlocker(cursor, msg);
      state.cursor = cursor;
      return { state, events, path, stopped: false, beforeTarget, steps, stepLimitReached: true };
    }
    const found = findNode(project, cursor);
    if (!found) {
      state.blocker = errorBlocker(cursor, 'O próximo node foi apagado. Ligue a saída a outro node.');
      state.cursor = cursor;
      return { state, events, path, stopped: false, beforeTarget, steps };
    }
    const isTarget = !!opts.stopAt && opts.stopAt.graphId === cursor.graphId && opts.stopAt.nodeId === cursor.nodeId;
    if (isTarget) {
      storeQueue();
      beforeTarget = clone(state);
    }

    path.push(cursor);
    steps += 1;
    const step: TrailStep | undefined = trail && { ref: cursor, type: found.node.type, exit: null };
    const r = execNode(project, found.graph, found.node, state, events, motion, resumeSelf && steps === 1, step);
    if (step) {
      if (isTarget) step.exit = null;
      else if (r.next?.length && !step.exit) step.jumpTo = r.next[0];
      trail!.push(step);
    }
    const last = events.at(-1);
    if (opts.stopOnError && last?.type === 'error' && !r.block) {
      state.blocker = errorBlocker(last.ref, last.message);
      state.cursor = cursor;
      return { state, events, path, stopped: false, beforeTarget, steps };
    }
    if (r.block) {
      const from = prev.blocker;
      const loop = from?.kind === 'screen' && from.screen === 'continue' && r.block.kind === 'screen'
        && r.block.screen === 'continue' && refKey(from.ref) === refKey(r.block.ref);
      state.blocker = loop ? errorBlocker(cursor, 'Sem partida salva. Ligue a saída “sem save” a um menu ou a Novo jogo.') : r.block;
      state.cursor = r.block.ref;
      if (queue.length > 1 && r.block.kind !== 'end') state.fronts = replaceFront(queue, index, []);
      else delete state.fronts;
      return { state, events, path, stopped: isTarget, beforeTarget, steps };
    }
    queue = found.node.type === 'newGame' ? r.next : replaceFront(queue, index, r.next);
    if (isTarget || (opts.singleStep && queue.length)) {
      storeQueue();
      return { state, events, path, stopped: isTarget, beforeTarget, steps };
    }
    if (!queue.length) {
      delete state.fronts;
      state.blocker = looseEnd({ graphId: found.graph.id, nodeId: found.node.id }, found.node);
      state.cursor = null;
      return { state, events, path, stopped: false, beforeTarget, steps };
    }
  }
  storeQueue();
  // Fala, escolha ou tela sem fio na saída usada: sem isto o jogo parava numa tela vazia.
  // As ferramentas do editor (stopOnError) leem cursor nulo como fim do caminho.
  const stuck = !opts.stopOnError && !state.cursor && prev.blocker?.ref && findNode(project, prev.blocker.ref);
  if (stuck) state.blocker = looseEnd(prev.blocker!.ref!, stuck.node);
  return { state, events, path, stopped: false, beforeTarget, steps };
}

/** Inicia o jogo pelo gameBoot (modo jogador). */
export function startGame(project: Project): AdvanceOutcome {
  const out = advance(project, newRunState(project), { kind: 'continue' });
  // sem isto o Jogar abria uma tela preta, sem motivo
  if (!bootRef(project)) out.state.blocker = errorBlocker(null, 'O jogo não tem “Início do jogo”. Adicione esse node num capítulo de sistema e ligue ao menu ou a Novo jogo.');
  return out;
}

export type { Cond };
