import { CARD_TYPES, cardOf } from './cards';
import { computeNode } from './data';
import { configOf } from './graph';
import { interpolate, itemsOf } from './interpreter';
import { DEFAULT_HUD_CONFIG, DEFAULT_PROGRESS_CONFIG } from './systems/api';
import { isPlace, textOptions } from './text/stageText';
import { refKey } from './types';
import type { CardValue, GNode, GraphRef, Project, TextStyleValue as TextStyle } from './types';

type Content =
  | { kind: 'dialogue'; text: string; speaker: string | null; place: string; style?: TextStyle }
  | { kind: 'choice'; options: string[] }
  | { kind: 'text'; text: string; x: number; y: number; width: number; size: number; align: string; back: boolean; style?: TextStyle }
  | { kind: 'card'; card: CardValue; page?: number }
  | { kind: 'menu'; title: string; buttons: string[]; progress: boolean };

export type AuditItem = { ref: GraphRef; key: string; hash: string } & Content;

// Dois acumuladores de 32 bits. Não guardar o texto inteiro no projeto como exceção.
function digest(value: unknown): string {
  const s = JSON.stringify(value);
  let a = 0x811c9dc5, b = 5381;
  for (let i = 0; i < s.length; i++) {
    a = Math.imul(a ^ s.charCodeAt(i), 16777619);
    b = Math.imul(b, 33) ^ s.charCodeAt(i);
  }
  return (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36);
}

export function auditItems(project: Project): AuditItem[] {
  const result: AuditItem[] = [];
  const hud = digest(configOf(project, 'hudConfig', DEFAULT_HUD_CONFIG));
  const progress = configOf(project, 'progressConfig', DEFAULT_PROGRESS_CONFIG).showInMenu;
  const names = new Map(project.characters.map(c => [c.id, c.name]));
  for (const graph of project.graphs) {
    // Indexar uma vez, sem varrer todas as arestas para cada fala.
    const styles = new Map<string, TextStyle>();
    for (const node of graph.nodes) {
      if (node.type === 'textStyle') styles.set(node.id, computeNode(node) as TextStyle);
    }
    const linked = new Map<string, { order: number; style: TextStyle }>();
    for (const edge of graph.edges) {
      if (edge.targetHandle !== 'style') continue;
      const style = styles.get(edge.source);
      const order = edge.order ?? 0;
      if (style && order < (linked.get(edge.target)?.order ?? Infinity)) linked.set(edge.target, { order, style });
    }
    const chapter = (s: string) => interpolate(project, {}, s, graph.name);
    for (const node of graph.nodes) {
      const d = node.data;
      const style = linked.get(node.id)?.style;
      function add(content: Content) {
        const ref = { graphId: graph.id, nodeId: node.id };
        const page = content.kind === 'card' ? content.page : undefined;
        const key = refKey(ref) + (page === undefined ? '' : ':' + page);
        const lang = project.languages?.current;
        const hash = (lang ? encodeURIComponent(lang) + '/' : '') + (page ?? '-') + ':' + hud + ':' + digest(content);
        result.push({ ...content, ref, key, hash });
      }
      switch (node.type) {
        case 'dialogue':
          add({ kind: 'dialogue', text: interpolate(project, {}, String(d.text ?? '')),
            speaker: names.get(String(d.speakerId)) ?? null, place: isPlace(d.place) ? d.place : '', style });
          break;
        case 'choice':
          add({ kind: 'choice', options: itemsOf(node, 'options').map(o => interpolate(project, {}, String(o.text ?? ''))) });
          break;
        case 'showText': {
          const { x, y, width, size, align, backOpacity } = textOptions(d);
          add({ kind: 'text', text: chapter(String(d.text ?? '')), x, y, width, size, align, back: backOpacity > 0, style });
          break;
        }
        case 'mainMenu':
          add({ kind: 'menu', title: String(d.title ?? ''), buttons: itemsOf(node, 'buttons').map(b => String(b.label ?? '')), progress });
          break;
        default:
          if (CARD_TYPES.includes(node.type)) {
            const count = node.type === 'credits' && Array.isArray(d.pages) ? d.pages.length : 1;
            for (let i = 0; i < count; i++) {
              const card = cardOf(graph, node, chapter, i);
              if (card) add({ kind: 'card', card, page: card.page?.index });
            }
          }
      }
    }
  }
  return result;
}

function exceptions(node: GNode): string[] {
  const hashes = node.data.okCut;
  return Array.isArray(hashes) ? hashes.filter((h): h is string => typeof h === 'string') : [];
}

export function isOk(node: GNode, hash: string): boolean {
  return exceptions(node).includes(hash);
}

export function okPatch(node: GNode, hash: string): Record<string, unknown> {
  const prefix = hash.slice(0, hash.indexOf(':') + 1);
  return { okCut: [...exceptions(node).filter(h => !h.startsWith(prefix)), hash] };
}
