import { frameOf } from './interpreter';
import { followRoute, targetStep, type Route, type RouteBreak } from './routes';
import type { TrailStep } from './trail';
import type { RunState, StageCharacter, Frame, GraphRef, ID, Project, VarValue } from './types';
import type { ShotKind } from './walk';

export interface RouteShot {
  ref: GraphRef; visit: number;             // visita deste node nesta rota, base 1
  kind: ShotKind;                           // de core/walk
  frame: Frame;                             // sem motion
  vars: Record<ID, VarValue>;
  trailAt: number;                          // passos da trilha feitos até aqui (inclui este)
}
export interface RouteWalk { shots: RouteShot[]; trail: TrailStep[]; ok: boolean; why?: RouteBreak; brokenAt?: number; limited: boolean }

export type Aspect = 'text' | 'background' | 'actors' | 'texts' | 'sound' | 'mood' /* clima de cor, luz, máscara, partículas */ | 'camera' | 'vars' | 'options';
export interface CompareRow {
  a?: number; b?: number;                   // índice em shots; os dois = mesmo node
  starts: Aspect[]; ends: Aspect[];         // diferença que nasce ou acaba nesta linha (só em linhas com a e b)
  now: Aspect[];                            // tudo que difere nesta linha
}
export interface Split {
  row: number;                              // primeira linha depois da separação
  at: GraphRef;                             // node que decidiu
  a: string | null; b: string | null;       // saída que cada uma tomou
  aStep?: TrailStep; bStep?: TrailStep;     // com a conta da condição
  joins?: number;                           // linha em que voltam a se juntar
}
export interface Comparison { rows: CompareRow[]; splits: Split[]; vars: { varId: ID; name: string; a: VarValue; b: VarValue }[] /* no fim de cada rota */ }

export function walkRoute(project: Project, route: Route, target?: GraphRef, opts?: { maxShots?: number }): RouteWalk {
  const shots: RouteShot[] = [];
  const visits = new Map<string, number>();
  const limit = Number.isFinite(opts?.maxShots) ? Math.max(0, Math.min(5000, Math.floor(opts!.maxShots!))) : 5000;
  function capture(state: RunState, trailAt: number) {
    const b = state.blocker;
    if (!b || b.kind === 'error') return true;
    if (shots.length >= limit) return false;
    const key = JSON.stringify([b.ref.graphId, b.ref.nodeId]);
    const visit = (visits.get(key) ?? 0) + 1;
    visits.set(key, visit);
    shots.push({ ref: b.ref, visit, kind: b.kind, frame: { ...frameOf(state) }, vars: state.vars, trailAt });
    return true;
  }
  const result = followRoute(project, route, target, capture);
  const { trail, step, after, brokenAt } = result;
  // Se a escolha esperada nunca voltar, a falha retrocede ao primeiro fallback.
  while (shots.length && shots.at(-1)!.trailAt > trail.length) shots.pop();
  let why = result.why;
  if (step?.choice && after.blocker?.kind === 'choice' && result.ok) {
    const key = JSON.stringify([step.ref.graphId, step.ref.nodeId]);
    step.choice.visit = (visits.get(key) ?? 0) + 1;
  }
  if (result.ok && step) {
    if (after.blocker?.kind === 'error') why = 'stuck';
    else if (capture(after, trail.length + 1)) trail.push(step);
    else why = 'limit';
  }
  if (why === 'limit') trail.length = shots.at(-1)?.trailAt ?? 0;
  return { shots, trail, ok: !why, why, brokenAt, limited: why === 'limit' };
}

export function routeUntil(walk: RouteWalk, route: Route, shot: number) {
  const { ref: target, visit, trailAt } = walk.shots[shot]!;
  let count = 0;
  for (let i = 0; i < trailAt - 1; i++) if (walk.trail[i]!.choice?.chosen != null) count++;
  return { route: { start: route.start, picks: route.picks.slice(0, count), [targetStep]: trailAt }, target, visit };
}

