// "Estado no node X" para o preview (R1.5 + R2.1). Sempre simulado: nunca toca saves/perfil.
// A restauracao por snapshot do historico (com editVersion) fica no editor; aqui so replay e modo isolado.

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
  message?: string;
}

export interface ReplayOptions {
  /** escolhas preferidas por refKey da choice (historico do preview) */
  preferredChoices?: Record<string, string>;
  /** maximo de nodes visitados na busca (padrao 2000) */
  budget?: number;
}

/** Executa so o alvo a partir de um estado parado imediatamente antes dele. */
export function runTargetOnly(project: Project, before: RunState, target: GraphRef): { after: RunState; events: GameEvent[] } {
  const r = advance(project, { ...before, blocker: null, cursor: target }, { kind: 'continue' }, { stopAt: target, maxSteps: 1 });
  return { after: r.state, events: r.events };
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
  const isolated = (message: string): ReplayResult => {
    const before = newRunState(project, target);
    const { after, events } = runTargetOnly(project, before, target);
    return { mode: 'isolated', before, after, events, message };
  };
  if (!findNode(project, target)) return isolated('Node não encontrado.');

  const origin = replayOrigin(project, target);
  if (!origin) return isolated('Sem node Início: mostrando o node isolado.');

  let budget = opts.budget ?? 2000;
  const prefs = opts.preferredChoices ?? {};

  const dfs = (state: RunState, input: AdvanceInput, depth: number): ReplayResult | null => {
    if (budget <= 0 || depth > 500) return null;
    const r = advance(project, state, input, { stopAt: target, maxSteps: Math.min(DEFAULT_MAX_STEPS, budget) });
    budget -= Math.max(1, r.steps);
    if (r.stopped && r.beforeTarget) {
      const { after, events } = runTargetOnly(project, r.beforeTarget, target);
      return { mode: 'replay', before: r.beforeTarget, after, events };
    }
    const b = r.state.blocker;
    if (!b) return null;
    switch (b.kind) {
      case 'dialogue':
      case 'wait':
        // As páginas seguintes não executam nodes nem alteram variáveis. Não consomem a profundidade da busca.
        if (b.kind === 'wait' && b.card?.page) {
          const graph = graphById(project, b.ref.graphId);
          const cursor = graph && nextOf(graph, b.ref.nodeId, 'out');
          return cursor ? dfs({ ...r.state, blocker: null, cursor }, { kind: 'continue' }, depth + 1) : null;
        }
        return dfs(r.state, { kind: 'continue' }, depth + 1);
      case 'choice': {
        // R2.1: a preferencia do historico so vale se a opcao estiver visivel agora (b.options ja filtra)
        const pref = prefs[refKey(b.ref)];
        const ordered = [...b.options].sort((a, c) => (a.id === pref ? -1 : c.id === pref ? 1 : 0));
        for (const o of ordered) {
          const res = dfs(r.state, { kind: 'choose', optionId: o.id }, depth + 1);
          if (res) return res;
        }
        return null;
      }
      default:
        return null;
    }
  };

  const res = dfs(newRunState(project, origin), { kind: 'continue' }, 0);
  return res ?? isolated('Nenhum caminho válido desde o Início até este node: mostrando o node isolado.');
}
