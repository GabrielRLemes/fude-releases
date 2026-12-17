import { bootRef, findNode, nodesOfType, startOf, targetsOf } from './graph';
import { uiText } from './i18n/ui';
import type { Blocker, GNode, GraphRef, Project } from './types';

type MenuResult =
  | { kind: 'wire'; targets: GraphRef[] }
  | { kind: 'newGame'; target: GraphRef | null }
  | { kind: 'screen'; block: Extract<Blocker, { kind: 'screen' }> };

/** Só o destino em branco permite escolher o primeiro capítulo automaticamente. */
export function menuStoryTarget(project: Project, node: GNode): GraphRef | null {
  const target = node.data.storyTarget as GraphRef | null;
  if (target != null) {
    const found = findNode(project, target);
    return found?.graph.kind === 'story' && found.node.type === 'start' ? target : null;
  }
  for (const graph of project.graphs) {
    if (graph.kind !== 'story') continue;
    const start = startOf(graph);
    if (start) return start;
  }
  return null;
}

/** Um fio sempre tem prioridade sobre a ação. Botões antigos só seguem fios. */
export function resolveMenuAction(project: Project, ref: GraphRef, buttonId: string): MenuResult {
  const found = findNode(project, ref);
  if (found?.node.type !== 'mainMenu') return { kind: 'wire', targets: [] };
  const { graph, node } = found;
  const targets = targetsOf(graph, node.id, 'out:' + buttonId);
  if (targets.length) return { kind: 'wire', targets };
  const buttons = node.data.buttons;
  const action = Array.isArray(buttons) ? buttons.find(b => b?.id === buttonId)?.action : undefined;
  if (action === 'newGame') return { kind: 'newGame', target: menuStoryTarget(project, node) };
  if (action !== 'continue' && action !== 'load' && action !== 'settings' && action !== 'quit')
    return { kind: 'wire', targets };
  const data = action === 'settings' ? { showTextSpeed: true, showAutoDelay: true, showVolumes: true } : {};
  const results = action === 'quit' ? [] : [{ id: action === 'continue' ? 'none' : 'back', label: uiText(project)('back') }];
  return { kind: 'screen', block: { kind: 'screen', ref, buttonId, screen: action, results, data } };
}

export function menuReturn(project: Project, ref: GraphRef): GraphRef | null {
  const menus = nodesOfType(project, 'mainMenu');
  const menu = menus.find(m => m.graph.id === ref.graphId) ?? menus[0];
  return menu ? { graphId: menu.graph.id, nodeId: menu.node.id } : bootRef(project);
}
