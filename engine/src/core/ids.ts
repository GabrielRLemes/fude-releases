/** Gera um id curto e unico (estavel depois de criado; nunca reaproveitado). */
export function newId(prefix = ''): string {
  const raw = globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  return prefix ? `${prefix}_${raw}` : raw;
}
