import { normalizeLanguages } from './i18n/normalize';
import type { Project } from './types';

const VAR_TYPES = ['number', 'string', 'bool'];
// Só número e sim/não viram texto. Objeto do JSON pode ter `toString: null` e String() lançaria.
const text = (v: unknown) => typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '';

/**
 * Conserto na abertura de um projeto editado à mão. Antes, nome de personagem que não era texto
 * derrubava o Roteiro e tipo de variável desconhecido derrubava o painel Problemas.
 * Só troca o que está estragado; o resto fica como veio.
 */
export function repairProject(project: Project) {
  for (const c of project.characters) {
    if (typeof c.name !== 'string') c.name = text(c.name);
    for (const e of c.expressions) if (typeof e.name !== 'string') e.name = text(e.name);
  }
  for (const v of project.variables) {
    if (typeof v.name !== 'string') v.name = text(v.name);
    if (!VAR_TYPES.includes(v.type)) v.type = typeof v.default === 'boolean' ? 'bool' : typeof v.default === 'string' ? 'string' : 'number';
    if (v.type === 'number' && (typeof v.default !== 'number' || !Number.isFinite(v.default))) v.default = 0;
    if (v.type === 'string' && typeof v.default !== 'string') v.default = text(v.default);
    if (v.type === 'bool' && typeof v.default !== 'boolean') v.default = v.default === 'true';
    if (typeof v.isMemory !== 'boolean') v.isMemory = false;
  }
  normalizeLanguages(project);
}
