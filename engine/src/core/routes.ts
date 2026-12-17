import { flowKey } from './flow';
import { bootRef, findNode, nodesOfType, startOf } from './graph';
import { advance, DEFAULT_MAX_STEPS, newRunState, optionExit } from './interpreter';
import { runTargetOnly } from './replay';
import type { TrailStep } from './trail';
import { refKey, type AdvanceInput, type GraphRef, type ID, type VarValue, type Project, type RunState, type GameEvent } from './types';
import { trimHistory } from './walk';
export { parseRouteFile, routeFile, type RouteFile } from './routeFile';

export interface RoutePick { ref: GraphRef; optionId: ID }
// Apenas para navegar no storyboard. Nunca faz parte do formato da trilha.
export const targetStep = Symbol('targetStep');
export interface Route { start: GraphRef; picks: RoutePick[]; [targetStep]?: number }

const same = (a: GraphRef, b: GraphRef) => a.graphId === b.graphId && a.nodeId === b.nodeId;
const output = (ref: GraphRef, handle: string) => `${refKey(ref)}|${handle}`;

/** Segue as telas alcançáveis, sem depender do texto ou da posição do botão Novo jogo. */
export function gameStart(project: Project): GraphRef | null {
  const boot = bootRef(project);
  const queue: { state: RunState; input: AdvanceInput }[] = [];
  if (boot) queue.push({ state: newRunState(project, boot), input: { kind: 'continue' } });
  const seen = new Set<string>();
  let invalidAction = false;
  for (const { state, input } of queue) {
    const key = flowKey(project, state, input);
    if (seen.has(key)) continue;
    if (seen.size >= DEFAULT_MAX_STEPS) break;
    seen.add(key);
    const r = advance(project, state, input, { singleStep: true });
    const start = r.events.find(e => e.type === 'newGame');
    if (start) return start.ref;
    const b = r.state.blocker;
    if (b?.kind === 'error' && state.blocker?.kind === 'screen' && state.blocker.screen === 'mainMenu'
      && r.steps === 0) invalidAction = true;
    if (b?.kind === 'screen') {
      for (const { id } of b.results) queue.push({ state: r.state, input: { kind: 'screen', result: id } });
    } else if (!b && r.state.cursor) queue.push({ state: r.state, input: { kind: 'continue' } });
  }
  if (invalidAction) return null;
  for (const graph of project.graphs) {
    const start = graph.kind === 'story' && startOf(graph);
    if (start) return start;
  }
  return null;
}

export interface Blocked {
  ref: GraphRef; exit: string; cond?: TrailStep['cond'];
  seen: { name: string; values: VarValue[]; min?: number; max?: number }[];
}
export interface EndingResult {
  ref: GraphRef; name: string; status: 'found' | 'none' | 'unknown'; route?: Route; blocked?: Blocked[];
}
export interface Exploration {
  status: 'running' | 'done' | 'limit' | 'stopped';
  steps: number; states: number; pending: number;
  endings: EndingResult[];
  visited: ReadonlySet<string>;
  taken: ReadonlySet<string>;
}
export interface Explorer { step(ms: number): Exploration; more(extra: number): void; stop(): Exploration }

function observe(samples: Map<string, Blocked>, step: TrailStep) {
  const { ref, cond, cases, choice } = step;
  function add(exit: string, test?: TrailStep['cond']) {
    const key = output(ref, exit);
    const sample: Blocked = samples.get(key) ?? { ref, exit, cond: test, seen: [] };
    samples.set(key, sample);
    for (const [i, { name, have }] of (test?.clauses ?? (cases ? [cases] : [])).entries()) {
      const item = sample.seen[i] ??= { name, values: [] };
      if (typeof have === 'number') {
        item.min = Math.min(item.min ?? have, have);
        item.max = Math.max(item.max ?? have, have);
      }
      if (item.values.length < 8 && !item.values.includes(have)) item.values.push(have);
    }
  }
  if (cond) add(cond.ok ? 'false' : 'true', cond);
  if (cases) add('*');
  if (choice) for (const o of choice.options) if (!o.visible) add('out:' + o.id, o.cond);
}

