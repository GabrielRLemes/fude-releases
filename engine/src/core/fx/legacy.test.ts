import { describe, expect, it } from 'vitest';
import { parseProject } from '../../../server/projectFiles';
import { advance, frameOf, newRunState } from '../interpreter';
import { validateSaveAgainstProject } from '../saveValidation';
import { createMemoryStorage, createSaveSystem } from '../systems';
import { DEFAULT_SAVE_CONFIG, storageKey } from '../systems/api';
import { validateProject } from '../validate';
import legacy from './legacy-0.7.0.json';

// Projeto e slot gerados com GraphBuilder, advance e save da 0.7.0 (04b015e).
// Os fios têm ordem inversa à de criação. O último brilho é o atalho, sem cor.
function openLegacy() {
  const project = parseProject(JSON.stringify(legacy.project));
  const graph = project.graphs[0]!;
  const show = graph.nodes.find(n => n.id === 'show')!;
  const run = () => advance(project, newRunState(project, { graphId: graph.id, nodeId: 'start' }), { kind: 'continue' }).state;
  return { project, graph, show, run };
}

describe('efeitos da 0.7.0', () => {
  it('abre projeto e slot com o mesmo quadro, sem alterar o projeto ou o slot', () => {
    const { project, run } = openLegacy();
    const { projectId, revision } = project.meta;
    const storage = createMemoryStorage();
    const key = storageKey(projectId, 'save', 'm1');
    const raw = JSON.stringify(legacy.slot);
    storage.set(key, raw);
    const saves = createSaveSystem({
      storage, projectId, revision, config: DEFAULT_SAVE_CONFIG,
      validate: record => validateSaveAgainstProject(record, project),
      describe: () => { throw new Error('A leitura não deve gerar um novo save.'); },
    });
    expect(validateProject(project).filter(i => i.severity === 'error' || i.message.includes('efeito'))).toEqual([]);
    const loaded = saves.load('m1');
    if (!loaded.ok) throw new Error(loaded.error.message);
    const frame = frameOf(run());
    expect(frame.characters[0]?.effects).toStrictEqual(legacy.slot.state.characters[0]!.effects);
    expect(frame).toEqual(frameOf(loaded.value));
    expect(loaded.value).toEqual(legacy.slot.state);
    expect(project).toEqual(legacy.project);
    expect(storage.get(key)).toEqual({ ok: true, value: raw });
  });

  it('reaplica os sete fios uma vez e limita o atalho por último na reentrada', () => {
    const { project, graph, show, run } = openLegacy();
    const first = run();
    graph.edges.find(e => e.source === 'line')!.target = show.id;
    Object.assign(show.data, { quickFx: 'float', quickIntensity: -1, quickSpeed: 10 });
    const frame = frameOf(advance(project, first, { kind: 'continue' }).state);
    expect(frame.characters).toHaveLength(1);
    expect(frame.characters[0]!.effects).toEqual([
      ...legacy.slot.state.characters[0]!.effects.slice(0, 7),
      { kind: 'float', intensity: 0, speed: 5 },
    ]);
    expect(first.characters[0]!.effects).toEqual(legacy.slot.state.characters[0]!.effects);
  });

  it('avisa nos nodes e ignora apenas os efeitos desconhecidos', () => {
    const { project, graph, show, run } = openLegacy();
    graph.nodes.find(n => n.id === 'fxTint')!.data.kind = 'futuro';
    show.data.quickFx = 'futuro';
    const issues = validateProject(project).filter(i => i.message.includes('desconhecido'));
    expect(issues.map(i => [i.severity, i.ref?.nodeId])).toEqual([['warning', 'show'], ['warning', 'fxTint']]);
    expect(run().characters[0]!.effects).toEqual(legacy.slot.state.characters[0]!.effects.filter(e => e.kind !== 'tint').slice(0, 6));
    for (const quickFx of ['none', undefined, 'flash', 'tint']) {
      show.data.quickFx = quickFx;
      expect(run().characters[0]!.effects).toHaveLength(6);
    }
  });
});
