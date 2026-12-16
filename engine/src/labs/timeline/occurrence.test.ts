import { expect, it } from 'vitest';
import { createDemoProject, GraphBuilder } from '../../core/demo';
import { otherPaths, retime } from '../../core/timing';
import { refKey } from '../../core/types';
import { walkChapter } from '../../core/walk';
import { buildTimeline, dotsAt, rowsOf, slotsOf } from './model';

const ref = (nodeId: string) => ({ graphId: 'a', nodeId });
function setup() {
  const p = createDemoProject();
  const g = new GraphBuilder('a', 'A', 'story');
  p.graphs = [g.graph];
  const start = g.node('start');
  const choice = g.node('choice', { options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }] });
  return { p, g, start, choice };
}

it('tremor seleciona o emissor e termina aberto na escolha, com slots locais', () => {
  const { p, g, start, choice } = setup();
  const line = g.node('dialogue'), shake = g.node('screenEffect', { duration: 10 });
  g.chain(start, line, shake, g.node('dialogue'), choice);
  g.link(choice, g.node('wait'), 'out:a');
  const walk = walkChapter(p, 'a');
  const tl = buildTimeline(walk, p);
  const clip = tl.tracks.find(t => t.kind === 'action')!.clips[0]!;
  expect(clip).toMatchObject({ ref: ref(shake), end: tl.walls[0], open: true, edit: { seconds: 10 } });
  expect(slotsOf(tl, walk, clip).map(s => s.t)).toEqual([0, tl.walls[0]]);
  const n = g.graph.nodes.find(n => n.id === clip.ref!.nodeId)!;
  Object.assign(n.data, retime(n, 0.3));
  expect(buildTimeline(walkChapter(p, 'a'), p).times).toEqual(tl.times);
});

it('conta três visitas sem duplicar o atraso nem misturar trechos', () => {
  const { p, g, start, choice } = setup();
  const fx = g.node('screenEffect'), line = g.node('dialogue', { delayBefore: 1 });
  g.chain(start, fx, line, choice);
  g.link(choice, fx, 'out:a');
  g.link(choice, g.node('end'), 'out:b');
  const walk = walkChapter(p, 'a', { choices: { [refKey(ref(choice))]: ['a', 'a', 'b'] } });
  const tl = buildTimeline(walk, p);
  const actions = tl.tracks.find(t => t.kind === 'action')!.clips;
  expect(actions.map(c => c.visit)).toEqual([1, 2, 3]);
  expect(tl.tracks.find(t => t.id === 'lines')!.clips.filter(c => c.ref?.nodeId === line)
    .map(c => [c.visit, c.edit?.seconds])).toEqual([1, 2, 3].flatMap(i => [[i, 1], [i, undefined]]));
  expect(slotsOf(tl, walk, actions[1]!).map(s => s.t)).toEqual([tl.walls[1]]);
});

it('outra opção alcança a junção, não o ramo exclusivo', () => {
  const { p, g, start, choice } = setup();
  const a = g.node('dialogue'), b = g.node('dialogue'), join = g.node('animate', { target: 'camera' });
  g.link(start, choice);
  g.link(choice, a, 'out:a');
  g.link(choice, b, 'out:b');
  g.chain(a, join, g.node('end'));
  g.link(b, join);
  const walk = walkChapter(p, 'a');
  expect(otherPaths(p, walk, ref(a))).toBe(false);
  expect(otherPaths(p, walk, ref(join))).toBe(true);
  expect(buildTimeline(walk, p).tracks.find(t => t.id === 'act:camera')!.clips[0]).toMatchObject({
    ref: ref(join), keys: [{ id: 'k1', t: 1 }], open: true,
  });
});

it('2 mil falas mantêm passos e ocorrências sem reexecutar o caminho', () => {
  const { p, g, start } = setup();
  g.chain(start, ...Array.from({ length: 2000 }, () => g.node('dialogue')), g.node('end'));
  const walk = walkChapter(p, 'a', { limit: 2001, maxSteps: 3000 });
  expect(walk.shots).toHaveLength(2001);
  expect(buildTimeline(walk, p).times).toHaveLength(2001);
});

it('identifica presença, áudio e a saída escolhida no primeiro slot do ramo', () => {
  const { p, g, start, choice } = setup();
  const line = g.node('dialogue'), show = g.node('showCharacter', { characterId: p.characters[0]!.id });
  const music = g.node('playAudio', { channel: 'music', assetId: 'm' });
  const voice = g.node('playAudio', { channel: 'voice', assetId: 'v' });
  g.link(start, choice);
  g.link(choice, line, 'out:a');
  g.chain(line, show, music, voice, g.node('dialogue'), g.node('end'));
  const walk = walkChapter(p, 'a');
  const tl = buildTimeline(walk, p);
  const first = (id: string) => tl.tracks.find(t => t.id === id)!.clips[0]!;
  expect(first('music').ref).toEqual(ref(music));
  expect(first('sounds').ref).toEqual(ref(voice));
  expect(first('ch:' + p.characters[0]!.id).ref).toEqual(ref(show));
  expect(slotsOf(tl, walk, first('music'))[0]).toEqual({ after: ref(choice), handle: 'out:a', t: 2 });
});

it('losangos: no instante exato quando cabem, sempre separados e dentro do clipe', () => {
  expect(dotsAt([0.5, 1, 2], 100, 300, true)).toEqual([50, 100, 200]);
  expect(dotsAt([0, 0.25], 40, 47, false)).toEqual([10, 26]); // cenario do Codex (r4)
  expect(dotsAt([0, 0.01, 0.02], 40, 40, true)).toBeNull();
  const sets = [[0, 0.25], [0, 0.01, 0.02, 3], [1.18, 1.19, 1.2], [0.6], [0, 1.2], [0.5, 0.51, 0.9, 1.19, 1.2]];
  for (const times of sets) for (const pps of [6, 16, 40, 97, 240]) for (const loose of [true, false]) {
    const width = times.at(-1)! * pps;
    const at = dotsAt(times, pps, width, loose);
    if (!at) continue;
    at.forEach((x, i) => {
      expect(x).toBeGreaterThanOrEqual(10);
      expect(x).toBeLessThanOrEqual(loose ? width + 1 : width - 10);
      if (i) expect(x - at[i - 1]!).toBeGreaterThanOrEqual(16 - 1e-9);
    });
  }
});

it('efeitos juntos ficam em linhas separadas, com a duracao inteira', () => {
  const project = createDemoProject();
  const g = new GraphBuilder('a', 'A', 'story');
  project.graphs = [g.graph];
  const fx = (duration: number) => g.node('screenEffect', { kind: 'shake', duration });
  g.chain(g.node('start'), fx(1), fx(5), fx(2), g.node('dialogue', { text: 'a' }), fx(1), g.node('dialogue', { text: 'b' }), g.node('end'));
  const tl = buildTimeline(walkChapter(project, 'a'), project);
  const track = tl.tracks.find((t) => t.id === 'act:fx')!;
  const next = tl.times[1]!.start;
  expect(track.clips.map((c) => c.end)).toEqual([Math.min(1, next), next, Math.min(2, next), next + 1]);
  expect(rowsOf(track)).toEqual([0, 1, 2, 0]);
});