// Busca inversa só depois de esgotar a fila. Também cede tempo em grafos grandes.
function* explain(project: Project, endings: EndingResult[], visited: Set<string>, taken: Set<string>, samples: Map<string, Blocked>) {
  const incoming = new Map<string, { ref: GraphRef; exit: string }[]>();
  function link(ref: GraphRef, exit: string, to: GraphRef) {
    const key = refKey(to);
    const list = incoming.get(key) ?? [];
    list.push({ ref, exit });
    incoming.set(key, list);
  }
  for (const graph of project.graphs) {
    const ref = (nodeId: ID) => ({ graphId: graph.id, nodeId });
    for (const edge of graph.edges) {
      if (edge.targetHandle === 'in') link(ref(edge.source), edge.sourceHandle, ref(edge.target));
      yield;
    }
    for (const node of graph.nodes) {
      if (node.type === 'jump' && node.data.target) link(ref(node.id), 'jump', node.data.target as GraphRef);
      yield;
    }
  }
  for (const ending of endings) {
    if (ending.status === 'found') continue;
    const blocked: Blocked[] = [];
    const queue = [refKey(ending.ref)];
    const seen = new Set(queue);
    outer: for (const key of queue) {
      for (const { ref, exit } of incoming.get(key) ?? []) {
        yield;
        const from = refKey(ref);
        if (!visited.has(from)) {
          if (!seen.has(from)) queue.push(from);
          seen.add(from);
        } else if (!taken.has(output(ref, exit)) && exit !== 'jump') {
          const sample = samples.get(output(ref, exit)) ?? samples.get(output(ref, '*'));
          blocked.push({ ref, exit, seen: sample?.seen ?? [], cond: sample?.cond });
          if (blocked.length === 3) break outer;
        }
      }
    }
    ending.blocked = blocked;
    yield;
  }
}

/** Alcançado pelos fios e saltos, sem olhar condições. Fora daqui não há caminho, mesmo sem terminar a busca. */
function wired(project: Project, start: GraphRef): Set<string> {
  const links = new Map<string, GraphRef[]>();
  const link = (from: GraphRef, to: GraphRef) => {
    const list = links.get(refKey(from));
    if (list) list.push(to);
    else links.set(refKey(from), [to]);
  };
  for (const graph of project.graphs) {
    const ref = (nodeId: ID) => ({ graphId: graph.id, nodeId });
    for (const edge of graph.edges) link(ref(edge.source), ref(edge.target));
    for (const node of graph.nodes) if (node.data.target) link(ref(node.id), node.data.target as GraphRef);
  }
  const seen = new Set([refKey(start)]);
  for (const key of seen) for (const to of links.get(key) ?? []) seen.add(refKey(to));
  return seen;
}

interface Path { pick: RoutePick; parent?: Path }
interface Branch { state: RunState; input?: AdvanceInput; path?: Path; continuous: number }

