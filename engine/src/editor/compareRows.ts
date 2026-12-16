// O que o painel Comparar mostra, na ordem (etapa 21). Puro: recolhe o que e igual e acha as paradas de "Proxima diferenca".

import type { Aspect, Comparison, Split } from '../core/compare';

/** stop = "Proxima diferenca" para aqui */
export type Item = { key: string; stop?: boolean } & (
  | { kind: 'split'; split: Split }
  | { kind: 'join'; split: Split }
  /** mesmo node nas duas */
  | { kind: 'row'; row: number; starts: Aspect[]; ends: Aspect[] }
  /** nodes que so uma das rotas tem: indices em shots */
  | { kind: 'apart'; a: number[]; b: number[] }
  /** trecho sem novidade; `still` = diferencas de antes que continuam nele; `hidden` = ha outras, fora do filtro */
  | { kind: 'run'; from: number; to: number; still: Aspect[]; hidden: boolean });

export function itemsOf({ rows, splits }: Comparison, only?: readonly Aspect[]): Item[] {
  const pass = (list: Aspect[]) => (only ? list.filter((x) => only.includes(x)) : list);
  const items: Item[] = [];
  const at = new Map<number, Split[]>();
  const joins = new Map<number, Split[]>();
  const put = (m: Map<number, Split[]>, k: number, s: Split) => void (m.get(k)?.push(s) ?? m.set(k, [s]));
  for (const s of splits) {
    put(at, s.row, s);
    if (s.joins !== undefined) put(joins, s.joins, s);
  }
  let run = -1;
  const close = (end: number) => {
    if (run < 0) return;
    // um quadro so ocupa quase o mesmo que o aviso de que ele e igual
    if (end === run) items.push({ kind: 'row', key: `r${run}`, row: run, starts: [], ends: [] });
    else items.push({ kind: 'run', key: `n${run}`, from: run, to: end, still: pass(rows[end]!.now), hidden: !!only && rows.slice(run, end + 1).some((r) => r.now.length > pass(r.now).length) });
    run = -1;
  };
  for (let i = 0; i <= rows.length; i++) {
    const marks = [...(at.get(i) ?? []).map((split) => ({ kind: 'split' as const, split })), ...(joins.get(i) ?? []).map((split) => ({ kind: 'join' as const, split }))];
    if (marks.length) close(i - 1);
    for (const m of marks) items.push({ ...m, key: `${m.kind[0]}${i}.${items.length}`, ...(m.kind === 'split' && { stop: true }) });
    const row = rows[i];
    if (!row) break;
    if (row.a === undefined || row.b === undefined) {
      close(i - 1);
      const tail = items.at(-1);
      const apart = tail?.kind === 'apart' ? tail : { kind: 'apart' as const, key: `x${i}`, a: [], b: [], stop: tail?.kind !== 'split' };
      if (apart !== tail) items.push(apart);
      if (row.a !== undefined) apart.a.push(row.a);
      if (row.b !== undefined) apart.b.push(row.b);
      continue;
    }
    const starts = pass(row.starts), ends = pass(row.ends);
    // a linha que decide a separacao fica a vista: e a escolha
    if (starts.length || ends.length || at.has(i + 1)) {
      close(i - 1);
      items.push({ kind: 'row', key: `r${i}`, row: i, starts, ends, ...((starts.length || ends.length) && !joins.has(i) && { stop: true }) });
    } else if (run < 0) run = i;
  }
  close(rows.length - 1);
  return items;
}
