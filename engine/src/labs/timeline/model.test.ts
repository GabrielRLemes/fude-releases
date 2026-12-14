import { expect, it } from 'vitest';
import { createDemoProject, GraphBuilder } from '../../core/demo';
import { walkChapter } from '../../core/walk';
import { buildTimeline, shotDuration } from './model';

it('monta faixas contiguas no tempo estimado do caminho', () => {
  const project = createDemoProject();
  const tl = buildTimeline(walkChapter(project, project.graphs[0]!.id), project);
  expect(tl.duration).toBeGreaterThan(0);
  expect(tl.times.length).toBeGreaterThan(0);
  // cada shot comeca onde o anterior termina
  tl.times.forEach((t, i) => i && expect(t.start).toBeCloseTo(tl.times[i - 1]!.end));
  expect(tl.times.at(-1)!.end).toBeCloseTo(tl.duration);
  const ids = tl.tracks.map((t) => t.id);
  expect(ids).toContain('lines');
  expect(ids).toContain('scene');
  // spans fechados e dentro da duracao
  for (const tr of tl.tracks) for (const c of tr.clips) {
    expect(c.end).toBeGreaterThanOrEqual(c.start);
    expect(c.end).toBeLessThanOrEqual(tl.duration + 1e-9);
  }
  const lines = tl.tracks.find((t) => t.id === 'lines')!;
  expect(lines.clips.length).toBe(tl.times.length);
});

it('espera usa os segundos; fala tem duracao minima', () => {
  const project = createDemoProject();
  const g = new GraphBuilder('a', 'A', 'story');
  project.graphs = [g.graph];
  g.chain(g.node('start'), g.node('wait', { seconds: 3 }), g.node('dialogue', { text: 'Oi' }), g.node('end'));
  const { shots } = walkChapter(project, 'a');
  const wait = shots.find((s) => s.kind === 'wait')!;
  const line = shots.find((s) => s.kind === 'dialogue')!;
  expect(shotDuration(wait)).toBe(3);
  expect(shotDuration(line)).toBeGreaterThanOrEqual(1.2);
  const tl = buildTimeline({ graphId: 'a', shots, unreached: [] }, project);
  expect(tl.tracks.find((t) => t.id === 'lines')!.clips.map((c) => c.kind)).toEqual(['wait', 'line', 'end']);
});

it('fundos homonimos com ids diferentes viram clipes separados', () => {
  const project = createDemoProject();
  const g = new GraphBuilder('a', 'A', 'story');
  project.graphs = [g.graph];
  const bgs = [
    { id: 'img1', kind: 'image' as const, name: 'Rua', file: 'a.png' },
    { id: 'img2', kind: 'image' as const, name: 'Rua', file: 'b.png' },
  ];
  project.assets.push(...bgs);
  g.chain(g.node('start'), g.node('background', { assetId: bgs[0]!.id }), g.node('dialogue', { text: 'a' }),
    g.node('background', { assetId: bgs[1]!.id }), g.node('dialogue', { text: 'b' }), g.node('end'));
  const tl = buildTimeline(walkChapter(project, 'a'), project);
  expect(tl.tracks.find((t) => t.id === 'bg')?.clips.length).toBe(2);
});
