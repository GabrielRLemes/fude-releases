// Recursos em teste ("labs"): paineis que o diretor liga em Exibir › Recursos em teste.
// Cada lab mora na propria pasta (labs/<nome>/) e se registra sozinho em labs/<nome>/lab.ts.
// Remover um lab = apagar a pasta e a linha dele em labs/index.ts. Layouts salvos com ele se limpam sozinhos.
// Este arquivo nao importa nada do editor (model/prefs importam daqui: sem ciclo).

import type { ComponentType, ReactNode } from 'react';

export type LabId = `lab:${string}`;

export interface LabPanel {
  id: LabId;
  label: string;
  /** frase curta para o menu Exibir */
  hint: string;
  icon: ComponentType<{ size?: number | string; className?: string; 'aria-hidden'?: boolean }>;
  /** o painel (carregado sob demanda) */
  render: () => ReactNode;
}

const labs = new Map<LabId, LabPanel>();

export function registerLab(lab: LabPanel) {
  labs.set(lab.id, lab);
}
export const isLabId = (x: unknown): x is LabId => typeof x === 'string' && x.startsWith('lab:');
export const labById = (id: string): LabPanel | undefined => labs.get(id as LabId);
export const allLabs = (): LabPanel[] => [...labs.values()];
