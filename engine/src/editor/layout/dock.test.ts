import { describe, expect, it } from 'vitest';
import { dragGap, dropAt, fitFloat, HEAD, layoutBoxes, STRIP } from './geometry';
import { areaOf, canCollapse, closePanel, defaultLayout, dockFloat, leavesOf, movePanel, openPanel, setCollapsed, validateLayout, WORKSPACES, type Dock, type Drop, type LayoutState, type PanelId, type Split } from './model';

/** "row(left center(main bottom(...)))" com as abas, para comparar a arvore de uma vez */
const show = (d: Dock | null): string => (!d ? '-' : d.kind === 'leaf' ? d.tabs.join('+') : `${d.dir}(${d.kids.map(show).join(' | ')})`);
const panels = (l: LayoutState) => [...leavesOf(l.root), ...l.floats].flatMap((h) => h.tabs).sort();
const W = 1900, H = 950;
/** nada perdido nem repetido, tudo dentro da bancada, sem sobreposicao entre folhas */
function sound(l: LayoutState, w = W, h = H) {
  expect(panels(l)).toEqual([...new Set(panels(l))]);
  expect(validateLayout(JSON.parse(JSON.stringify(l)))).toEqual(l);
  const boxes = [...layoutBoxes(l, w, h).leaves.values()];
  for (const b of boxes) {
    expect(b.x).toBeGreaterThanOrEqual(-0.01);
    expect(b.y).toBeGreaterThanOrEqual(-0.01);
    expect(b.x + b.w).toBeLessThanOrEqual(w + 0.01);
    expect(b.y + b.h).toBeLessThanOrEqual(h + 0.01);
  }
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) =>
    expect(a.x + a.w <= b.x + 0.01 || b.x + b.w <= a.x + 0.01 || a.y + a.h <= b.y + 0.01 || b.y + b.h <= a.y + 0.01).toBe(true)));
}
const L = defaultLayout();
const LEFT = 'chapters+assets+characters+variables+palette+gameUi';

