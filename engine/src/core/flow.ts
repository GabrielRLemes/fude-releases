// Agenda local a uma execução. Nenhum histórico global de visitas: um ciclo pode ser legítimo.
import { refKey, type GraphRef, type Project, type RunState } from './types';

/** Troca só a frente executada. A primeira chegada simultânea mantém a posição. */
export function replaceFront(queue: GraphRef[], index: number, targets: GraphRef[]): GraphRef[] {
  if (queue.length <= 1) return targets;
  const seen = new Set<string>();
  return [...queue.slice(0, index), ...targets, ...queue.slice(index + 1)].filter(ref => {
    const key = refKey(ref);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const forked = new WeakMap<Project, boolean>();
function hasForks(project: Project) {
  let found = forked.get(project);
  if (found === undefined) {
    const seen = new Set<string>();
    forked.set(project, found = project.graphs.some(g => g.edges.some(e => {
      if (e.targetHandle !== 'in') return false;
      const key = JSON.stringify([g.id, e.source, e.sourceHandle]);
      return seen.size === seen.add(key).size;
    })));
  }
  return found;
}

/** O elenco só decide a ordem entre frentes. Sem saída dividida, ele multiplicaria estados iguais. */
export function flowKey(project: Project, state: RunState, ...extra: unknown[]): string {
  const b = state.blocker;
  return JSON.stringify([state.cursor, state.fronts, state.vars, hasForks(project) && state.characters.map(c => c.characterId).sort(),
    b?.kind, b?.kind === 'wait' && [b.resume, b.card?.page?.index],
    b?.kind === 'screen' && [b.screen, b.buttonId], ...extra]);
}

/** Alcance estrutural, inclusive através de pausas e saltos. Só indexa ao encontrar uma bifurcação. */
export function flowOrder(project: Project) {
  const links = new Map<string, GraphRef[]>();
  for (const graph of project.graphs) {
    const ref = (nodeId: string) => ({ graphId: graph.id, nodeId });
    for (const e of graph.edges) {
      if (e.targetHandle !== 'in') continue;
      const key = refKey(ref(e.source));
      const list = links.get(key) ?? [];
      list.push(ref(e.target));
      links.set(key, list);
    }
    for (const node of graph.nodes) {
      const key = refKey(ref(node.id));
      if (node.type === 'jump' && node.data.target) links.set(key, [node.data.target as GraphRef]);
      if (node.type === 'end' || node.type === 'newGame') links.delete(key);
    }
  }

  function reach(from: GraphRef, stop?: (ref: GraphRef) => boolean) {
    const seen = new Set<string>();
    const stack = [from];
    while (stack.length) {
      const ref = stack.pop()!;
      const key = refKey(ref);
      if (seen.has(key)) continue;
      seen.add(key);
      if (!stop?.(ref)) for (const to of links.get(key) ?? []) stack.push(to);
    }
    return seen;
  }

  function choose(queue: GraphRef[], blocks: (ref: GraphRef) => boolean) {
    const keys = queue.map(refKey);
    const paths = queue.map(ref => reach(ref));
    let first = -1;
    for (const [i, ref] of queue.entries()) {
      // Na mesma componente cíclica não há precedência entre duas frentes.
      if (paths.some((path, j) => path.has(keys[i]!) && !paths[i]!.has(keys[j]!))) continue;
      if (!blocks(ref)) return i;
      if (first < 0) first = i;
    }
    return first;
  }

  /** Diagnóstico estrutural. Uma pausa comum a vários fios conta uma vez só. */
  function differentStops(queue: GraphRef[], blocks: (ref: GraphRef) => boolean) {
    let first: Set<string> | undefined;
    for (const from of queue) {
      const stops = new Set<string>();
      reach(from, ref => {
        if (!blocks(ref)) return false;
        stops.add(refKey(ref));
        return true;
      });
      if (!stops.size) continue;
      if (first && (stops.size !== first.size || [...stops].some(key => !first!.has(key)))) return true;
      first = stops;
    }
    return false;
  }

  return { choose, differentStops };
}