export function exploreRoutes(project: Project, opts: { maxSteps?: number; now?: () => number } = {}): Explorer {
  const now = opts.now ?? (() => performance.now());
  let budget = opts.maxSteps ?? 50000;
  const start = gameStart(project);
  const endings: EndingResult[] = nodesOfType(project, 'end').map(({ graph, node }) => ({
    ref: { graphId: graph.id, nodeId: node.id }, name: String(node.data.name ?? ''), status: 'unknown',
  }));
  const near = start && wired(project, start);
  if (near) for (const e of endings) if (!near.has(refKey(e.ref))) e.status = 'none';
  const byKey = new Map(endings.map(e => [refKey(e.ref), e]));
  const visited = new Set<string>(), taken = new Set<string>(), states = new Set<string>();
  const samples = new Map<string, Blocked>();
  // Alterna os ramos com o mesmo custo para que um contador infinito
  // nao esconda os finais dos irmaos. Avanca de nivel apenas ao esgota-los.
  let level: Branch[] = start ? [{ state: newRunState(project, start), continuous: 0 }] : [];
  let nextLevel: Branch[] = [];
  let head = 0, steps = 0;
  let incomplete = false;
  let status: Exploration['status'] = start ? 'running' : 'stopped';
  const pending = () => level.length - head + nextLevel.length;
  const diagnostics = explain(project, endings, visited, taken, samples);

  function visit({ state, input, path, continuous }: Branch) {
    if (continuous >= DEFAULT_MAX_STEPS) {
      // O jogo interromperia este ramo antes de chegar a outra pausa.
      incomplete = true;
      return;
    }
    const r = advance(project, state, input ?? { kind: 'continue' }, {
      singleStep: true, skipPages: true, trace: true,
      visitNode(ref, _vars, resumed, current) {
        const key = flowKey(project, current, ref, resumed);
        if (states.has(key)) return false;
        states.add(key);
        return true;
      },
    });
    const step = r.trail?.[0];
    if (!step) return;
    const ref = step.ref;
    const key = refKey(ref);
    visited.add(key);
    observe(samples, step);
    if (step.exit) taken.add(output(ref, step.exit));
    const b = r.state.blocker;
    if (b?.kind === 'end') {
      const ending = byKey.get(key)!;
      if (!ending.route) {
        const picks: RoutePick[] = [];
        for (let p = path; p; p = p.parent) picks.push(p.pick);
        ending.route = { start: start!, picks: picks.reverse() };
        ending.status = 'found';
      }
      return;
    }
    // Só escolhas entram no fim da fila. Fluxo automático custa zero escolhas.
    trimHistory(r.state);
    if (b?.kind === 'choice') {
      for (const { id } of b.options) {
        taken.add(output(ref, optionExit(b, id)));
        nextLevel.push({ state: r.state, input: { kind: 'choose', optionId: id },
          continuous: 0, path: { pick: { ref, optionId: id }, parent: path } });
      }
    } else if (b?.kind === 'dialogue' || b?.kind === 'wait') {
      if (b.kind !== 'wait' || b.resume !== 'self') taken.add(output(ref, 'out'));
      level.push({ state: r.state, path, continuous: 0 });
    } else if (!b && r.state.cursor) {
      level.push({ state: r.state, path, continuous: continuous + 1 });
    }
  }

  function snapshot(): Exploration {
    return { status, steps, states: states.size, pending: pending(), visited, taken, endings: endings.map(e => ({ ...e })) };
  }
  return {
    step(ms) {
      const until = now() + ms;
      if (status === 'running') do {
        if (!pending()) {
          if (diagnostics.next().done) {
            if (!incomplete) for (const e of endings) if (!e.route) e.status = 'none';
            status = incomplete ? 'limit' : 'done';
            break;
          }
        } else {
          if (steps >= budget) { status = 'limit'; break; }
          if (head === level.length) {
            level = nextLevel;
            nextLevel = [];
            head = 0;
          }
          const branch = level[head++]!;
          if (head >= 1024 && head * 2 >= level.length) {
            level = level.slice(head);
            head = 0;
          }
          steps++;
          visit(branch);
        }
      } while (now() < until);
      return snapshot();
    },
    more(extra) {
      budget += Math.max(0, extra);
      if (start && status !== 'done') status = 'running';
    },
    stop() {
      if (status !== 'done') status = 'stopped';
      return snapshot();
    },
  };
}

export type RouteBreak = 'start' | 'node' | 'option' | 'hidden' | 'limit' | 'stuck';
export interface FollowResult {
  ok: boolean; before: RunState; after: RunState; events: GameEvent[]; trail: TrailStep[];
  at: GraphRef | null; step?: TrailStep; brokenAt?: number; why?: RouteBreak;
}

