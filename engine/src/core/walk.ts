import { choicePosition, followOption, type ChoicePicks } from './trail';
import { findNode, graphById, startOf } from './graph';
import { advance, DEFAULT_MAX_STEPS, frameOf, newRunState } from './interpreter';
import { refKey, type AdvanceInput, type Frame, type GameEvent, type GraphRef, type Project, type RunState } from './types';

export type ShotKind = 'dialogue' | 'choice' | 'wait' | 'screen' | 'end' | 'jump' | 'error' | 'stuck' | 'limit';
export interface Shot {
  index: number;
  ref: GraphRef | null;
  kind: ShotKind;
  frame: Frame;
  speakerName: string | null;
  text: string;
  speed: number;
  sceneName: string | null;
  events: GameEvent[];
  steps: { ref: GraphRef; type: string; visit: number; exit?: string | null }[];
  options?: { id: string; text: string }[];
  visit?: number;
  chosen?: string;
  seconds?: number;
  jumpTo?: GraphRef;
  message?: string;
}
export interface Walk { graphId: string; shots: Shot[]; unreached: GraphRef[] }

export function trimHistory(state: RunState) {
  state.log = [];
  state.seenInRun = [];
}

export function walkChapter(project: Project, graphId: string,
  opts: { choices?: ChoicePicks; limit?: number; maxSteps?: number } = {}): Walk {
  const graph = graphById(project, graphId);
  const start = graph && startOf(graph);
  const shots: Shot[] = [];
  const counts = new Map<string, number>();
  let steps: Shot['steps'] = [];
  const reached = new Set<string>();
  const visits: Record<string, number> = {};
  let position = choicePosition(opts.choices, visits);
  const visited = new Set<string>();
  /** opcoes ja seguidas, por escolha; cada uma nova conta como avanco */
  const taken = new Map<string, Set<string>>();
  let fresh = 0;
  const limit = Number.isFinite(opts.limit) ? Math.floor(opts.limit!) : 400;
  let remaining = Number.isFinite(opts.maxSteps) ? Math.floor(opts.maxSteps!) : DEFAULT_MAX_STEPS;
  let state = newRunState(project, start ?? null);
  let input: AdvanceInput = { kind: 'continue' };

  function add(kind: ShotKind, ref: GraphRef | null, events: GameEvent[], extra: Partial<Shot> = {}) {
    // O spread descarta motion, que nao e enumeravel.
    shots.push({ index: shots.length, kind, ref, events, steps, frame: { ...frameOf(state) },
      sceneName: state.sceneName, speakerName: null, text: '', speed: 1, ...extra });
  }

  while (start) {
    if (shots.length >= limit) {
      steps = [];
      add('limit', null, [], { message: 'Limite de quadros atingido.' });
      break;
    }
    const result = advance(project, state, input, { trace: true, stopBeforeLeavingGraph: graphId, stopOnError: true, maxSteps: remaining });
    const resumed = state.blocker?.kind === 'wait' && state.blocker.resume === 'self';
    steps = result.trail!.map(({ ref, type, exit }, i) => {
      const key = refKey(ref);
      const visit = (counts.get(key) ?? 0) + (resumed && !i ? 0 : 1);
      counts.set(key, visit);
      return { ref, type, visit, exit };
    });
    state = result.state;
    trimHistory(state);
    remaining -= result.steps;
    const { events, leftTo } = result;
    const b = state.blocker;
    if (result.stepLimitReached) {
      // O limite global da caminhada nao e um erro de roteiro no palco.
      state.blocker = null;
      add('limit', state.cursor, events.slice(0, -1), { message: 'Limite de passos atingido.' });
      break;
    }
    if (leftTo) {
      add('jump', result.path.at(-1) ?? null, events, { jumpTo: leftTo });
      break;
    }
    const card = b?.kind === 'wait' || b?.kind === 'end' ? b.card : undefined;
    const text = card ? [card.kicker, card.title, card.subtitle, card.text].filter(Boolean).join(' · ') : '';
    if (!b || b.kind === 'end' || b.kind === 'screen') {
      add(b?.kind ?? 'end', b?.ref ?? null, events, { text });
      break;
    }
    if (b.kind === 'error') {
      const stuck = b.ref && findNode(project, b.ref)?.node.type === 'choice';
      add(stuck ? 'stuck' : 'error', b.ref, events, { message: b.message });
      break;
    }
    const key = JSON.stringify([refKey(b.ref), b.kind, b.kind === 'wait' && b.resume, card?.page?.index, state.vars, position, fresh]);
    if (visited.has(key)) {
      add('stuck', b.ref, events, { message: 'O caminho voltou ao mesmo ponto sem alterar as variáveis.' });
      break;
    }
    visited.add(key);
    input = { kind: 'continue' };
    if (b.kind === 'choice') {
      const id = refKey(b.ref);
      const visit = visits[id] = (visits[id] ?? 0) + 1;
      position = choicePosition(opts.choices, visits);
      const seen = taken.get(id) ?? new Set<string>();
      taken.set(id, seen);
      const chosen = followOption(opts.choices, id, visit, b.options.map(o => o.id), seen)!;
      if (!seen.has(chosen)) fresh++;
      seen.add(chosen);
      add('choice', b.ref, events, { options: b.options, chosen, visit });
      input = { kind: 'choose', optionId: chosen };
    } else if (b.kind === 'wait') {
      add('wait', b.ref, events, { seconds: b.seconds, text });
    } else {
      reached.add(b.ref.nodeId);
      add('dialogue', b.ref, events, { text: b.text, speed: b.speed, speakerName: b.speakerName });
    }
  }

  const unreached = (graph?.nodes ?? []).filter(n => n.type === 'dialogue' && !reached.has(n.id))
    .map(n => ({ graphId, nodeId: n.id }));
  return { graphId, shots, unreached };
}
