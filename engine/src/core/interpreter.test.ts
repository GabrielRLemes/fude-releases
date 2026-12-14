import { describe, expect, it } from 'vitest';
import { createDemoProject, GraphBuilder } from './demo';
import { advance, frameOf, newRunState } from './interpreter';
import { stateAtNode } from './replay';
import type { Transition } from './types';

function story() {
  const project = createDemoProject();
  const g = new GraphBuilder('story', 'Cena', 'story');
  project.graphs = [g.graph];
  const start = g.node('start');
  const run = () => advance(project, newRunState(project, { graphId: 'story', nodeId: start }), { kind: 'continue' });
  return { project, g, start, run, characterId: project.characters[0]!.id };
}

describe('caminho de advance', () => {
  it('inclui o bloqueante, reinicia a cada chamada e não entra no save', () => {
    const { project, g, start, run } = story();
    const bg = g.node('background');
    const dialogue = g.node('dialogue');
    const end = g.node('end');
    g.chain(start, bg, dialogue, end);
    const ref = (nodeId: string) => ({ graphId: g.graph.id, nodeId });
    const first = run();
    expect(first.path).toEqual([start, bg, dialogue].map(ref));
    expect(first.state).not.toHaveProperty('path');
    expect(advance(project, first.state, { kind: 'continue' }).path).toEqual([ref(end)]);
    const initial = newRunState(project, ref(start));
    expect(advance(project, initial, { kind: 'continue' }, { stopAt: ref(bg) }).path).toEqual([ref(start), ref(bg)]);
    const limited = advance(project, initial, { kind: 'continue' }, { maxSteps: 1 });
    expect(limited.path).toEqual([ref(start)]);
    expect(advance(project, limited.state, { kind: 'continue' }).path).toEqual([]);
    g.graph.nodes[0]!.collapsed = true;
    g.graph.edges[0]!.points = [{ x: 2, y: 3 }];
    expect(run()).toEqual(first);
  });
});

describe('transições do palco', () => {
  it.each(['fade', 'slide', 'dissolve'] as const)('%s conserva saída só no quadro atual', kind => {
    const { project, g, start, run, characterId } = story();
    const transition = { kind, duration: 1.35 };
    const hide = g.node('hideCharacter', { characterId, transition });
    g.chain(start, g.node('background', { name: 'A' }), g.node('showCharacter', { characterId, transition }),
      g.node('dialogue'), g.node('background', { name: 'B', transition }), hide, g.node('dialogue'), g.node('end'));
    const first = run().state;
    expect(frameOf(first).motion?.entering).toEqual([characterId]);
    expect(first.characters[0]?.enter).toEqual(transition);
    const next = advance(project, first, { kind: 'continue' }).state;
    expect(next.characters).toEqual([]);
    expect(next.blocker?.kind).toBe('dialogue');
    expect(next.background?.transition).toEqual(transition);
    expect(frameOf(next).motion?.background?.name).toBe('A');
    const exits = [{ character: first.characters[0], transition }];
    expect(frameOf(next).motion?.exiting).toEqual(exits);
    const replay = stateAtNode(project, { graphId: g.graph.id, nodeId: hide });
    expect(frameOf(replay.after).motion?.exiting).toEqual(exits);
    expect(frameOf(JSON.parse(JSON.stringify(next))).motion).toBeUndefined();
    expect(frameOf(structuredClone(next)).motion).toBeUndefined();
    expect(frameOf(advance(project, next, { kind: 'continue' }).state).motion?.exiting).toEqual([]);
  });

  it.each([{ kind: 'none', duration: 2 }, { kind: 'slide', duration: 0 }] satisfies Transition[])('remove sem espera %o', transition => {
    const { g, start, run, characterId } = story();
    g.chain(start, g.node('showCharacter', { characterId }), g.node('hideCharacter', { characterId, transition }), g.node('end'));
    expect(frameOf(run().state)).toMatchObject({ characters: [], motion: { exiting: [] }, blocker: { kind: 'end' } });
  });

  it('reentrada no mesmo avanço cancela saída e mantém efeitos em ordem', () => {
    const { g, start, run, characterId } = story();
    const show = g.node('showCharacter', { characterId, quickFx: 'glow', quickIntensity: .8, quickSpeed: 2 });
    g.link(g.node('fxFlash', { color: '#994411', speed: 3 }), show, 'value', 'effects');
    g.chain(start, g.node('showCharacter', { characterId }), g.node('hideCharacter', { characterId }), show, g.node('end'));
    const frame = frameOf(run().state);
    expect(frame.motion?.exiting).toEqual([]);
    expect(frame.characters[0]?.effects).toEqual([
      { kind: 'flash', intensity: .5, color: '#994411', speed: 3 },
      { kind: 'glow', intensity: .8, speed: 2 },
    ]);
  });

  it.each(['shake', 'blur', 'flash', 'fade', 'fadeIn', 'wipe'])('cena e tela preservam %s e duração', kind => {
    const { g, start, run } = story();
    const effect = { kind, intensity: .75, duration: 1.25, color: '#445566' };
    g.chain(start, g.node('scene', { bgAssetId: 'a', enterFx: kind, enterIntensity: .75, enterColor: effect.color,
      enterDuration: 1.25, waitTransition: false }), g.node('screenEffect', effect), g.node('end'));
    const result = run();
    expect(result.state.background?.transition.kind).toBe('none');
    expect(result.events.filter(e => e.type === 'screenEffect')).toEqual(Array(2).fill({ type: 'screenEffect', effect }));
  });
});
