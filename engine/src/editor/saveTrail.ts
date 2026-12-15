import { version } from '../../package.json';
import { routeFile } from '../core/routes';
import type { Project, RunState } from '../core/types';

/** grava as escolhas da partida num arquivo escolhido pelo autor (o Electron pergunta onde); false = nada a gravar */
export function saveTrail(project: Project, state: RunState): boolean {
  const data = routeFile(project, state, version);
  if (!data) return false;
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${project.meta.title.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'partida'}.fudetrilha`;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}
