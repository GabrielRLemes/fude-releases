// O React Flow compara cada node e cada fio por identidade: objeto novo = medir e desenhar de novo.
// A cada edicao o grafo refaz a lista toda; aqui quem nao mudou continua com o objeto de antes.

type Item = { id: string; data?: Record<string, unknown> };

const samePoints = (a: unknown, b: unknown) =>
  Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((p, i) => p.x === b[i].x && p.y === b[i].y);

const sameValues = (a: Record<string, unknown>, b: Record<string, unknown>) => {
  const keys = Object.keys(b);
  return keys.length === Object.keys(a).length && keys.every((k) => Object.is(a[k], b[k]) || (k === 'points' && samePoints(a[k], b[k])));
};

/** cada campo que a lista nova define e igual ao de antes (o de antes pode ter a mais: medida, arrasto) */
function same(old: Item, next: Item): boolean {
  const a = old as unknown as Record<string, unknown>;
  const b = next as unknown as Record<string, unknown>;
  return Object.keys(b).every((k) => {
    if (Object.is(a[k], b[k])) return true;
    if (k === 'data') return sameValues(old.data ?? {}, next.data ?? {});
    if (k === 'position') {
      const p = a[k] as { x: number; y: number } | undefined;
      const q = b[k] as { x: number; y: number };
      return !!p && p.x === q.x && p.y === q.y;
    }
    return false;
  });
}

/** `next`, trocando pelo objeto de `prev` quem nao mudou; nada mudou = o proprio `prev` */
export function reuse<T extends Item>(prev: T[], next: T[], changed: (old: T, now: T) => T = (_, now) => now): T[] {
  const before = new Map(prev.map((x) => [x.id, x]));
  let equal = prev.length === next.length;
  const out = next.map((n, i) => {
    const old = before.get(n.id);
    const r = !old ? n : same(old, n) ? old : changed(old, n);
    if (r !== prev[i]) equal = false;
    return r;
  });
  return equal ? prev : out;
}
