// Sessao da previa fora do componente (etapa 5): destacar/devolver a previa para outra janela remonta a vista,
// mas o jogo simulado, o historico, as escolhas e a velocidade continuam. Nunca salvo em disco.

import { create } from 'zustand';
import type { RunState, ScreenEffect } from '../core/types';

export interface Snap {
  state: RunState;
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
  /** escolhas preferidas por refKey da escolha */
  prefs: Record<string, string>;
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
  prefs: {} as Record<string, string>,
  seenEdit: null,
  seenSel: null,
});

export const usePreviewSession = create<PreviewSession>((set) => ({
  ...fresh(),
  cps: 40,
  projectId: null,
  set: (p) => set(p),
  reset: (projectId) => set({ ...fresh(), projectId }),
}));
