// Sessao da previa fora do componente (etapa 5): destacar/devolver a previa para outra janela remonta a vista,
// mas o jogo simulado, o historico, as escolhas e a velocidade continuam. Nunca salvo em disco.

import { create } from 'zustand';
import type { FollowResult } from '../core/routes';
import type { ReplayResult } from '../core/replay';
import type { ChoicePicks, TrailStep } from '../core/trail';
import type { GraphRef, RunState, ScreenEffect } from '../core/types';

export interface Snap {
  state: RunState;
  editVersion: number;
  trail: Trail;
}

/** como a previa chegou ao quadro que mostra (etapa 15) */
export interface Trail {
  from: 'replay' | 'isolated' | 'play' | 'route';
  steps: TrailStep[];
  /** por que nao ha caminho; no play, o comeco foi isolado */
  why?: ReplayResult['why'];
  /** node pedido */
  target: GraphRef;
  /** veio de um caminho que atravessa capitulos: trocar uma opcao refaz dali, e nao do Inicio do capitulo */
  start?: GraphRef;
  /** estado parado em cada escolha deste mesmo caminho, para tomar outra opcao dali */
  moments: { step: number; state: RunState }[];
  /** de que projeto e versao: o painel Caminho continua aberto sem a previa */
  projectId: string;
  editVersion: number;
}

interface PreviewSession {
  run: RunState | null;
  /** node que `run` mostra (refKey); null no play e enquanto a previa ainda esta no node anterior */
  shown: string | null;
  animKey: number;
  effects: ScreenEffect[];
  effectsKey: number;
  message: string;
  playing: boolean;
  cps: number;
  /** pilha do "voltar" (mutavel, como o antigo useRef) */
  history: Snap[];
  /** estado salvo por refKey do bloqueante no play atual (R2.1) */
  snapshots: Map<string, Snap>;
  /** escolhas preferidas por refKey da escolha, uma por visita */
  prefs: ChoicePicks;
  trail: Trail | null;
  /** painel Caminho: trocar a opcao tomada neste passo; a previa refaz dali */
  redo: { trail: Trail; step: number; optionId: string } | null;
  /** painel Finais: mostrar o fim deste caminho exato */
  travel: { result: FollowResult; start: GraphRef; message: string; playing: boolean; projectId: string; editVersion: number } | null;
  /** o que a sessao ja processou: remontar a vista nao pode refazer selecao/edicao */
  seenEdit: number | null;
  seenSel: string | null;
  projectId: string | null;
  set: (p: Partial<Omit<PreviewSession, 'set' | 'reset'>>) => void;
  /** projeto novo: sessao do zero (mantem a velocidade escolhida) */
  reset: (projectId: string | null) => void;
}

const fresh = () => ({
  run: null,
  shown: null,
  animKey: 0,
  effects: [] as ScreenEffect[],
  effectsKey: 0,
  message: 'Selecione um node para ver a cena.',
  playing: false,
  history: [] as Snap[],
  snapshots: new Map<string, Snap>(),
  prefs: {} as ChoicePicks,
  trail: null,
  redo: null,
  travel: null,
  seenEdit: null,
  seenSel: null,
});

export const usePreviewSession = create<PreviewSession>((set) => ({
  ...fresh(),
  cps: 40,
  projectId: null,
  set: (p) => set(p.run === null ? { message: '', ...p } : p),
  reset: (projectId) => set({ ...fresh(), projectId }),
}));
