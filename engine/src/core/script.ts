import { getDef } from './catalog';
import { graphById } from './graph';
import type { GNode, Graph, GraphRef, ID, Project } from './types';
import { refKey } from './types';
import { MAX_TEXT } from './text/markup';
export { splitLine } from './text/markup';

export type DraftSpeaker = { kind: 'narrator' } | { kind: 'known'; id: ID } | { kind: 'new'; name: string };
export interface DraftLine { speaker: DraftSpeaker; text: string; /** passou de MAX_TEXT e foi cortada */ long?: true }
export const MAX_DRAFT = 2000;
const fold = (s: string) => s.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function speakers(project: Project) {
  const names = new Map<string, ID | null>();
  const labels = new Map<ID, string>();
  for (const c of project.characters) {
    const key = fold(c.name);
    names.set(key, names.has(key) ? null : c.id);
  }
  for (const c of project.characters) {
    const name = c.name.replace(/[:\r\n]/g, ' ').trim();
    const key = fold(name);
    const label = !key || key === 'narrador' || names.get(key) !== c.id || /\[.*\]$/.test(name)
      ? (name || '?') + ' [' + c.id + ']' : name;
    labels.set(c.id, label);
    names.set(fold(label), c.id);
  }
  return { names, labels };
}

function prefix(names: Map<string, ID | null>, text: string) {
  const m = /^([^:\r\n]*):(?:[ \t]|$)/.exec(text);
  if (!m) return null;
  const name = m[1]!.trim();
  const key = fold(name);
  const id = names.get(key);
  const speaker: DraftSpeaker = !key || key === 'narrador' ? { kind: 'narrator' }
    : id ? { kind: 'known', id } : { kind: 'new', name };
  return { speaker, rest: text.slice(m[0].length) };
}

export function speakerPrefix(project: Project, text: string): { speakerId: ID | null; rest: string } | null {
  if (!/^[^:\r\n]*:[ \t]/.test(text)) return null;
  const p = prefix(speakers(project).names, text);
  if (!p || p.speaker.kind === 'new') return null;
  return { speakerId: p.speaker.kind === 'known' ? p.speaker.id : null, rest: p.rest };
}

/** `long`: falas que passavam de MAX_TEXT letras e foram cortadas (o campo da fala não aceita mais que isso). */
export function parseScript(project: Project, text: string): { lines: DraftLine[]; cut: number; long: number } {
  const { names } = speakers(project);
  const lines: DraftLine[] = [];
  let cut = 0;
  // texto inteiro recuado (copiado de outro programa): o recuo comum nao quer dizer continuacao
  const indent = /^\s*?([ \t]+)\S/.exec(text)?.[1] ?? '';
  const all = text.split(/\r\n?|\n/);
  const common = indent && all.every(l => !l.trim() || l.startsWith(indent)) ? indent.length : 0;
  for (const line of all) {
    const raw = line.slice(common);
    if (/^[ \t]/.test(raw) && lines.length) {
      if (!cut) lines.at(-1)!.text += '\n' + (raw.startsWith('\t') ? raw.slice(1) : raw.trimStart());
      continue;
    }
    if (!raw.trim()) continue;
    if (lines.length >= MAX_DRAFT) { cut++; continue; }
    const p = prefix(names, raw);
    lines.push(p ? { speaker: p.speaker, text: p.rest } : { speaker: { kind: 'narrator' }, text: raw });
  }
  let long = 0;
  for (const line of lines) if (line.text.length > MAX_TEXT) {
    line.text = line.text.slice(0, MAX_TEXT);
    line.long = true;
    long++;
  }
  return { lines, cut, long };
}

/** Texto final da fala. `asNarration`: o nome desconhecido volta para dentro do texto e o limite vale para o todo. */
export function draftText(line: DraftLine, asNarration: boolean): { text: string; long: boolean } {
  const full = asNarration && line.speaker.kind === 'new' ? `${line.speaker.name}: ${line.text}` : line.text;
  return { text: full.slice(0, MAX_TEXT), long: !!line.long || full.length > MAX_TEXT };
}

