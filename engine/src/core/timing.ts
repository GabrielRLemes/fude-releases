import { cardSeconds } from './cards';
import { getDef } from './catalog';
import { normalizeAct } from './fx/acts';
import { KEY_LIMITS, normalizeKeys, targetOf } from './fx/keys';
import { transitionOf } from './interpreter';
import type { GNode, GraphRef, Project } from './types';
import type { Walk } from './walk';

export interface Timing { seconds: number; min: number; max: number }

export function laneOf({ type, data }: GNode): string | null {
  switch (type) {
    case 'background': return 'bg';
    case 'colorLook': return 'look';
    case 'particles': return 'particles';
    case 'light': return 'light';
    case 'sceneMask': return 'mask';
    case 'camera': return 'camera';
    case 'animate':
      if (targetOf(data) !== 'character') return data.target === 'background' ? 'bg' : targetOf(data);
      return data.characterId ? 'ch:' + data.characterId : null;
    case 'showCharacter': case 'hideCharacter': case 'moveCharacter': case 'characterAction': case 'expression':
      return data.characterId ? 'ch:' + data.characterId : null;
    case 'showText': case 'hideText': return 'text';
    case 'scene': return data.enterFx && data.enterFx !== 'none' ? 'fx' : 'lines';
    case 'screenEffect': return 'fx';
    case 'playAudio': case 'stopAudio': return 'sounds';
    case 'wait': case 'dialogue': case 'titleCard': case 'passage': case 'credits': return 'lines';
    default: return null;
  }
}

function fieldOf({ type, data }: GNode) {
  switch (type) {
    case 'background': case 'showCharacter': case 'hideCharacter': return 'transition';
    case 'scene': return data.enterFx && data.enterFx !== 'none' ? 'enterDuration' : 'startDelay';
    case 'wait': return 'seconds';
    case 'titleCard': case 'passage': case 'credits': return data.manual ? null : 'seconds';
    case 'dialogue': return 'delayBefore';
    case 'colorLook': return 'fade';
    case 'showText': return data.enter === 'none' ? null : 'duration';
    case 'animate': return 'keys';
    default: return 'duration';
  }
}

function keysOf(data: GNode['data']) {
  return normalizeKeys(data.keys, targetOf(data));
}

export function timingOf(node: GNode): Timing | null {
  const { type, data } = node;
  const key = fieldOf(node);
  if (!key) return null;
  if (key === 'keys') {
    const keys = keysOf(data);
    // Um centésimo por intervalo evita fundir chaves ao encolher.
    return keys.length ? { seconds: keys.at(-1)!.t, min: (keys.length - 1) / 100, max: KEY_LIMITS.time[1] } : null;
  }
  const def = getDef(type);
  const field = def?.fields.find(f => f.key === key);
  if (!field || !def) return null;
  const times = type === 'characterAction' ? normalizeAct(data).times : 1;
  const min = (field.min ?? 0) * times;
  const max = (field.max ?? Infinity) * times;
  let value = key === 'seconds' && type !== 'wait' ? cardSeconds(node) : data[key];
  if (key === 'transition') {
    const transition = transitionOf(value, type !== 'background');
    if (transition.kind === 'none') return null;
    value = transition.duration;
  }
  if (!Number.isFinite(value)) value = def.defaults()[key];
  if (typeof value !== 'number' || (key === 'delayBefore' || key === 'startDelay') && value <= 0) return null;
  return { seconds: Math.max(min, Math.min(max, value * times)), min, max };
}

export function retime(node: GNode, seconds: number): Record<string, unknown> {
  const timing = timingOf(node);
  const key = fieldOf(node);
  if (!timing || !key || !Number.isFinite(seconds)) return {};
  const duration = Math.max(timing.min, Math.min(timing.max, seconds));
  const { data } = node;
  if (key === 'transition') return { transition: { ...data.transition as object, duration } };
  if (key === 'keys') {
    const end = Math.round(duration * 100);
    let previous = -1;
    const keys = keysOf(data).map((k, i, all) => {
      const scaled = timing.seconds ? Math.round(end * k.t / timing.seconds) : end;
      previous = Math.max(previous + 1, Math.min(scaled, end - (all.length - 1 - i)));
      return { ...k, t: previous / 100 };
    });
    return { keys };
  }
  return { [key]: node.type === 'characterAction' ? duration / normalizeAct(data).times : duration };
}

/** Alcance estrutural. Não tenta prever variáveis de um caminho que não foi executado. */
export function otherPaths(project: Project, walk: Walk, ref: GraphRef): boolean {
  const graph = project.graphs.find(g => g.id === walk.graphId);
  if (!graph || ref.graphId !== walk.graphId) return false;
  const exits = new Map<string, Set<string>>();
  for (const shot of walk.shots) {
    if (shot.kind !== 'choice' || !shot.ref) continue;
    const handles = exits.get(shot.ref.nodeId) ?? new Set<string>();
    for (const option of shot.options ?? []) if (option.id !== shot.chosen) handles.add('out:' + option.id);
    exits.set(shot.ref.nodeId, handles);
  }
  if (!exits.size) return false;
  const queue = new Set<string>();
  const next = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (edge.targetHandle !== 'in') continue;
    if (exits.get(edge.source)?.has(edge.sourceHandle)) queue.add(edge.target);
    const list = next.get(edge.source) ?? [];
    list.push(edge.target);
    next.set(edge.source, list);
  }
  for (const node of graph.nodes) {
    const target = node.data.target as GraphRef | undefined;
    if (node.type === 'jump' && target?.graphId === graph.id) next.set(node.id, [target.nodeId]);
  }
  for (const id of queue) {
    if (id === ref.nodeId) return true;
    for (const child of next.get(id) ?? []) queue.add(child);
  }
  return false;
}