// LCS ponderada. Um par vale mais que todos os desempates por visita juntos.
// Duas linhas de pontuações e um byte de direção por célula (25 MB no teto).
function align(a: RouteShot[], b: RouteShot[]) {
  const rows: CompareRow[] = [];
  function row(i?: number, j?: number) {
    rows.push({ a: i, b: j, now: [], starts: [], ends: [] });
  }
  const ids = new Map<string, number>();
  function encode({ ref }: RouteShot) {
    const key = JSON.stringify([ref.graphId, ref.nodeId]);
    if (!ids.has(key)) ids.set(key, ids.size);
    return ids.get(key)!;
  }
  const x = a.map(encode), y = b.map(encode);
  let i = 0, j = 0;
  while (i < x.length && x[i] === y[j] && a[i]!.visit === b[j]!.visit) row(i++, j++);
  const width = y.length - j, offset = j;
  const dirs = new Uint8Array((x.length - i) * width);
  // Em empate de visitas, preserve o menu comum em vez de uma fala
  // de outro ramo. Float64 representa o placar inteiro sem perda.
  const visitWeight = Math.min(x.length, y.length) + 1;
  const weight = visitWeight * visitWeight;
  const visitsB = b.map(s => s.visit);
  let next = new Float64Array(width + 1), cur = new Float64Array(width + 1);
  for (let u = x.length - 1; u >= i; u--) {
    const base = (u - i) * width;
    const bonus = weight + Number(a[u]!.kind === 'choice');
    const visit = a[u]!.visit, id = x[u];
    for (let v = width - 1; v >= 0; v--) {
      const down = next[v]!, right = cur[v + 1]!;
      const pair = id === y[offset + v]
        ? next[v + 1]! + bonus + (visit === visitsB[offset + v] ? visitWeight : 0) : -1;
      cur[v] = Math.max(down, right, pair);
      dirs[base + v] = pair === cur[v] ? 0 : down >= right ? 1 : 2;
    }
    const swap = next;
    next = cur;
    cur = swap;
  }
  const top = i;
  while (i < x.length && j < y.length) {
    const dir = dirs[(i - top) * width + j - offset];
    if (dir === 1) row(i++);
    else if (dir === 2) row(undefined, j++);
    else row(i++, j++);
  }
  while (i < x.length) row(i++);
  while (j < y.length) row(undefined, j++);
  return rows;
}

function equal(a: unknown, b: unknown) {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

// O projeto não guarda dimensões dos sprites. Usamos a caixa da silhueta
// do Stage (260 x 600 na tela virtual de 1280 x 720) para estimar sobreposição.
function overlaps(a: StageCharacter, b: StageCharacter) {
  return a.opacity !== 0 && b.opacity !== 0 &&
    Math.abs(a.x - b.x) * 12.8 < 130 * (a.scale + b.scale) &&
    a.y * 7.2 > b.y * 7.2 - 600 * b.scale && b.y * 7.2 > a.y * 7.2 - 600 * a.scale;
}

function sameActors(a: StageCharacter[], b: StageCharacter[]) {
  if (a.length !== b.length) return false;
  const order = b.map(c => c.characterId);
  const indices = a.map(c => order.indexOf(c.characterId));
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const index = indices[i]!;
    const y = b[index];
    if (!y || x.expressionId !== y.expressionId || x.x !== y.x || x.y !== y.y || x.scale !== y.scale ||
      x.flip !== y.flip || (x.angle ?? 0) !== (y.angle ?? 0) || (x.opacity ?? 1) !== (y.opacity ?? 1) ||
      !equal(x.effects, y.effects)) return false;
    for (let j = 0; j < i; j++) {
      if (indices[j]! > index && overlaps(a[j]!, x)) return false;
    }
  }
  return true;
}

function persistent({ source, duration, untilScene, enter, seed, ...rest }: {
  source: GraphRef; duration: number; untilScene: boolean; enter?: string; seed?: number;
}) {
  return rest;
}

