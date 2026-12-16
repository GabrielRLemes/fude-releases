// Comparar rotas (etapa 21): as duas rotas pedidas, as trilhas abertas e o resultado. So memoria da sessao.

import { create } from 'zustand';
import { compareWalks, walkRoute, type Comparison, type RouteWalk } from '../core/compare';
import { findNode } from '../core/graph';
import { targetStep, type EndingResult, type FollowResult, type Route } from '../core/routes';
import { refKey, type GraphRef, type Project } from '../core/types';
import { picksOf } from '../preview/playTrail';
import { usePreviewSession } from '../preview/previewSession';
import { reveal } from './layout/reveal';
import { useRouteSearch } from './routeSearch';
import { useEditor } from './store';

/** de onde veio a rota: a chave reconhece o mesmo final ou a mesma trilha nas listas */
export interface Source { key: string; name: string; route: Route; at: GraphRef | null }
export interface Opened extends Source { result: FollowResult; projectId: string; editVersion: number }
export const MAX_OPENED = 6;
/** trilhas abertas: ficam na sessao, o painel pode ser trocado de lugar */
export const useOpened = create<{ list: Opened[] }>(() => ({ list: [] }));

export interface Compared {
  /** o projeto como era na hora: as miniaturas continuam certas depois de uma edicao */
  project: Project;
  editVersion: number;
  a: RouteWalk;
  b: RouteWalk;
  diff: Comparison;
}
interface CompareState { projectId: string | null; a: Source | null; b: Source | null; done: Compared | null }
export const useCompare = create<CompareState>(() => ({ projectId: null, a: null, b: null, done: null }));

const END = 'end:';
export const endingSource = (e: EndingResult): Source => ({ key: END + refKey(e.ref), name: e.name || 'Final sem nome', route: e.route!, at: e.ref });
/** o final segue o caminho que a busca atual achou: o de antes pode nem existir mais */
function fresh(s: Source | null, project: Project, editVersion: number): Source | null {
  const search = useRouteSearch.getState();
  if (!s?.key.startsWith(END) || search.projectId !== project.meta.projectId || search.editVersion !== editVersion) return s;
  const now = search.result?.endings.find((e) => e.route && END + refKey(e.ref) === s.key);
  return now ? endingSource(now) : s;
}

function walk(project: Project, { route, at }: Source): RouteWalk {
  const exact = walkRoute(project, route, at ?? undefined);
  if (exact.ok || route[targetStep] === undefined) return exact;
  // nodes novos antes do alvo mudam a conta de passos: vale a primeira passagem por ele
  const loose = walkRoute(project, { start: route.start, picks: route.picks }, at ?? undefined);
  return loose.ok ? loose : exact;
}

export function setSides(one: Source | null, two: Source | null) {
  const { project, editVersion } = useEditor.getState();
  if (!project) return;
  const a = fresh(one, project, editVersion), b = fresh(two, project, editVersion);
  let done: Compared | null = null;
  if (a && b) {
    const x = walk(project, a), y = walk(project, b);
    done = { project, editVersion, a: x, b: y, diff: compareWalks(project, x, y) };
  }
  useCompare.setState({ projectId: project.meta.projectId, a, b, done });
}

/** as rotas deste projeto (trocar de projeto esquece as do outro) */
export function sides(s: CompareState, project: Project | null): CompareState {
  return project && s.projectId === project.meta.projectId ? s : { projectId: null, a: null, b: null, done: null };
}

/** botao "Comparar" das listas: o primeiro clique e a rota A, o segundo a B; com as duas prontas, comeca outra */
export function compareWith(source: Source) {
  const { a, b } = sides(useCompare.getState(), useEditor.getState().project);
  if (a?.key === source.key && !b) return setSides(null, null);
  if (!a || b) return setSides(source, null);
  setSides(a, source);
  reveal('compare', 'bottomB');
}

/** fechar a trilha tambem a tira da comparacao */
export function closeTrail(key: string) {
  useOpened.setState((s) => ({ list: s.list.filter((t) => t.key !== key) }));
  const { a, b } = sides(useCompare.getState(), useEditor.getState().project);
  if (a?.key === key || b?.key === key) setSides(a?.key === key ? null : a, b?.key === key ? null : b);
}

// projeto aberto de novo, copia ou outro: editVersion volta a 0 e um resultado antigo pareceria atual
useEditor.subscribe((now, before) => {
  if (now.opens === before.opens) return;
  useOpened.setState({ list: [] });
  useCompare.setState({ projectId: null, a: null, b: null, done: null });
});

let shots = 0;
/** o caminho que esta na previa agora, se ele veio de um Inicio */
export function previewSource(project: Project): Source | null {
  const { trail } = usePreviewSession.getState();
  if (!trail || trail.why || trail.from === 'isolated' || trail.projectId !== project.meta.projectId || trail.editVersion !== useEditor.getState().editVersion) return null;
  const start = trail.steps[0]?.ref;
  if (!start || findNode(project, start)?.node.type !== 'start') return null;
  const at = trail.from === 'play' ? trail.steps.at(-1)!.ref : trail.target;
  // o passo exato: sem escolha no meio, o alvo pode ser a segunda passagem pelo mesmo node
  const step = trail.steps.map((s) => refKey(s.ref)).lastIndexOf(refKey(at)) + 1;
  return { key: `preview:${++shots}`, name: 'Caminho da prévia', route: { start, picks: picksOf(trail.steps), ...(step && { [targetStep]: step }) }, at };
}
