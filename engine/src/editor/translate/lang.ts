// Idiomas do jogo no editor: qual a Prévia mostra, qual o painel Tradução edita, e as mudanças no projeto.
// Tradução não muda o caminho da história: o commit é "não semântico" e a prévia, os finais e a comparação continuam valendo.

import { useMemo, useRef } from 'react';
import { create } from 'zustand';
import { localize } from '../../core/i18n/localize';
import type { Language, Languages, Project, TextEntry } from '../../core/types';
import { useEditor } from '../store';

interface LangState {
  /** idioma da Prévia; null = o original */
  preview: string | null;
  /** idioma aberto no painel */
  panel: string | null;
}
export const useLang = create<LangState>(() => ({ preview: null, panel: null }));

useEditor.subscribe((s, old) => {
  if (s.opens !== old.opens) useLang.setState({ preview: null, panel: null });
});

/** projeto como a Prévia o mostra. Idioma apagado volta ao original */
export function useShownProject(): Project | null {
  const project = useEditor((s) => s.project);
  const lang = useLang((s) => s.preview);
  return useMemo(() => project && localize(project, lang), [project, lang]);
}

/** o mesmo, lido na hora: um quadro pedido antes pode ficar pronto depois de o idioma ou a tradução mudar */
export function shownProject(): Project | null {
  const { project } = useEditor.getState();
  return project && localize(project, useLang.getState().preview);
}

/**
 * O projeto, trocado só quando algo além das traduções muda. Grafo e problemas não leem tradução:
 * sem isto, cada letra traduzida refaz os dois, e num capítulo longo pesa.
 */
export function useStory(project: Project | null): Project | null {
  const last = useRef(project);
  const old = last.current;
  const same = !!old && !!project && old.graphs === project.graphs && old.characters === project.characters
    && old.variables === project.variables && old.assets === project.assets && old.meta === project.meta;
  if (!same) last.current = project;
  return last.current;
}

/** idiomas mais pedidos; qualquer outro entra pelo codigo */
export const COMMON: [id: string, name: string][] = [
  ['pt-BR', 'Português'], ['en', 'English'], ['es', 'Español'], ['fr', 'Français'], ['de', 'Deutsch'], ['it', 'Italiano'], ['ja', '日本語'],
  ['ko', '한국어'], ['zh-Hans', '简体中文'], ['zh-Hant', '繁體中文'], ['ru', 'Русский'], ['pl', 'Polski'], ['uk', 'Українська'], ['tr', 'Türkçe'],
  ['id', 'Bahasa Indonesia'], ['vi', 'Tiếng Việt'], ['th', 'ไทย'], ['nl', 'Nederlands'], ['pt-PT', 'Português (Portugal)'],
];

/** codigo na forma padrao ("PT_br" vira "pt-BR"); null = nao e um codigo de idioma */
export function codeOf(text: string): string | null {
  try {
    return Intl.getCanonicalLocales(text.trim().replaceAll('_', '-'))[0] ?? null;
  } catch {
    return null;
  }
}
export function nameOf(code: string): string {
  const known = COMMON.find(([id]) => id === code)?.[1];
  if (known) return known;
  try {
    return new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

const SOFT = { semantic: false } as const;
const BASE = { base: 'pt-BR', baseName: 'Português' } as const;
const commit = (label: string, fn: (l: Languages, p: Project) => void, group?: string) =>
  useEditor.getState().commit(label, (p) => fn((p.languages ??= { ...BASE, list: [] }), p), { ...SOFT, ...(group && { group }) });
const find = (l: Languages, id: string) => l.list.find((x) => x.id === id);

export function addLanguage(id: string, name: string) {
  commit(`Novo idioma: ${name}`, (l) => {
    if (l.base !== id && !find(l, id)) l.list.push({ id, name, texts: {} });
  });
  useLang.setState({ panel: id, preview: id });
}
export function removeLanguage(id: string) {
  commit('Apagar idioma', (l, p) => {
    l.list = l.list.filter((x) => x.id !== id);
    // sem outro idioma, o campo so fica se diz algo: o original que o autor escolheu
    if (!l.list.length && l.base === BASE.base && l.baseName === BASE.baseName) delete p.languages;
  });
}
export const editLanguage = (id: string, patch: Partial<Pick<Language, 'name' | 'hidden'>>) =>
  commit('Editar idioma', (l) => {
    const lang = find(l, id);
    if (!lang) return;
    if (patch.name !== undefined) lang.name = patch.name;
    if ('hidden' in patch) {
      if (patch.hidden) lang.hidden = true;
      else delete lang.hidden;
    }
  }, patch.name === undefined ? undefined : `lang:${id}`);
export const editBase = (patch: Partial<Pick<Languages, 'base' | 'baseName'>>) =>
  commit('Idioma original', (l) => {
    if (patch.base && !find(l, patch.base)) l.base = patch.base;
    if (patch.baseName !== undefined) l.baseName = patch.baseName;
  }, patch.baseName === undefined ? undefined : 'lang:base');

/** grava traducoes; null ou texto vazio = volta a faltar. Com `group`, letras seguidas sao um passo so de desfazer */
export function setTexts(langId: string, entries: Record<string, TextEntry | null>, label = 'Traduzir', group?: string) {
  commit(label, (l) => {
    const texts = find(l, langId)?.texts;
    if (!texts) return;
    for (const [id, entry] of Object.entries(entries)) {
      if (entry?.text.trim()) texts[id] = entry;
      else delete texts[id];
    }
  }, group);
}
