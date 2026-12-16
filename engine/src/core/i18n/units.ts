import { CARD_TYPES } from '../cards';
import { textUnits } from '../script';
import { markupTags } from '../text/markup';
import type { GraphRef, ID, Project, TextEntry } from '../types';
import { entryOf } from './localize';
import { UI_KEYS, uiBuiltin } from './ui';

export type UnitGroup = 'story' | 'names' | 'ui';
export interface TransUnit {
  id: string;
  group: UnitGroup;
  field: string;
  text: string;
  rich: boolean;
  ref?: GraphRef;
  speakerId?: ID | null;
  builtin?: string;
}
export type TextProblem = { kind: 'missingVar' | 'extraVar' | 'missingTag' | 'extraTag' | 'brokenTag'; what: string };
export type UnitStatus = 'missing' | 'stale' | 'ok';
export interface UnitRow { unit: TransUnit; entry?: TextEntry; status: UnitStatus; problems: TextProblem[] }

export function translationUnits(project: Project, langId: string): TransUnit[] {
  const units: TransUnit[] = [];
  const chapters = new Set<ID>();
  const types = new Map(project.graphs.map(g => [g.id, new Map(g.nodes.map(n => [n.id, n.type]))]));
  for (const unit of textUnits(project, true)) {
    const { graphId, nodeId } = unit.ref;
    const type = types.get(graphId)!.get(nodeId)!;
    if ((type === 'showText' || CARD_TYPES.includes(type)) && unit.text.includes('{capitulo}')) chapters.add(graphId);
    // "{capitulo}", "..." e "1990" ficam iguais em qualquer idioma
    const wordless = !/\p{L}/u.test(unit.text.replace(/\{[A-Za-z_]\w*\}/g, ''));
    units.push({ ...unit, group: type === 'scene' ? 'names' : 'story', rich: type === 'dialogue' || type === 'showText', ...(wordless && { builtin: unit.text }) });
  }
  function name(id: string, field: string, text?: string) {
    if (text?.trim()) units.push({ id, field, text, group: 'names', rich: false });
  }
  for (const c of project.characters) name('@char/' + c.id, 'name', c.name);
  if (!project.variables.some(v => v.name === 'capitulo'))
    for (const g of project.graphs) if (chapters.has(g.id)) name('@graph/' + g.id, 'name', g.name);
  for (const a of project.assets) if (a.kind === 'image') name('@asset/' + a.id, 'alt', a.alt);
  for (const key of UI_KEYS) {
    const text = uiBuiltin(project.languages?.base ?? 'pt', key) ?? uiBuiltin('pt', key)!;
    units.push({ id: '@ui/' + key, field: key, text, group: 'ui', rich: false, builtin: uiBuiltin(langId, key) });
  }
  return units;
}

export function checkTranslation(source: string, text: string, rich: boolean): TextProblem[] {
  const problems: TextProblem[] = [];
  function compare(before: string[], after: string[], missing: TextProblem['kind'], extra: TextProblem['kind']) {
    const counts = new Map<string, number>();
    for (const item of before) counts.set(item, (counts.get(item) ?? 0) + 1);
    for (const item of after) counts.set(item, (counts.get(item) ?? 0) - 1);
    for (const [what, n] of counts) if (n) problems.push({ kind: n > 0 ? missing : extra, what });
  }
  const vars = /\{[A-Za-z_]\w*\}/g;
  compare(source.match(vars) ?? [], text.match(vars) ?? [], 'missingVar', 'extraVar');
  if (rich) {
    const result = markupTags(text);
    compare(markupTags(source).tags, result.tags, 'missingTag', 'extraTag');
    for (const what of result.broken) problems.push({ kind: 'brokenTag', what });
  }
  return problems;
}

function catalog(project: Project, langId: string) {
  return project.languages?.list.find(l => l?.id === langId)?.texts;
}

export function unitRows(project: Project, langId: string): UnitRow[] {
  const texts = catalog(project, langId);
  return translationUnits(project, langId).map(unit => {
    const entry = entryOf(texts, unit.id);
    const status = entry ? (entry.from === unit.text ? 'ok' : 'stale') : unit.builtin ? 'ok' : 'missing';
    return { unit, entry, status, problems: entry ? checkTranslation(unit.text, entry.text, unit.rich) : [] };
  });
}

export function suggestions(project: Project, langId: string): Map<string, string> {
  const texts = catalog(project, langId);
  const result = new Map<string, string>();
  const conflicts = new Set<string>();
  for (const id of Object.keys(texts ?? {})) {
    const entry = entryOf(texts, id);
    if (!entry) continue;
    const { from, text } = entry;
    if (result.has(from) && result.get(from) !== text) conflicts.add(from);
    result.set(from, text);
  }
  for (const source of conflicts) result.delete(source);
  return result;
}
