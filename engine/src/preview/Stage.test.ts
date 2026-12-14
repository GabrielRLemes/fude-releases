import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { createDemoProject, GraphBuilder } from '../core/demo';
import { advance, frameOf, newRunState } from '../core/interpreter';
import { Stage } from './Stage';

it('still mostra a fala inteira sem digitação, animação, efeitos ou HUD', () => {
  const project = createDemoProject();
  const g = new GraphBuilder('g', 'G', 'story');
  project.graphs = [g.graph];
  const nodeId = g.node('start');
  g.chain(nodeId, g.node('showCharacter', { characterId: project.characters[0]!.id, quickFx: 'float' }),
    g.node('dialogue', { text: '[wave]Olá[/wave] mundo!' }));
  const result = advance(project, newRunState(project, { graphId: 'g', nodeId }), { kind: 'continue' });
  const html = renderToStaticMarkup(createElement(Stage, {
    project, frame: frameOf(result.state), still: true, editable: true, hudMock: true,
    screenEffects: [{ kind: 'flash', intensity: 1, duration: 1 }], effectsKey: 1, animKey: 1,
    cps: 20, assetUrl: () => null,
  }));
  expect(html).toContain('inert');
  expect(html).toContain('Olá mundo!');
  expect(html).not.toMatch(/typing|g-wave|fx-float|scr-flash|char-editable|next-arrow|dialogue-hud|animation:/);
});
