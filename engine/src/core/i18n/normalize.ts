import type { Project } from '../types';

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Conserta `languages` vindo de um projeto editado à mão: sem isto, um idioma `null` na lista
 * derrubava o Jogar. Repara o que dá e descarta só a entrada estragada, nunca as traduções boas.
 */
export function normalizeLanguages(project: Project) {
  const raw: unknown = project.languages;
  if (raw === undefined) return;
  if (!record(raw)) {
    delete project.languages;
    return;
  }
  if (typeof raw.base !== 'string' || !raw.base.trim()) {
    // base perdida: um nome que não colida com nenhum idioma da lista, para não engolir uma tradução boa
    const taken = new Set((Array.isArray(raw.list) ? raw.list : []).map((l: unknown) => record(l) ? l.id : undefined));
    let base = 'pt';
    for (let n = 2; taken.has(base); n++) base = n === 2 ? 'original' : `original-${n}`;
    raw.base = base;
  }
  if (typeof raw.baseName !== 'string') raw.baseName = raw.base;
  const seen = new Set<string>([raw.base as string]);
  raw.list = (Array.isArray(raw.list) ? raw.list : []).filter((lang: unknown) => {
    if (!record(lang) || typeof lang.id !== 'string' || !lang.id.trim() || seen.has(lang.id) || !record(lang.texts)) return false;
    seen.add(lang.id);
    if (typeof lang.name !== 'string') lang.name = lang.id;
    if (lang.hidden !== undefined && lang.hidden !== true) delete lang.hidden;
    return true;
  });
  delete raw.current; // só existe na cópia localizada em memória
}