function textOf(b: Frame['blocker']) {
  if (b?.kind === 'dialogue') return [b.speakerId, b.speakerName, b.text, b.style, b.place ?? 'bottom'];
  if (b?.kind === 'screen') return [b.screen, b.results, b.data];
  if (b?.kind === 'wait' || b?.kind === 'end') {
    const { enter, fade, ...card } = b.card ?? {};
    return [b.kind === 'end' && b.endingName, card];
  }
}

function differences(a: RouteShot, b: RouteShot): Aspect[] {
  const now: Aspect[] = [];
  const x = a.frame, y = b.frame;
  if (!equal(textOf(x.blocker), textOf(y.blocker))) now.push('text');
  if (x.background?.assetId !== y.background?.assetId) now.push('background');
  if (!sameActors(x.characters, y.characters)) now.push('actors');
  if (!equal(x.texts?.map(persistent) ?? [], y.texts?.map(persistent) ?? [])) now.push('texts');
  if (!equal(x.music, y.music)) now.push('sound');
  if (!equal(x.look, y.look) || !equal(x.particles && persistent(x.particles), y.particles && persistent(y.particles)) ||
    !equal(x.mask && persistent(x.mask), y.mask && persistent(y.mask)) ||
    !equal(x.light && persistent(x.light), y.light && persistent(y.light))) now.push('mood');
  if (!equal(x.camera, y.camera)) now.push('camera');
  if (Object.keys(a.vars).some(id => a.vars[id] !== b.vars[id]) ||
    Object.keys(b.vars).some(id => !Object.hasOwn(a.vars, id))) now.push('vars');
  if (!equal(x.blocker?.kind === 'choice' && x.blocker.options, y.blocker?.kind === 'choice' && y.blocker.options)) now.push('options');
  return now;
}

// Entre dois quadros comuns, procure a primeira decisão comum com saídas
// distintas. A escolha no quadro inicial já pertence a este intervalo.
function decision(a: TrailStep[], i: number, endA: number, b: TrailStep[], j: number, endB: number) {
  const key = (s: TrailStep) => JSON.stringify([s.ref.graphId, s.ref.nodeId]);
  const decisions = new Map<string, TrailStep[]>();
  for (let k = endB - 1; k >= j; k--) {
    const s = b[k]!;
    if (!s.choice && !s.cond && !s.cases) continue;
    const id = key(s);
    const list = decisions.get(id) ?? [];
    list.push(s);
    decisions.set(id, list);
  }
  for (; i < endA; i++) {
    const s = a[i]!;
    if (!s.choice && !s.cond && !s.cases) continue;
    const other = decisions.get(key(s))?.pop();
    if (other && s.exit != null && other.exit != null && s.exit !== other.exit) {
      return { at: s.ref, a: s.exit, b: other.exit, aStep: s, bStep: other };
    }
  }
}

export function compareWalks(project: Project, a: RouteWalk, b: RouteWalk): Comparison {
  const rows = align(a.shots, b.shots);
  const splits: Split[] = [];
  let active: Aspect[] = [];
  let fromA = 0, fromB = 0, row = 0;
  for (let i = 0; i <= rows.length; i++) {
    const line = rows[i];
    if (line && (line.a === undefined || line.b === undefined)) continue;
    const x = line && a.shots[line.a!], y = line && b.shots[line.b!];
    const untilA = x ? x.trailAt - 1 : a.trail.length;
    const untilB = y ? y.trailAt - 1 : b.trail.length;
    const split = decision(a.trail, fromA, untilA, b.trail, fromB, untilB);
    if (split) splits.push({ ...split, row, joins: line ? i : undefined });
    if (!line || !x || !y) break;
    line.now = differences(x, y);
    line.starts = line.now.filter(k => !active.includes(k));
    line.ends = active.filter(k => !line.now.includes(k));
    active = line.now;
    fromA = untilA;
    fromB = untilB;
    row = i + 1;
  }
  const vars: Comparison['vars'] = [];
  for (const { id, name, default: initial } of project.variables) {
    const left = a.shots.at(-1)?.vars[id] ?? initial, right = b.shots.at(-1)?.vars[id] ?? initial;
    if (left !== right) vars.push({ varId: id, name, a: left, b: right });
  }
  return { rows, splits, vars };
}