// Segue a ordem das portas, sem recursão nem repetição nas convergências e nos ciclos.
function orderedNodes(graph: Graph) {
  const nodes = new Map(graph.nodes.map(n => [n.id, n]));
  const next = new Map<ID, Map<string, ID[]>>();
  const incoming = new Set<ID>();
  for (const e of graph.edges) {
    if (!next.has(e.source)) next.set(e.source, new Map());
    const ports = next.get(e.source)!;
    const targets = ports.get(e.sourceHandle) ?? [];
    targets.push(e.target);
    ports.set(e.sourceHandle, targets);
    if (e.targetHandle === 'in') incoming.add(e.target);
  }
  const roots = [
    ...graph.nodes.filter(n => n.type === 'start' || n.type === 'gameBoot'),
    ...graph.nodes.filter(n => n.type === 'scene' && !incoming.has(n.id)),
    ...graph.nodes.filter(n => !incoming.has(n.id)),
    ...graph.nodes,
  ];
  const stack = roots.map(n => n.id).reverse();
  const result: GNode[] = [];
  while (stack.length) {
    const node = nodes.get(stack.pop()!);
    if (!node) continue;
    nodes.delete(node.id);
    result.push(node);
    const outputs = getDef(node.type)?.outputs(node.data) ?? [];
    for (let i = outputs.length - 1; i >= 0; i--) {
      const socket = outputs[i]!;
      const targets = next.get(node.id)?.get(socket.id);
      if (socket.kind === 'flow' && targets)
        for (let j = targets.length - 1; j >= 0; j--) stack.push(targets[j]!);
    }
  }
  return result;
}

export function scriptText(project: Project, graphId: ID): string {
  const graph = graphById(project, graphId);
  if (!graph) return '';
  const { labels } = speakers(project);
  return orderedNodes(graph).filter(n => n.type === 'dialogue').map(({ data }) => {
    const name = labels.get(String(data.speakerId ?? '')) ?? 'Narrador';
    return name + ': ' + String(data.text ?? '').replace(/\r\n?|\n/g, '\n\t');
  }).join('\n');
}

export interface TextUnit { id: string; ref: GraphRef; field: string; text: string; speakerId?: ID | null }

export const scriptFields: Record<string, string[]> = {
  dialogue: ['text'], showText: ['text'], remember: ['text'], titleCard: ['kicker', 'title', 'subtitle'],
  passage: ['title', 'text'], end: ['title', 'name', 'text'], mainMenu: ['title'],
};

export function textUnits(project: Project, translation = false): TextUnit[] {
  const units: TextUnit[] = [];
  for (const graph of project.graphs) for (const node of orderedNodes(graph)) {
    const ref = { graphId: graph.id, nodeId: node.id };
    const d = node.data;
    const add = (field: string, text: unknown) => {
      if (typeof text !== 'string' || !text.trim()) return;
      const unit: TextUnit = { id: refKey(ref) + '#' + field, ref, field, text };
      if (node.type === 'dialogue') unit.speakerId = typeof d.speakerId === 'string' ? d.speakerId : null;
      units.push(unit);
    };
    if (translation && node.type === 'scene') add('name', d.name);
    if (Object.hasOwn(scriptFields, node.type)) for (const key of scriptFields[node.type]!) {
      if (translation && key === 'title' && typeof d.title !== 'string')
        add(key, node.type === 'end' ? 'FIM' : node.type === 'titleCard' ? '{capitulo}' : '');
      else add(key, d[key]);
    }
    if (node.type === 'choice' && Array.isArray(d.options))
      for (const o of d.options) if (o?.id) add('option.' + o.id, o.text);
    if (node.type === 'credits' && Array.isArray(d.pages))
      for (const page of d.pages) if (page?.id) {
        add('page.' + page.id + '.title', page.title);
        add('page.' + page.id + '.text', page.text);
      }
    if (node.type === 'mainMenu' && Array.isArray(d.buttons))
      for (const b of d.buttons) if (b?.id) add('button.' + b.id, b.label);
  }
  return units;
}
