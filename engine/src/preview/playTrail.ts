// Trilha do play da previa (etapa 15): junta o que cada avanco executou numa lista so, com visitas numeradas.

import type { RoutePick } from '../core/routes';
import { optionExit, pickAt, type ChoicePicks, type TrailStep } from '../core/trail';
import { refKey, type AdvanceInput, type Blocker, type GraphRef } from '../core/types';

/** o jogador escolheu (ou vai escolher) aqui; sem opcao visivel a historia passa direto e nao conta como visita */
const asks = (s: TrailStep) => !!s.choice && s.exit !== 'fallback';
const visitsOf = (trail: TrailStep[], key: string) => trail.filter((s) => asks(s) && refKey(s.ref) === key);

/** visita da escolha que esta na tela */
export function openVisit(trail: TrailStep[], ref: GraphRef): number {
  const seen = visitsOf(trail, refKey(ref));
  const last = seen.at(-1)?.choice;
  return last && last.chosen === null ? last.visit : seen.length + 1;
}

/** as escolhas ja tomadas, para refazer o caminho */
export const picksOf = (trail: TrailStep[]): RoutePick[] =>
  trail.flatMap((s) => (asks(s) && s.choice!.chosen !== null ? [{ ref: s.ref, optionId: s.choice!.chosen }] : []));

/** o passo como estava antes da decisao */
export const reopen = (s: TrailStep): TrailStep => ({ ...s, exit: null, ...(s.choice && { choice: { ...s.choice, chosen: null } }) });

/** `next` = passos do avanco feito com `input`; `from` e `to` = bloqueante de antes e de depois. O ultimo passo antigo ganha a saida que tomou. */
export function joinTrail(old: TrailStep[], next: TrailStep[], input: AdvanceInput, from: Blocker | null = null, to: Blocker | null = null): TrailStep[] {
  const out = old.slice();
  const last = out.at(-1);
  if (last && last.exit === null && !last.jumpTo) {
    const leave = (patch: Partial<TrailStep>) => { out[out.length - 1] = { ...last, ...patch }; };
    const onward = next[0]?.ref;
    if (from?.kind === 'wait' && from.resume === 'self') out.pop(); // atraso antes da fala: o mesmo node executa de novo, e e um passo so
    else if (from?.kind === 'screen' && from.screen === 'mainMenu' && to?.kind === 'screen' && to.buttonId !== undefined)
      leave({ exit: optionExit(from, to.buttonId) });
    else if (!onward && from?.ref && to?.ref && refKey(from.ref) === refKey(to.ref)) return out; // creditos: so virou a pagina
    else if (input.kind === 'choose') leave({ exit: `out:${input.optionId}`, ...(last.choice && { choice: { ...last.choice, chosen: input.optionId } }) });
    else if (input.kind === 'screen') leave({ exit: from?.kind === 'screen' ? optionExit(from, input.result) : input.result });
    else if (onward && ['end', 'jump', 'newGame'].includes(last.type)) leave({ jumpTo: onward });
    else if (onward) leave({ exit: last.cond ? String(last.cond.ok) : last.cases ? (last.cases.hit === null ? 'default' : `out:${last.cases.hit}`) : 'out' });
  }
  for (const s of next) out.push(asks(s) ? { ...s, choice: { ...s.choice!, visit: visitsOf(out, refKey(s.ref)).length + 1 } } : s);
  return out;
}

/** Preferencias com esta opcao nesta visita. As visitas de antes ficam como foram; as de depois repetem a nova. */
export function withPick(picks: ChoicePicks, trail: TrailStep[], key: string, visit: number, optionId: string): ChoicePicks {
  const before = visitsOf(trail, key).slice(0, visit - 1).map((s) => s.choice!.chosen ?? '');
  while (before.length < visit - 1) before.push(pickAt(picks, key, before.length + 1) ?? '');
  return { ...picks, [key]: [...before, optionId] };
}
