// Rotas no editor (etapas 16 e 21): nomes, motivo da quebra e levar a previa ao fim de um caminho exato.

import { getDef } from '../core/catalog';
import { findNode } from '../core/graph';
import type { FollowResult, Route, RoutePick } from '../core/routes';
import { stripMarkup } from '../core/text/markup';
import type { GraphRef, Project } from '../core/types';
import { usePreviewSession } from '../preview/previewSession';
import { summarize } from './Canvas';
import { reveal } from './layout/reveal';
import { useEditor } from './store';

export const nodeName = (project: Project, ref: GraphRef) => {
  const node = findNode(project, ref)?.node;
  if (!node) return 'node apagado';
  const about = summarize(project, node);
  return `${getDef(node.type)?.label ?? node.type}${about ? `: ${about}` : ''}`;
};
export const exitName = (project: Project, ref: GraphRef, exit: string) => {
  const node = findNode(project, ref)?.node;
  return stripMarkup(String((node && getDef(node.type)?.outputs(node.data).find((s) => s.id === exit)?.label) || exit));
};
export const pickName = (project: Project, p: RoutePick) => exitName(project, p.ref, `out:${p.optionId}`);

/** leva a previa ao fim do caminho exato */
export function showRoute(project: Project, route: Route, result: FollowResult, message: string) {
  const { editVersion, select } = useEditor.getState();
  // previa que nunca abriu ainda nao tem sessao deste projeto, e comecar uma apagaria o pedido
  const session = usePreviewSession.getState();
  if (session.projectId !== project.meta.projectId) session.reset(project.meta.projectId);
  reveal('preview', 'rightTop');
  if (result.at && findNode(project, result.at)) select(result.at, true);
  session.set({ travel: { result, start: route.start, message, playing: false, projectId: project.meta.projectId, editVersion } });
}

export function broken(project: Project, route: Route, r: Pick<FollowResult, 'why' | 'brokenAt'>): string {
  const n = (r.brokenAt ?? 0) + 1;
  if (r.why === 'start') return 'O começo desta trilha não existe mais no projeto.';
  const pick = route.picks[n - 1];
  if (!pick) return r.why === 'node' || r.why === 'stuck' ? 'As escolhas valem, mas a história não chega mais ao ponto onde a partida estava.' : 'As escolhas valem, mas a história deu voltas demais depois delas.';
  const which = `Escolha ${n} de ${route.picks.length}`;
  switch (r.why) {
    case 'node': return `${which}: a história não chega mais a ela. O node foi apagado ou o caminho mudou.`;
    case 'option': return `${which}: esta opção não existe mais.`;
    case 'hidden': return `${which}: a opção "${pickName(project, pick)}" agora fica escondida.`;
    case 'limit': return `${which}: a história deu voltas demais e parei de seguir.`;
    default: return `${which}: a história para antes de chegar lá.`;
  }
}
