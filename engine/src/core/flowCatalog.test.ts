import { expect, it } from 'vitest';
import { CATALOG } from './catalog';
import { createDemoProject, GraphBuilder } from './demo';
import { advance, frameOf, newRunState } from './interpreter';
import type { AdvanceInput } from './types';
import { validateProject } from './validate';

const cases = [...CATALOG.values()].flatMap(def => {
  const data = def.defaults();
  // Casos nasce sem saídas personalizadas. Exercitar duas delas e a saída "outro".
  if (def.type === 'switch') data.cases = [{ id: 'a', value: 1 }, { id: 'b', value: 2 }];
  return def.outputs(data).filter(s => s.kind === 'flow').flatMap(s => def.graphKinds.map(kind => ({
    graph: kind === 'story' ? 'História' : 'Sistema', label: def.label, output: s.label || 'saída única',
    kind, type: def.type, defaults: data, handle: s.id,
  })));
});

it.each(cases)('$graph | $label | $output', ({ kind, type, defaults, handle }) => {
  const project = createDemoProject();
  const story = new GraphBuilder('story', 'História', 'story');
  const system = new GraphBuilder('system', 'Sistema', 'system');
  project.graphs = [story.graph, system.graph];
  const actor = project.characters[0]!;
  const memory = project.variables.find(v => v.isMemory)!;
  const number = project.variables.find(v => v.type === 'number')!;
  const data = structuredClone(defaults);
  if ('characterId' in data) data.characterId = actor.id;
  if ('expressionId' in data) data.expressionId = actor.defaultExpressionId;
  if ('text' in data) data.text = 'Teste';
  if ('varId' in data) data.varId = type === 'forget' || type === 'remember' ? memory.id : number.id;
  if (type === 'setVariable') data.value = 1;
  if (type === 'playAudio') {
    // O núcleo só emite eventos. Nenhum arquivo é aberto ou reproduzido.
    project.assets.push({ id: 'som', kind: 'audio', file: 'som.ogg', name: 'Som' });
    data.assetId = 'som';
  }
  const id = handle.replace(/^out:/, '');
  const hidden = { all: [{ varId: memory.id, op: 'is', value: true }] };
  if (handle === 'fallback') data.options = [{ id: 'oculta', text: 'Oculta', cond: hidden }];
  if (handle === 'false') data.cond = hidden;
  if (type === 'switch') number.default = id === 'a' ? 1 : id === 'b' ? 2 : 0;

  const boot = system.node('gameBoot');
  const start = story.node('start');
  const newGame = system.node('newGame', { target: { graphId: story.graph.id, nodeId: start } });
  const join = story.node('dialogue', { text: 'Encontro' });
  story.link(join, story.node('end'));
  let first: string, second: string;
  if (kind === 'story') {
    system.link(boot, newGame);
    const source = type === 'start' ? start : story.node(type, data);
    if (source !== start) {
      if ('characterId' in data) story.chain(start, story.node('showCharacter', { characterId: actor.id }), source);
      else story.link(start, source);
    }
    for (const name of ['Ana', 'Bia']) project.characters.push({ ...actor, id: name, name });
    first = story.node('showCharacter', { characterId: 'Ana', x: 25 });
    second = story.node('showCharacter', { characterId: 'Bia', x: 75 });
    for (const branch of [first, second]) {
      story.link(source, branch, handle);
      story.link(branch, join);
    }
  } else {
    story.link(start, join);
    const source = type === 'gameBoot' ? boot : system.node(type, data);
    if (source !== boot) system.link(boot, source);
    // No Sistema só há telas e Novo jogo como destinos de fluxo.
    first = system.node('loadScreen');
    second = system.node('settingsScreen');
    for (const branch of [first, second]) {
      system.link(source, branch, handle);
      system.link(branch, newGame, 'back');
    }
  }
  expect(validateProject(project).filter(i => i.severity === 'error')).toEqual([]);

  let state = newRunState(project);
  function run(input: AdvanceInput) {
    const result = advance(project, state, input);
    expect(result.events.filter(e => e.type === 'error')).toEqual([]);
    expect(result.state.blocker?.kind).not.toBe('error');
    state = result.state;
    return result.path.map(ref => ref.nodeId);
  }
  let path = run({ kind: 'continue' });
  if (kind === 'system') {
    if (type !== 'gameBoot') path = run({ kind: 'screen', result: id });
    expect(path.at(-1)).toBe(first);
    expect(state.blocker).toMatchObject({ kind: 'screen', screen: 'load' });
    expect(run({ kind: 'screen', result: 'back' })).toEqual([second]);
    expect(state.blocker).toMatchObject({ kind: 'screen', screen: 'settings' });
    expect(run({ kind: 'screen', result: 'back' })).toEqual([newGame, start, join]);
  } else {
    if (state.blocker?.kind === 'choice') path = run({ kind: 'choose', optionId: id });
    else if (state.blocker?.ref?.nodeId !== join) path = run({ kind: 'continue' });
    expect(path.slice(-3)).toEqual([first, second, join]);
    expect(frameOf(state).characters.slice(-2).map(c => c.characterId)).toEqual(['Ana', 'Bia']);
  }
  expect(state.blocker).toMatchObject({ kind: 'dialogue', ref: { nodeId: join } });
  expect(state).not.toHaveProperty('fronts');
  expect(run({ kind: 'continue' })).toHaveLength(1);
  expect(state.blocker?.kind).toBe('end');
});
