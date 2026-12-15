import type { GraphRef, Project, RunState } from './types';
import type { Route } from './routes';

export interface RouteFile { v: 1; app: string; projectId: string; revision: number; route: Route; at: GraphRef | null }
const MAX_BYTES = 1_000_000;

function shape(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function id(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 256 && !!value.trim() &&
    !/[\u0000-\u001f\u007f]/.test(value);
}

function ref(value: unknown): value is GraphRef {
  return shape(value, ['graphId', 'nodeId']) && id(value.graphId) && id(value.nodeId);
}

export function validRoute(value: unknown): value is Route {
  return shape(value, ['start', 'picks']) && ref(value.start) && Array.isArray(value.picks) &&
    value.picks.every(p => shape(p, ['ref', 'optionId']) && ref(p.ref) && id(p.optionId));
}

function fits(text: string) {
  return text.length <= MAX_BYTES && new TextEncoder().encode(text).length <= MAX_BYTES;
}

export function routeFile(project: Project, state: RunState, app: string): RouteFile | null {
  const { projectId, revision } = project.meta;
  const { route, cursor: at } = state;
  if (!route || route.picks.length > 20000 || !validRoute(route) || (at && !ref(at))) return null;
  const file: RouteFile = { v: 1, app, projectId, revision, route, at };
  return fits(JSON.stringify(file, null, 1)) ? structuredClone(file) : null;
}

export function parseRouteFile(text: string): { ok: true; value: RouteFile } | { ok: false; error: string } {
  if (!fits(text)) return { ok: false, error: 'A trilha ultrapassa 1 MB.' };
  let file: unknown;
  try { file = JSON.parse(text); }
  catch { return { ok: false, error: 'Arquivo de trilha inválido (JSON).' }; }
  if (!shape(file, ['v', 'app', 'projectId', 'revision', 'route', 'at']) || file.v !== 1 ||
      !id(file.app) || !id(file.projectId) || typeof file.revision !== 'number' ||
      !Number.isSafeInteger(file.revision) || file.revision < 0 ||
      !(file.at === null || ref(file.at)) || !validRoute(file.route) || file.route.picks.length > 20000)
    return { ok: false, error: 'Formato ou versão de trilha inválida.' };
  return { ok: true, value: { v: 1, app: file.app, projectId: file.projectId,
    revision: file.revision, route: file.route, at: file.at } };
}