export function followRoute(project: Project, route: Route, target?: GraphRef,
  onPause?: (state: RunState, trailAt: number) => boolean): FollowResult {
  const trail: TrailStep[] = [];
  const visits = new Map<string, number>();
  const pauses = new Set<string>();
  let state = newRunState(project, route.start);
  let input: AdvanceInput = { kind: 'continue' };
  let index = 0, continuous = 0;
  let last: FollowResult = { ok: false, before: state, after: state, events: [], trail, at: null };
  /** opcao escondida numa passagem automatica: so e defeito se a escolha nao voltar a aparecer */
  let passed: { index: number; result: FollowResult } | undefined;
  const fail = (why: RouteBreak): FollowResult => {
    if (passed?.index === index) return passed.result;
    if (!onPause && last.step && trail.at(-1) === last.step) trail.pop();
    return { ...last, ok: false, why, brokenAt: index };
  };
  if (findNode(project, route.start)?.node.type !== 'start') return fail('start');

  for (let remaining = 100000; remaining > 0; remaining--) {
    const pick = route.picks[index];
    let cursor: GraphRef | undefined;
    const canStop = !pick && target && (route[targetStep] === undefined || route[targetStep] === trail.length + 1);
    // Uma execução por vez para parar inclusive em opções que agora caem no fallback.
    let before: RunState = state;
    const r = advance(project, state, input, {
      trace: true, singleStep: true, skipPages: true,
      visitNode(ref, _vars, _resumed, current) {
        cursor = ref;
        before = { ...state, cursor: current.cursor, blocker: null };
        if (current.fronts) before.fronts = current.fronts;
        else delete before.fronts;
        return !canStop || !same(ref, target);
      },
    });
    const at: GraphRef | null = cursor ?? null;
    if (!at) return fail(pick && !findNode(project, pick.ref) ? 'node' : 'stuck');
    if (++continuous > DEFAULT_MAX_STEPS) return fail('limit');
    if (canStop && same(at, target)) {
      if (!findNode(project, target)) return fail('node');
      const result = runTargetOnly(project, r.state, target);
      const delay = result.after.blocker;
      if ((onPause || route[targetStep]) && delay?.kind === 'wait' && delay.resume === 'self') {
        const resumed = advance(project, result.after, { kind: 'continue' }, { trace: true, stopAt: target });
        return { ok: true, before: r.state, after: resumed.state, events: resumed.events, step: resumed.trail?.[0], at, trail };
      }
      return { ok: true, before: r.state, ...result, at, trail };
    }
    const step = r.trail?.[0];
    if (!step) return fail('node');
    state = r.state;
    trimHistory(state);
    delete state.route;
    last = { ok: true, before, after: state, events: r.events, trail, step, at };
    const b = state.blocker;
    if (b) {
      continuous = 0;
      const key = flowKey(project, state);
      if (pauses.has(key)) return fail('stuck');
      pauses.add(key);
    }
    input = { kind: 'continue' };
    if (step.choice) {
      const key = refKey(step.ref);
      step.choice.visit = (visits.get(key) ?? 0) + 1;
      if (step.exit !== 'fallback') visits.set(key, step.choice.visit); // passar direto nao conta como visita
      if (pick && same(at, pick.ref)) {
        const option = step.choice.options.find(o => o.id === pick.optionId);
        if (!option) return fail('option');
        if (!option.visible) {
          if (b?.kind === 'choice') return fail('hidden');
          if (passed?.index !== index) passed = { index, result: { ...last, trail: trail.slice(), ok: false, why: 'hidden', brokenAt: index } };
        }
      }
    }
    if (b?.kind === 'error') {
      const missing = (pick && !findNode(project, pick.ref)) || (!pick && target && !findNode(project, target));
      return fail(missing ? 'node' : 'stuck');
    }
    if (b && !pick && !target && !(onPause && b.kind === 'wait' && b.resume === 'self')) return last;
    if (b?.kind === 'choice') {
      if (!pick || !same(at, pick.ref)) return fail('node');
      step.choice!.chosen = pick.optionId;
      step.exit = optionExit(b, pick.optionId);
      input = { kind: 'choose', optionId: pick.optionId };
      pauses.clear();
      index++;
    } else if (b?.kind === 'end' || b?.kind === 'screen') {
      return fail('node');
    } else if (b?.kind === 'wait' && b.resume === 'self') {
      continue;
    } else if (b) step.exit = 'out';
    trail.push(step);
    if (b && onPause && !onPause(state, trail.length)) return { ...last, ok: false, why: 'limit', brokenAt: index };
  }
  return fail('limit');
}
