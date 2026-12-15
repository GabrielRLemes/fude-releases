// "Estado no node X" para o preview (R1.5 + R2.1). Sempre simulado: nunca toca saves/perfil.
// A restauracao por snapshot do historico (com editVersion) fica no editor; aqui so replay e modo isolado.

import { choicePosition, pickAt, type ChoicePicks, type TrailStep } from './trail';
import { advance, DEFAULT_MAX_STEPS, newRunState } from './interpreter';
import { findNode, graphById, nextOf, startOf } from './graph';
import type { AdvanceInput, GameEvent, GraphRef, Project, RunState } from './types';
import { refKey } from './types';

export interface ReplayResult {
  mode: 'replay' | 'isolated';
  /** estado antes de executar o alvo (desenhar sem animacao) */
  before: RunState;
  /** estado apos executar o alvo (animar a transicao before -> after) */
  after: RunState;
  /** eventos emitidos pelo proprio alvo (efeitos de tela, audio...) */
  events: GameEvent[];
  trail: TrailStep[];
  /** o proprio alvo: o que ele avaliou ou mudou */
  step?: TrailStep;
  why?: 'missing' | 'noStart' | 'unreachable' | 'budget' | 'depth';
  message?: string;
}

export interface ReplayOptions {
  /** escolhas preferidas por refKey da choice (historico do preview) */
  preferredChoices?: ChoicePicks;
  /** maximo de nodes visitados na busca (padrao 2000) */
  budget?: number;
}

/** Executa so o alvo a partir de um estado parado imediatamente antes dele. */
export function runTargetOnly(project: Project, before: RunState, target: GraphRef): { after: RunState; events: GameEvent[]; step?: TrailStep } {
  const r = advance(project, { ...before, blocker: null, cursor: target }, { kind: 'continue' }, { stopAt: target, maxSteps: 1, trace: true });
  return { after: r.state, events: r.events, step: r.trail?.[0] };
}

/** Ponto de partida do replay: Inicio do grafo do alvo, ou o primeiro Inicio de historia do projeto. */
function replayOrigin(project: Project, target: GraphRef): GraphRef | null {
  const g = graphById(project, target.graphId);
  const own = g ? startOf(g) : null;
  if (own) return own;
  for (const sg of project.graphs) {
    if (sg.kind !== 'story') continue;
    const s = startOf(sg);
    if (s) return s;
  }
  return null;
}

export function stateAtNode(project: Project, target: GraphRef, opts: ReplayOptions = {}): ReplayResult {
  const isolated = (why: ReplayResult['why'], message: string): ReplayResult => {
    const before = newRunState(project, target);
    return { mode: 'isolated', why, trail: [], before, ...runTargetOnly(project, before, target), message };
  };
  if (!findNode(project, target)) return isolated('missing', 'Node não encontrado.');

  const origin = replayOrigin(project, target);
  if (!origin) return isolated('noStart', 'Sem node Início: mostrando o node isolado.');

  let budget = opts.budget ?? 2000;
  const prefs = opts.preferredChoices;
  const seen = new Set<string>();
  const trail: TrailStep[] = [];
  let cutoff: 'depth' | 'budget' | undefined;

  const dfs = (state: RunState, input: AdvanceInput, depth: number, visits: Record<string, number>): ReplayResult | null => {
    if (depth > 500) {
      cutoff ??= 'depth';
      return null;
    }
    const position = choicePosition(prefs, visits);
    const r = advance(project, state, input, {
      stopAt: target, maxSteps: Math.min(DEFAULT_MAX_STEPS, budget), trace: true,
      visitNode(ref, vars, resumed) {
        const key = JSON.stringify([ref.graphId, ref.nodeId, resumed, vars, position]);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      },
    });
    budget -= r.steps;
    if (r.stepLimitReached) {
      cutoff = 'budget';
      return null;
    }
    const batch = r.trail!;
    if (r.stopped && r.beforeTarget) {
      batch.pop(); // alvo executado nesta chamada, mas fora do caminho ate ele
      trail.push(...batch);
      return { mode: 'replay', before: r.beforeTarget, ...runTargetOnly(project, r.beforeTarget, target), trail };
    }
    const b = r.state.blocker;
    if (!b) return null;
    trail.push(...batch);
    const last = trail.at(-1)!;
    switch (b.kind) {
      case 'dialogue':
      case 'wait':
        if (b.kind === 'wait' && b.resume === 'self') trail.pop(); // a fala entra quando o atraso termina
        else last.exit = 'out';
        // As páginas seguintes não executam nodes nem alteram variáveis. Não consomem a profundidade da busca.
        if (b.kind === 'wait' && b.card?.page) {
          const graph = graphById(project, b.ref.graphId);
          const cursor = graph && nextOf(graph, b.ref.nodeId, 'out');
          return cursor ? dfs({ ...r.state, blocker: null, cursor }, { kind: 'continue' }, depth + 1, visits) : null;
        }
        return dfs(r.state, { kind: 'continue' }, depth + 1, visits);
      case 'choice': {
        // R2.1: a preferencia do historico so vale se a opcao estiver visivel agora (b.options ja filtra)
        const key = refKey(b.ref);
        const visit = (visits[key] ?? 0) + 1;
        const pref = pickAt(prefs, key, visit);
        const ordered = [...b.options].sort((a, c) => Number(c.id === pref) - Number(a.id === pref));
        const nextVisits = { ...visits, [key]: visit };
        const checkpoint = trail.length;
        for (const o of ordered) {
          last.choice!.visit = visit;
          last.choice!.chosen = o.id;
          last.exit = `out:${o.id}`;
          const res = dfs(r.state, { kind: 'choose', optionId: o.id }, depth + 1, nextVisits);
          if (res) return res;
          trail.length = checkpoint;
          if (budget <= 0 && cutoff === 'budget') break;
        }
        return null;
      }
      default:
        return null;
    }
  };

  const res = dfs(newRunState(project, origin), { kind: 'continue' }, 0, {});
  if (res) return res;
  if (cutoff) return isolated(cutoff, `Parei de procurar no limite de ${cutoff === 'depth' ? 'profundidade' : 'passos'}. Mostrando o node isolado.`);
  return isolated('unreachable', 'Não existe caminho desde o Início com as variáveis iniciais. Mostrando o node isolado.');
}
