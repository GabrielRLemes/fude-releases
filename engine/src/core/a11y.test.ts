import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createSafeProjects } from '../../server/fsSafe';
import { altOf, sceneAlt, spokenOf } from './a11y';
import { createDemoProject } from './demo';
import { frameOf, newRunState } from './interpreter';

const ref = { graphId: 'g', nodeId: 'n' };

it('lê a fala completa, opções numeradas e erros sem marcação', () => {
  const p = createDemoProject();
  const run = newRunState(p);
  expect(spokenOf(p, run)).toBeNull();
  run.blocker = { kind: 'dialogue', text: '[b]Olá[/b][pause=1]', ref, style: null, speed: 1, speakerName: 'Ana', speakerId: null };
  expect(spokenOf(p, run)).toBe('Ana: Olá');
  run.blocker = { kind: 'choice', ref, options: [{ id: 'a', text: '[i]Sim[/i]' }, { id: 'b', text: 'Não' }] };
  expect(spokenOf(p, run)).toBe('1. Sim\n2. Não');
  run.blocker = { kind: 'error', ref, message: 'Ops' };
  expect(spokenOf(p, run)).toBe('Ops');
});

it('com o nome escondido na caixa, só nomeia quem está à vista', () => {
  const p = createDemoProject();
  const actor = p.characters[0]!;
  const hud = p.graphs.flatMap(g => g.nodes).find(n => n.type === 'hudConfig')!;
  hud.data.speakerStyle = 'hidden';
  const run = newRunState(p);
  run.blocker = { kind: 'dialogue', text: 'Quem sou eu?', ref, style: null, speed: 1, speakerName: actor.name, speakerId: actor.id };
  expect(spokenOf(p, run)).toBe('Quem sou eu?');
  const c = { characterId: actor.id, expressionId: null, x: 50, y: 100, scale: 1, flip: false, effects: [] as { kind: 'silhouette'; intensity: number; speed: number }[],
    enter: { kind: 'none' as const, duration: 0 }, source: ref };
  run.characters = [c];
  expect(spokenOf(p, run)).toBe(`${actor.name}: Quem sou eu?`);
  c.effects = [{ kind: 'silhouette', intensity: 1, speed: 1 }];
  expect(spokenOf(p, run)).toBe('Quem sou eu?');
});

it('só descreve entradas, fundo novo e expressão alterada', () => {
  const p = createDemoProject();
  const actor = p.characters[0]!, expression = actor.expressions[0]!;
  p.assets.push({ id: 'bg', name: 'bg', file: 'bg.png', kind: 'image', alt: 'Praia' },
    { id: 'art', name: 'art', file: 'art.png', kind: 'image', alt: 'Aiko sorri' });
  expression.assetId = 'art';
  const frame = frameOf(newRunState(p));
  const transition = { kind: 'none' as const, duration: 0 };
  frame.background = { assetId: 'bg', name: 'bg', transition };
  frame.characters.push({ characterId: actor.id, expressionId: expression.id, x: 50, y: 100, scale: 1,
    flip: false, effects: [], enter: transition, source: ref });
  expect(sceneAlt(p, frame)).toBe('Praia. Aiko sorri');
  expect(sceneAlt(p, frame, structuredClone(frame))).toBe('');
  const before = structuredClone(frame);
  frame.characters[0]!.expressionId = actor.expressions[1]!.id;
  expect(sceneAlt(p, frame, before)).toBe('Aiko, feliz');
  const dark = structuredClone(frame);
  dark.characters[0]!.effects = [{ kind: 'silhouette', intensity: 1, speed: 1 }];
  expect(sceneAlt(p, dark)).toBe('Praia. Silhueta');
  expect(sceneAlt(p, frame, dark)).toBe('Aiko, feliz');
  expect(altOf(p, actor.id, null)).toBe('Aiko');
});

it('preserva alt em .feng e cópia, em pasta temporária', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'fude-alt-'));
  try {
    const store = createSafeProjects(join(tmp, 'projects'));
    const p = createDemoProject();
    const ref = store.create('Demo', p);
    p.assets.push({ id: 'art', name: 'Arte', alt: 'Céu azul', ...store.writeAsset(ref, 'a.png', Buffer.from('png')) });
    store.writeProject(ref, JSON.stringify(p));
    const file = join(tmp, 'p.feng');
    await store.exportPackage(ref, file);
    for (const id of [ref, store.duplicate(ref, 'Outra'), store.importFile(file)]) {
      expect(store.load(id)).toMatchObject({ project: { formatVersion: 1, assets: p.assets } });
    }
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
