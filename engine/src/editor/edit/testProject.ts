import { createEmptyProject } from '../../core/demo';

/** Para testes de edição que começam só com os dois pontos de partida. */
export function bareProject() {
  const project = createEmptyProject();
  for (const graph of project.graphs) {
    graph.nodes = graph.nodes.filter(n => n.type === 'start' || n.type === 'gameBoot');
    graph.edges = [];
  }
  return project;
}
