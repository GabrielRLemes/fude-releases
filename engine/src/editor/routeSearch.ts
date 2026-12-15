// Busca de finais (etapa 16): roda o explorador do core em fatias curtas e guarda o resultado na sessao. Nunca vai para o projeto.

import { create } from 'zustand';
import { exploreRoutes, type Exploration, type Explorer } from '../core/routes';
import { refKey, type GraphRef } from '../core/types';
import { useEditor } from './store';

interface RouteSearch {
  projectId: string | null;
  /** versao do projeto em que a busca rodou */
  editVersion: number;
  result: Exploration | null;
  running: boolean;
  /** apaga no grafo o que a busca nao alcancou */
  onGraph: boolean;
}

const idle = { projectId: null, editVersion: 0, result: null, running: false };
export const useRouteSearch = create<RouteSearch>(() => ({ ...idle, onGraph: false }));
const { getState: S, setState: put } = useRouteSearch;

/** tempo de trabalho por fatia: cabe num quadro com folga */
const SLICE = 10;
const REPORT = 250;
/** "Procurar mais" soma isto ao limite de passos */
export const MORE = 200_000;

let explorer: Explorer | null = null;
let timer = 0;

function halt() {
  window.clearTimeout(timer);
  if (explorer && S().running) put({ result: explorer.stop(), running: false });
}

function run() {
  put({ running: true });
  let told = performance.now();
  const slice = () => {
    const result = explorer!.step(SLICE);
    const over = result.status !== 'running';
    if (over || performance.now() - told > REPORT) {
      told = performance.now();
      put({ result, running: !over });
    }
    if (!over) timer = window.setTimeout(slice);
  };
  timer = window.setTimeout(slice);
}

export function startSearch() {
  const { project, editVersion } = useEditor.getState();
  if (!project) return;
  halt();
  explorer = exploreRoutes(project);
  put({ projectId: project.meta.projectId, editVersion, result: null });
  run();
}

/** continua de onde parou, com mais passos */
export function searchMore() {
  if (!explorer || S().running) return;
  explorer.more(MORE);
  run();
}

export const stopSearch = halt;

// editar no meio da busca: ela responderia sobre o projeto antigo. Outro projeto: comeca vazio.
useEditor.subscribe((now, before) => {
  if (!S().projectId || (now.project === before.project && now.editVersion === before.editVersion)) return;
  if (now.project?.meta.projectId !== S().projectId) {
    halt();
    explorer = null;
    put(idle);
  } else if (now.editVersion !== S().editVersion) halt();
});

/** resultado que ainda vale para o projeto como esta agora */
export const useFreshSearch = (): Exploration | null => {
  const version = useEditor((s) => s.editVersion);
  return useRouteSearch((s) => (s.editVersion === version ? s.result : null));
};

export const exitKey = (ref: GraphRef, handle: string) => `${refKey(ref)}|${handle}`;
