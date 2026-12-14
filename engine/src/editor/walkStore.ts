// Caminhada do capitulo para o storyboard e a linha do tempo (etapa 5).
// As escolhas seguidas ficam aqui (memoria da sessao), nunca no projeto.

import { useMemo } from 'react';
import { create } from 'zustand';
import { walkChapter, type Walk } from '../core/walk';
import { useEditor } from './store';

interface WalkChoices {
  projectId: string | null;
  /** refKey da escolha -> opcao seguida */
  choices: Record<string, string>;
  choose(key: string, optionId: string): void;
}

export const useWalkChoices = create<WalkChoices>((set) => ({
  projectId: null,
  choices: {},
  choose: (key, optionId) => set((s) => ({ choices: { ...s.choices, [key]: optionId } })),
}));

/** caminhada memoizada por projeto + versao da edicao + capitulo + escolhas */
export function useWalk(graphId: string | null | undefined): Walk | null {
  const project = useEditor((s) => s.project);
  const editVersion = useEditor((s) => s.editVersion);
  const choices = useWalkChoices((s) => s.choices);
  const projectId = project?.meta.projectId ?? null;
  // projeto trocado: escolhas da sessao anterior nao valem
  if (useWalkChoices.getState().projectId !== projectId) useWalkChoices.setState({ projectId, choices: {} });
  return useMemo(
    () => (project && graphId && project.graphs.some((g) => g.id === graphId) ? walkChapter(project, graphId, { choices }) : null),
    // project muda a cada edicao; editVersion deixa a intencao explicita
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projectId, editVersion, graphId, choices, project],
  );
}

/** primeiro shot do node selecionado (para destacar o cartao / a agulha) */
export function shotIndexOf(walk: Walk | null, ref: { graphId: string; nodeId: string } | null): number {
  if (!walk || !ref) return -1;
  return walk.shots.findIndex((s) => s.ref && s.ref.graphId === ref.graphId && s.ref.nodeId === ref.nodeId);
}
