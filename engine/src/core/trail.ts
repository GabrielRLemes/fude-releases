import type { Blocker, GraphRef, ID, VarValue } from './types';

export interface ClauseTrace { varId: ID; name: string; op: string; want: VarValue; have: VarValue; ok: boolean }
export interface TrailStep {
  ref: GraphRef; type: string;
  exit: string | null;                       // handle de saída tomado; null = parou aqui ou alvo
  jumpTo?: GraphRef;                         // quando a saída não é fio (jump, novo jogo)
  changes?: { varId: ID; name: string; from: VarValue; to: VarValue }[];
  cond?: { mode: 'all' | 'any'; clauses: ClauseTrace[]; ok: boolean };   // condition
  cases?: { varId: ID; name: string; have: VarValue; hit: string | null };       // switch
  choice?: { visit: number; chosen: string | null; options: { id: string; text: string; visible: boolean; cond?: TrailStep['cond'] }[] };
}

/** Saída de uma opção já validada pelo jogo ou enumerada pelo explorador. */
export function optionExit(b: Extract<Blocker, { kind: 'choice' | 'screen' }>, id: string) {
  return b.kind === 'choice' || b.screen === 'mainMenu' ? 'out:' + id : id;
}

export type ChoicePicks = Record<string, string | string[]>;
export function pickAt(picks: ChoicePicks | undefined, key: string, visit: number): string | undefined {
  const pick = picks?.[key];
  return Array.isArray(pick) ? pick[Math.min(visit, pick.length) - 1] : pick;
}

/**
 * Opcao a seguir sozinho: a pedida para esta visita; depois da lista, a primeira ainda nao tomada neste caminho.
 * Assim um menu de conversa que volta a si mesmo passa por todas as opcoes em vez de girar na primeira.
 */
export function followOption(picks: ChoicePicks | undefined, key: string, visit: number, options: string[], taken: ReadonlySet<string>): string | undefined {
  const pick = picks?.[key];
  const asked = Array.isArray(pick) ? pick[visit - 1] : pick;
  if (asked !== undefined && options.includes(asked)) return asked;
  return options.find(o => !taken.has(o)) ?? options.find(o => o === pickAt(picks, key, visit)) ?? options[0];
}

/** So preferencias ainda nao consumidas distinguem dois estados da busca. */
export function choicePosition(picks: ChoicePicks | undefined, visits: Record<string, number>): string {
  if (!picks) return '';
  let position = '';
  for (const key in picks) {
    const list = picks[key];
    if (Array.isArray(list)) position += Math.min(visits[key] ?? 0, list.length) + ',';
  }
  return position;
}
