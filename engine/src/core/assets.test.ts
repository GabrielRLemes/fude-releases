import { assetIssues, assetUses, frameImages, upcomingImages } from './assets';
import { NODE_DEFS } from './catalog';
import { createDemoProject, GraphBuilder } from './demo';
import { advance, newRunState } from './interpreter';

function story() {
  const project = createDemoProject();
  const g = new GraphBuilder('g', 'Cena', 'story');
  project.graphs = [g.graph];
  project.assets = ['a', 'b', 'c'].map(id => ({ id, name: id + '.png', file: id + '.png', kind: 'image' }));
  const ch = project.characters[0]!;
  const start = g.node('start');
  const run = () => advance(project, newRunState(project, { graphId: 'g', nodeId: start }), { kind: 'continue' }).state;
  const bg = (assetId: string) => g.node('background', { assetId });
  return { project, g, ch, start, run, bg };
}

it('localiza todos os campos de arquivo do catálogo, expressões e referência', () => {
  const { project, g, ch } = story();
  const expected = [];
  for (const def of NODE_DEFS) {
    for (const f of def.fields) {
      if (f.type !== 'asset') continue;
      const assetId = def.type + '.' + f.key;
      const nodeId = g.node(def.type, { [f.key]: assetId, ...(def.type === 'sceneMask' && { shape: 'image' }), ...(def.type === 'particles' && { kind: 'image' }) });
      expected.push({ assetId, ref: { graphId: 'g', nodeId }, expects: f.assetKind ?? 'image' });
    }
  }
  ch.expressions[0]!.assetId = 'face';
  ch.identity = { sex: '', face: '', body: '', hair: '', outfit: '', refAssetId: 'ref' };
  expect(assetUses(project)).toMatchObject([...expected,
    { assetId: 'face', characterId: ch.id, expects: 'image' },
    { assetId: 'ref', characterId: ch.id, expects: 'image' },
  ]);
});

it('só carrega a imagem das partículas quando o tipo escolhido a utiliza', () => {
  const { project, g, start, run } = story();
  g.chain(start, g.node('particles', { kind: 'snow', assetId: 'b' }),
    g.node('particles', { kind: 'image', assetId: 'a' }), g.node('dialogue'));
  expect(assetUses(project).map(u => u.assetId)).toEqual(['a']);
  expect(frameImages(project, run())).toEqual(['a']);
});

describe('assetIssues', () => {
  it('agrupa usos no primeiro destino e distingue disco desconhecido de pasta vazia', () => {
    const { project, bg, ch } = story();
    const nodeId = bg('a');
    bg('a');
    ch.expressions[0]!.assetId = 'a';
    expect(assetIssues(project, new Set(['b.png', 'c.png']))).toMatchObject([
      { severity: 'warning', ref: { graphId: 'g', nodeId }, message: expect.stringContaining('Fundo e mais 2 lugares') },
    ]);
    expect(assetIssues(project, null)).toEqual([]);
    expect(assetIssues(project, new Set(project.assets.map(a => a.file)))).toEqual([]);
    expect(assetIssues(project, new Set(['a.png', 'b.png']))).toMatchObject([{ assetId: 'c' }]);
  });

  it('avisa sobre remoção e tipo errado mesmo sem listar o disco', () => {
    const { project, g, ch } = story();
    const nodeId = g.node('scene', { bgAssetId: 'a' });
    project.assets[0]!.kind = 'audio';
    ch.expressions[0]!.assetId = 'removido';
    expect(assetIssues(project, null)).toMatchObject([
      { ref: { nodeId }, message: expect.stringContaining('imagem') },
      { characterId: ch.id, message: expect.stringContaining('removido') },
    ]);
  });
});

it('seleciona imagens do fundo, atores e menu sem repetir nem incluir áudio ou id ausente', () => {
  const { project, g, ch, start, run, bg } = story();
  ch.expressions[0]!.assetId = 'b';
  g.chain(start, bg('a'), g.node('showCharacter', { characterId: ch.id }), g.node('mainMenu', { backgroundAssetId: 'c' }));
  const state = run();
  expect(frameImages(project, state)).toEqual(['a', 'b', 'c']);
  ch.expressions[0]!.assetId = 'a';
  expect(frameImages(project, state)).toEqual(['a', 'c']);
  project.assets.pop();
  project.assets[0]!.kind = 'audio';
  expect(frameImages(project, state)).toEqual([]);
});

describe('upcomingImages', () => {
  it('antecipa dois trechos após a fala sem mudar o estado', () => {
    const { project, g, start, run, bg } = story();
    g.chain(start, g.node('dialogue'), bg('a'), g.node('dialogue'), bg('b'), g.node('dialogue'), bg('c'), g.node('end'));
    const state = run();
    const before = structuredClone(state);
    expect(upcomingImages(project, state)).toEqual(['a', 'b']);
    expect(upcomingImages(project, state, 1)).toEqual(['a']);
    expect(state).toEqual(before);
  });

  it('antecipa cada opção visível', () => {
    const { project, g, start, run, bg } = story();
    const options = [{ id: 'a' }, { id: 'b' }, { id: 'c', cond: { all: [{ varId: 'inexistente', op: 'is' }] } }];
    const choice = g.node('choice', { options });
    g.link(start, choice);
    for (const { id } of options) {
      const node = bg(id);
      g.link(choice, node, 'out:' + id);
      g.link(node, g.node('end'));
    }
    expect(upcomingImages(project, run())).toEqual(['a', 'b']);
  });

  it('para em fim, laço sem pausa ou projeto inválido', () => {
    const { project, g, start, run, bg } = story();
    const dialogue = g.node('dialogue');
    const loop = bg('a');
    g.chain(start, dialogue, loop, loop);
    const state = run();
    expect(upcomingImages(project, state)).toEqual([]);
    g.graph.nodes.find(n => n.id === loop)!.type = 'end';
    const end = advance(project, state, { kind: 'continue' }).state;
    expect(end.blocker?.kind).toBe('end');
    expect(upcomingImages(project, end)).toEqual([]);
    project.graphs = [];
    expect(upcomingImages(project, state)).toEqual([]);
    expect(upcomingImages({ ...project, graphs: null! }, state)).toEqual([]);
  });
});
