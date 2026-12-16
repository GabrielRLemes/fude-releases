import { beforeEach, expect, it, vi } from 'vitest';
import { routeUntil } from '../core/compare';
import { createDemoProject, GraphBuilder } from '../core/demo';
import { stateAtNode } from '../core/replay';
import { exploreRoutes, followRoute } from '../core/routes';
import type { Project } from '../core/types';
import { joinTrail } from '../preview/playTrail';
import { usePreviewSession, type Trail } from '../preview/previewSession';
import { closeTrail, endingSource, previewSource, setSides, useCompare, useOpened, type Opened, type Source } from './compareStore';
import { useRouteSearch } from './routeSearch';
import { useEditor } from './store';

const ref = (nodeId: string) => ({ graphId: 'g', nodeId });
/** fala que se repete sozinha ate n = 3, depois uma escolha que leva ao fim */
function project() {
  const p = createDemoProject();
  const g = new GraphBuilder('g', 'Cena', 'story');
  p.graphs = [g.graph];
  p.variables = [{ id: 'n', name: 'n', type: 'number', default: 0, isMemory: false }];
  const start = g.node('start'), line = g.node('dialogue', { text: 'de novo' });
  const add = g.node('setVariable', { varId: 'n', op: 'add', value: 1 });
  const cond = g.node('condition', { cond: { all: [{ varId: 'n', op: '>=', value: 3 }] } });
  const menu = g.node('choice', { options: [{ id: 'a', text: 'a' }, { id: 'b', text: 'b' }] });
  const end = g.node('end', { name: 'Fim' });
  g.chain(start, line, add, cond);
  g.link(cond, line, 'false');
  g.link(cond, menu, 'true');
  g.link(menu, end, 'out:a');
  g.link(menu, end, 'out:b');
  return { p, start, line, menu, end };
}
const open = (p: Project, name = 'teste') => useEditor.getState().openProject(name, p);
const opened = (s: Source, p: Project): Opened => ({ ...s, result: followRoute(p, s.route, s.at ?? undefined), projectId: p.meta.projectId, editVersion: 0 });
const C = useCompare.getState;

vi.stubGlobal('window', globalThis);
beforeEach(() => {
  setSides(null, null);
  useOpened.setState({ list: [] });
  useRouteSearch.setState({ projectId: null, result: null });
});

it('o caminho da prévia guarda a passagem exata pelo node e a escolha ainda aberta', () => {
  const { p, start, line, menu } = project();
  open(p);
  const whole = followRoute(p, { start: ref(start), picks: [] }, ref(menu));
  const steps = joinTrail(whole.trail, [whole.step!], { kind: 'continue' });
  const show = (n: number, from: Trail['from']) => usePreviewSession.setState({
    trail: { from, steps: steps.slice(0, n), target: steps[n - 1]!.ref, moments: [], projectId: p.meta.projectId, editVersion: 0 },
  });
  const second = steps.flatMap((s, i) => (s.ref.nodeId === line ? [i + 1] : []))[1]!;
  for (const from of ['play', 'route'] as const) {
    show(second, from);
    const s = previewSource(p)!;
    const r = followRoute(p, s.route, s.at!);
    expect(r.ok && r.after.vars.n).toBe(1);
    expect(r.trail).toHaveLength(second - 1);
  }
  show(steps.length, 'play');
  const s = previewSource(p)!;
  expect(s.route.picks).toEqual([]);
  expect(followRoute(p, s.route, s.at!).after.blocker).toMatchObject({ kind: 'choice' });
});

it('o caminho da prévia por busca leva ao mesmo quadro', () => {
  const { p, menu } = project();
  open(p);
  const res = stateAtNode(p, ref(menu));
  usePreviewSession.setState({ trail: { from: 'replay', steps: joinTrail(res.trail, res.step ? [res.step] : [], { kind: 'continue' }), target: ref(menu), moments: [], projectId: p.meta.projectId, editVersion: 0 } });
  const s = previewSource(p)!;
  setSides(s, s);
  expect(C().done!.a.ok).toBe(true);
  expect(C().done!.a.shots.at(-1)!.vars.n).toBe(3);
  const until = routeUntil(C().done!.a, s.route, 1);
  expect(followRoute(p, until.route, until.target).after.vars.n).toBe(1);
});

it('fechar a trilha ou abrir outro projeto esquece o que dependia deles', () => {
  const { p, start, end } = project();
  open(p);
  const s: Source = { key: 'file:1', name: 'x', route: { start: ref(start), picks: [{ ref: ref('choice'), optionId: 'a' }] }, at: ref(end) };
  useOpened.setState({ list: [opened(s, p)] });
  setSides(s, { ...s, key: 'file:2' });
  expect(C().done).not.toBeNull();
  closeTrail('file:1');
  expect(C()).toMatchObject({ a: null, b: { key: 'file:2' }, done: null });
  useOpened.setState({ list: [opened(s, p)] });
  // editar nao esquece; reabrir (a versao volta a 0) esquece
  useEditor.getState().commit('x', (d) => { d.meta.title = 'outro'; });
  expect(useOpened.getState().list).toHaveLength(1);
  open(p);
  expect(useOpened.getState().list).toHaveLength(0);
  expect(C().b).toBeNull();
});

it('abrir uma cópia do projeto na versão 0 não herda comparação, trilha nem busca', () => {
  const { p, start } = project();
  for (const name of ['copia', 'teste']) {
    open(p);
    const s: Source = { key: 'file:1', name: 'x', route: { start: ref(start), picks: [] }, at: null };
    useOpened.setState({ list: [opened(s, p)] });
    setSides(s, s);
    useRouteSearch.setState({ projectId: p.meta.projectId, editVersion: 0, result: exploreRoutes(p).step(Infinity) });
    open(structuredClone(p), name);
    expect(C().done).toBeNull();
    expect(useOpened.getState().list).toHaveLength(0);
    expect(useRouteSearch.getState().result).toBeNull();
  }
});

it('o final usa o caminho da busca atual, e não o de antes da edição', () => {
  const { p } = project();
  open(p);
  const search = () => {
    const now = useEditor.getState();
    useRouteSearch.setState({ projectId: p.meta.projectId, editVersion: now.editVersion, result: exploreRoutes(now.project!).step(Infinity) });
    return endingSource(useRouteSearch.getState().result!.endings[0]!);
  };
  const before = search();
  setSides(before, before);
  const taken = before.route.picks[0]!.optionId;
  useEditor.getState().commit('tira a opção', (d) => {
    const n = d.graphs[0]!.nodes.find((x) => x.type === 'choice')!;
    n.data.options = (n.data.options as { id: string }[]).filter((o) => o.id !== taken);
  });
  setSides(C().a, C().b);
  expect(C().done!.a.ok).toBe(false);
  search();
  setSides(C().a, C().b);
  expect(C().done!.a.ok).toBe(true);
  expect(C().a!.route.picks[0]!.optionId).not.toBe(taken);
});