describe('mover abas', () => {
  it('faz os quatro pedidos do diretor', () => {
    const half = movePanel(L, 'assets', { at: 'edge', id: 'left', side: 'bottom' });
    expect(show(half.root)).toContain('col(chapters+characters+variables+palette+gameUi | assets)');
    const between = movePanel(L, 'assets', { at: 'edge', id: 'bottomA', side: 'left' });
    expect(show(between.root)).toContain('row(assets | problems+path+endings | script+translate+compare)');
    const column = movePanel(L, 'assets', { at: 'gap', id: 'cols', index: 1 });
    expect(show(column.root)).toMatch(/^row\(chapters\+characters\+variables\+palette\+gameUi \| assets \| col/);
    const joined = movePanel(L, 'problems', { at: 'tabs', id: 'left' });
    expect(show(joined.root)).toContain(`${LEFT}+problems`);
    expect(areaOf(joined, 'problems')).toBe('left');
    const free = movePanel(L, 'assets', { at: 'float', x: 300, y: 200 });
    expect(free.floats).toMatchObject([{ tabs: ['assets'], active: 'assets', x: 300, y: 200 }]);
    for (const l of [half, between, column, joined, free]) { sound(l); expect(panels(l)).toEqual(panels(L)); }
  });

  it('reordena na barra contando a propria aba', () => {
    const at = (index: number) => leavesOf(movePanel(L, 'assets', { at: 'tabs', id: 'bottomB', index }).root).find((f) => f.id === 'bottomB')!.tabs;
    expect(at(1)).toEqual(['script', 'assets', 'translate', 'compare']);
    const own = (p: PanelId, index: number) => leavesOf(movePanel(L, p, { at: 'tabs', id: 'bottomB', index }).root).find((f) => f.id === 'bottomB')!.tabs;
    expect(own('script', 2)).toEqual(['translate', 'script', 'compare']);
    expect(own('compare', 0)).toEqual(['compare', 'script', 'translate']);
    expect(own('script', 1)).toEqual(['script', 'translate', 'compare']);
  });

  it('a unica aba de uma folha: sem efeito no proprio lugar, inteira para outro', () => {
    const solo = closePanel(closePanel(L, 'path'), 'endings');
    const still: Drop[] = [{ at: 'edge', id: 'bottomA', side: 'left' }, { at: 'tabs', id: 'bottomA', index: 1 }, { at: 'gap', id: 'bottom', index: 1 }];
    for (const d of still) expect(movePanel(solo, 'problems', d)).toBe(solo);
    const up = movePanel(solo, 'problems', { at: 'gap', id: 'center', index: 1 });
    expect(show(up.root)).toContain('col(graph | problems | script+translate+compare)');
    expect(areaOf(up, 'problems')).toBe('bottomA');
    sound(up);
    // o que abre na casa dela a segue
    expect(areaOf(openPanel(up, 'endings'), 'endings')).toBe('bottomA');
  });

  it('flutuante: junta, volta para casa e a ultima aba nao deixa janela vazia', () => {
    let l = movePanel(L, 'inspector', { at: 'float', x: 10, y: 10 });
    const id = l.floats[0]!.id;
    l = movePanel(l, 'assets', { at: 'tabs', id });
    expect(l.floats[0]!.tabs).toEqual(['inspector', 'assets']);
    const back = dockFloat(l, id);
    expect(back.floats).toEqual([]);
    expect(areaOf(back, 'assets')).toBe('left');
    expect(show(back.root)).toContain('col(preview | inspector)');
    sound(back);
  });
});

it('fechar tudo e reabrir pelo menu recompoe os lugares', () => {
  let l = L;
  for (const p of panels(L)) l = closePanel(l, p);
  expect(l.root).toBeNull();
  for (const p of ['inspector', 'graph', 'script', 'preview', 'problems', 'chapters'] as const) { l = openPanel(l, p); sound(l); }
  expect(show(l.root)).toBe('row(chapters | col(graph | row(problems | script)) | col(preview | inspector))');
});

describe('recolher', () => {
  it('coluna vira faixa; faixa de baixo fecha junta; o ultimo aberto nao fecha', () => {
    const g = layoutBoxes(setCollapsed(setCollapsed(L, 'left', true), 'bottomA', true), W, H);
    expect(g.leaves.get('left')).toMatchObject({ w: STRIP, shape: 'strip' });
    for (const id of ['bottomA', 'bottomB']) expect(g.leaves.get(id)).toMatchObject({ h: HEAD, shape: 'head' });
    const right = setCollapsed(L, 'rightTop', true);
    expect(canCollapse(right, 'rightBottom')).toBe(false);
    expect(setCollapsed(right, 'rightBottom', true)).toBe(right);
    expect(canCollapse(right, 'rightTop')).toBe(true);
    // fechou a que estava aberta: a recolhida abre para nao sobrar buraco
    const left = closePanel(right, 'inspector');
    expect(leavesOf(left.root).find((f) => f.id === 'rightTop')!.collapsed).toBe(false);
  });
  it('dividir um lado da faixa de baixo deixa cada parte recolher sozinha, e nada se perde ao abrir', () => {
    let l = movePanel(L, 'path', { at: 'edge', id: 'bottomA', side: 'bottom' });
    const low = areaOf(l, 'path')!;
    l = setCollapsed(l, low, true);
    l = setCollapsed(l, 'bottomB', true);
    sound(l);
    l = setCollapsed(l, 'bottomB', false);
    expect(leavesOf(l.root).find((f) => f.id === low)!.collapsed).toBe(true);
  });
  it('abrir um painel na faixa fechada abre a faixa inteira', () => {
    const l = openPanel(setCollapsed(L, 'bottomA', true), 'script');
    expect(leavesOf(l.root).every((f) => !f.collapsed)).toBe(true);
  });
});

describe('divisorias', () => {
  const cols = (l: LayoutState) => (l.root as Split).sizes;
  it('so as vizinhas mudam; o minimo segura e depois recolhe; puxar de volta abre', () => {
    const g = layoutBoxes(L, W, H);
    const l = dragGap(L, g, 'cols', 1, 100);
    expect(g.kids.get('cols')![0]! + 100).toBeCloseTo(layoutBoxes(l, W, H).kids.get('cols')![0]!, 0);
    expect(cols(l)[2]).toBeCloseTo(cols(L)[2]!, 1);
    expect(layoutBoxes(dragGap(L, g, 'cols', 1, -200), W, H).leaves.get('left')!.w).toBeCloseTo(150, 0);
    const shut = dragGap(L, g, 'cols', 1, -300);
    expect(layoutBoxes(shut, W, H).leaves.get('left')!.shape).toBe('strip');
    expect(cols(shut)).toEqual(cols(L));
    const open = dragGap(shut, layoutBoxes(shut, W, H), 'cols', 1, 250);
    expect(layoutBoxes(open, W, H).leaves.get('left')!.w).toBeCloseTo(284, 0);
  });
  it('janela minuscula aperta todos sem sair da bancada', () => {
    for (const ws of Object.values(WORKSPACES)) for (const [w, h] of [[640, 400], [300, 200], [1024, 600]] as const) sound(validateLayout(ws.layout)!, w, h);
    expect(fitFloat({ x: 5000, y: 5000, w: 900, h: 900 }, 800, 500)).toEqual({ x: 0, y: 0, w: 800, h: 500 });
  });
});

describe('onde solta', () => {
  const g = layoutBoxes(L, W, H);
  const say = (x: number, y: number, p: PanelId = 'assets', l = L) => dropAt(l, layoutBoxes(l, W, H), x, y, p, () => 0)!.drop;
  it('barra junta, beirada divide, divisoria encaixa, borda da bancada pega o lado inteiro, miolo flutua', () => {
    const left = g.leaves.get('left')!, prob = g.leaves.get('bottomA')!, graph = g.leaves.get('main')!;
    expect(say(left.x + 60, 5, 'problems')).toEqual({ at: 'tabs', id: 'left', index: 0 });
    expect(say(left.x + left.w / 2, left.h - 30)).toEqual({ at: 'edge', id: 'left', side: 'bottom' });
    expect(say(prob.x + 25, prob.y + prob.h / 2)).toEqual({ at: 'edge', id: 'bottomA', side: 'left' });
    expect(say(left.w + 2, 400)).toEqual({ at: 'gap', id: 'cols', index: 1 });
    expect(say(3, 400)).toEqual({ at: 'root', side: 'left' });
    expect(say(W / 2, H + 20)).toEqual({ at: 'root', side: 'bottom' });
    expect(say(W / 2, -10)).toEqual({ at: 'root', side: 'top' });
    expect(say(graph.x + graph.w / 2, graph.y + graph.h / 2)).toMatchObject({ at: 'float' });
  });
  it('painel baixo ainda divide em cima, e recolhido recebe a aba', () => {
    const low = dragGap(L, g, 'center', 1, H);
    const shut = setCollapsed(L, 'bottomA', true);
    const b = layoutBoxes(shut, W, H).leaves.get('bottomB')!;
    expect(say(b.x + 40, b.y + 10, 'assets', shut)).toMatchObject({ at: 'tabs', id: 'bottomB' });
    const mini = { ...L, root: { ...(L.root as Split) } };
    const c = structuredClone(mini);
    ((c.root as Split).kids[1] as Split).sizes = [95, 5];
    const p = layoutBoxes(c, W, H).leaves.get('bottomA')!;
    expect(say(p.x + p.w / 2, p.y + HEAD + 3, 'assets', c)).toEqual({ at: 'edge', id: 'bottomA', side: 'top' });
    sound(low);
  });
});

it('layout salvo ate a 0.24 abre igual, com lugares vazios e faixa meio recolhida', () => {
  const area = (tabs: string[], collapsed = false) => ({ tabs, active: tabs[0] ?? null, collapsed });
  const old = {
    v: 1, maximized: null, sizes: { cols: [20, 50, 30], center: [60, 40], bottom: [30, 70], right: [50, 50] },
    areas: { left: area(['assets'], true), main: area(['graph']), bottomA: area(['problems'], true), bottomB: area(['script']), rightTop: area([]), rightBottom: area(['inspector']) },
  };
  const l = validateLayout(old)!;
  expect(show(l.root)).toBe('row(assets | col(graph | row(problems | script)) | inspector)');
  expect((l.root as Split).sizes).toEqual([20, 50, 30]);
  expect(leavesOf(l.root).filter((f) => f.collapsed).map((f) => f.id)).toEqual(['left']);
  sound(l);
  expect(validateLayout({ ...old, sizes: { ...old.sizes, cols: [50, 50, 50] } })).toBeNull();
});

it('arquivo mexido nao quebra: ids repetidos, tamanhos errados e fundura sem fim voltam ao padrao', () => {
  const bad = (f: (l: LayoutState) => void) => { const l = structuredClone(L); f(l); return validateLayout(l); };
  expect(bad((l) => { (l.root as Split).sizes = [1, 2]; })).toBeNull();
  expect(bad((l) => { (l.root as Split).sizes = [NaN, 50, 50]; })).toBeNull();
  expect(bad((l) => { (l.root as Split).kids[0]!.id = 'main'; })).toBeNull();
  expect(bad((l) => { (l as unknown as { floats: unknown }).floats = 3; })).toBeNull();
  expect(bad((l) => { l.floats = [{ id: 'f', tabs: [], active: null, x: -1, y: 0, w: 1, h: 1 }]; })!.floats).toEqual([]);
  let deep: unknown = { kind: 'leaf', id: 'x', tabs: ['graph'], active: 'graph', collapsed: false };
  for (let i = 0; i < 60; i++) deep = { kind: 'split', id: `s${i}`, dir: i % 2 ? 'row' : 'col', sizes: [100], kids: [deep] };
  expect(validateLayout({ v: 2, root: deep, floats: [], maximized: null })).toBeNull();
});

it('sequencias ao acaso nunca perdem nem repetem painel', () => {
  let seed = 7;
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  let l = L;
  const all = panels(L);
  for (let i = 0; i < 400; i++) {
    const p = all[rnd(all.length)]!;
    const g = layoutBoxes(l, W, H);
    const t = dropAt(l, g, rnd(W + 40) - 20, rnd(H + 40) - 20, p, () => rnd(4));
    l = movePanel(l, p, t!.drop);
    if (i % 9 === 0) { const f = leavesOf(l.root); if (f.length) l = setCollapsed(l, f[rnd(f.length)]!.id, rnd(2) === 0); }
    if (i % 7 === 0 && g.gaps.length) { const k = g.gaps[rnd(g.gaps.length)]!; const now = layoutBoxes(l, W, H); if (now.kids.has(k.id) && now.gaps.some((x) => x.id === k.id && x.index === k.index)) l = dragGap(l, now, k.id, k.index, rnd(600) - 300); }
    l = validateLayout(l)!;
    expect(l).not.toBeNull();
    expect(panels(l)).toEqual(all);
    sound(l);
  }
});
