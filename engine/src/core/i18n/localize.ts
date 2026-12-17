import { uiText } from './ui';
import { cardOf } from '../cards';
import { interpolate, itemsOf } from '../interpreter';
import { scriptFields } from '../script';
import { refKey, type GNode, type GraphRef, type Project, type RunState, type TextEntry } from '../types';

export function pickLanguage(project: Project, saved: string | null, system: readonly string[]): string {
  const languages = project.languages;
  if (!languages) return 'pt';
  const ids = [languages.base, ...languages.list.filter(l => !l.hidden).map(l => l.id)];
  if (saved && ids.includes(saved)) return saved;
  const normalize = (s: string) => s.toLowerCase().replaceAll('_', '-');
  for (const locale of system) {
    const tag = normalize(locale);
    const match = ids.find(id => normalize(id) === tag)
      ?? ids.find(id => normalize(id).split('-')[0] === tag.split('-')[0]);
    if (match) return match;
  }
  return languages.base;
}

export function entryOf(texts: Record<string, TextEntry> | undefined, id: string) {
  const e = texts && Object.hasOwn(texts, id) ? texts[id] : undefined;
  return typeof e?.from === 'string' && typeof e.text === 'string' && e.text.trim() ? e : undefined;
}

const originals = new WeakMap<Project, Project>();

export function localize(project: Project, langId: string | null): Project {
  const base = originals.get(project) ?? project;
  const languages = base.languages;
  if (!languages || !langId || langId === languages.base) return base;
  const lang = languages.list.find(l => l?.id === langId);
  if (!lang) return base;
  const get = (id: string) => entryOf(lang.texts, id)?.text;
  function translate(graphId: string, node: GNode) {
    const prefix = graphId + ':' + node.id + '#';
    const d = node.data;
    let data: GNode['data'] | undefined;
    const fields = node.type === 'scene' ? ['name'] : Object.hasOwn(scriptFields, node.type) ? scriptFields[node.type] : undefined;
    for (const key of fields ?? []) {
      const text = get(prefix + key);
      if (text && (typeof d[key] === 'string' ? d[key].trim() : key === 'title' && ['end', 'titleCard'].includes(node.type)))
        (data ??= { ...d })[key] = text;
    }
    function nested(key: string, field: string, keys: string[]) {
      const list = d[key];
      if (!Array.isArray(list)) return;
      let copy;
      for (const [i, item] of list.entries()) {
        if (!item?.id) continue;
        for (const k of keys) {
          const text = get(prefix + field + '.' + item.id + (field === 'page' ? '.' + k : ''));
          if (!text || typeof item[k] !== 'string' || !item[k].trim()) continue;
          copy ??= list.slice();
          copy[i] = { ...copy[i], [k]: text };
        }
      }
      if (copy) (data ??= { ...d })[key] = copy;
    }
    if (node.type === 'choice') nested('options', 'option', ['text']);
    if (node.type === 'mainMenu') nested('buttons', 'button', ['label']);
    if (node.type === 'credits') nested('pages', 'page', ['title', 'text']);
    return data ? { ...node, data } : node;
  }
  const localized = {
    ...base, languages: { ...languages, current: langId },
    characters: base.characters.map(c => {
      const name = get('@char/' + c.id);
      return name ? { ...c, name } : c;
    }),
    assets: base.assets.map(a => {
      const alt = a.kind === 'image' && a.alt && get('@asset/' + a.id);
      return alt ? { ...a, alt } : a;
    }),
    graphs: base.graphs.map(g => ({ ...g, name: get('@graph/' + g.id) ?? g.name, nodes: g.nodes.map(n => translate(g.id, n)) })),
  };
  originals.set(localized, base);
  return localized;
}

/** Só troca conteúdo textual. Nenhuma condição, efeito ou escolha é executada de novo. */
export function relocalize(project: Project, state: RunState): RunState {
  const lang = project.languages?.current;
  if (lang === state.lang) return state;
  const next = structuredClone(state);
  if (lang) next.lang = lang;
  else delete next.lang;
  const nodes = new Map(project.graphs.flatMap(graph => graph.nodes.map(node => [graph.id + ':' + node.id, { graph, node }] as const)));
  const find = (ref: GraphRef) => nodes.get(refKey(ref));
  const names = new Map(project.characters.map(c => [c.id, c.name]));
  const scene = next.sceneRef && find(next.sceneRef)?.node;
  if (scene?.type === 'scene') next.sceneName = String(scene.data.name ?? '');
  function history(ref: GraphRef, kind: string, line: { text: string; args?: Record<string, string> }) {
    const found = find(ref);
    if (found?.node.type !== kind) return;
    const d = found.node.data;
    if (typeof d.text === 'string') {
      const chapter = kind === 'showText' ? found.graph.name : undefined;
      const translated = d.text.replace(/\{([A-Za-z_]\w*)\}/g, (whole, name) =>
        line.args && Object.hasOwn(line.args, name) ? line.args[name]! : interpolate(project, state.vars, whole, chapter));
      if (kind !== 'showText' || translated.trim()) line.text = translated;
    }
    return d;
  }
  for (const l of next.log) {
    const d = history(l.ref, 'dialogue', l);
    if (d) l.speakerName = names.get(String(d.speakerId)) ?? l.speakerName;
  }
  for (const m of next.memories) history(m.ref, 'remember', m);
  for (const t of next.texts ?? []) history(t.source, 'showText', t);
  const b = next.blocker;
  if (!b?.ref) return next;
  const found = find(b.ref);
  if (!found) return next;
  const { graph, node } = found;
  const d = node.data;
  if (b.kind === 'dialogue' && node.type === 'dialogue') {
    b.text = interpolate(project, next.vars, String(d.text ?? ''));
    if (b.speakerId) b.speakerName = names.get(b.speakerId) ?? b.speakerName;
  } else if (b.kind === 'choice' && node.type === 'choice') {
    const options = itemsOf(node, 'options');
    for (const o of b.options) {
      const item = options.find(i => i.id === o.id);
      if (item) o.text = interpolate(project, next.vars, String(item.text ?? ''));
    }
  } else if (b.kind === 'screen' && b.screen === 'mainMenu' && node.type === 'mainMenu') {
    b.data.title = String(d.title ?? '');
    const buttons = itemsOf(node, 'buttons');
    for (const r of b.results) {
      const item = buttons.find(i => i.id === r.id);
      if (item) r.label = String(item.label ?? '');
    }
  } else if (b.kind === 'screen') {
    const t = uiText(project);
    for (const r of b.results) {
      if (r.id === 'back') r.label = t('back');
      if (r.id === 'none') r.label = b.buttonId !== undefined ? t('back') : project.languages ? t('whyNotFound') : 'Sem save';
    }
  } else if (b.kind === 'wait' || b.kind === 'end') {
    if (b.kind === 'end' && node.type === 'end') b.endingName = String(d.name ?? '');
    if (b.card) {
      const card = cardOf(graph, node, s => interpolate(project, next.vars, s, graph.name), b.card.page?.index);
      if (card?.kind === b.card.kind) {
        const { kicker, title, subtitle, text } = card;
        Object.assign(b.card, { kicker, title, subtitle, text });
      }
    }
  }
  return next;
}
