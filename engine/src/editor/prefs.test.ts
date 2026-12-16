import { expect, it, vi } from 'vitest';
import '../labs';
import { areaOf, defaultLayout, leavesOf, movePanel, type LayoutState } from './layout/model';
import { defaultPrefs, usePrefs, validatePrefs } from './prefs';

it('campos novos ausentes viram padrao sem marcar reparo', () => {
  const raw = { ...defaultPrefs() } as Record<string, unknown>;
  delete raw.labs;
  delete raw.popouts;
  delete raw.storyboardSize;
  const { prefs, repaired } = validatePrefs(raw);
  expect(prefs.labs).toEqual([]);
  expect(prefs.popouts).toEqual({});
  expect(prefs.storyboardSize).toBe(220);
  expect(repaired).toBe(false);
});

const tabsIn = (l: LayoutState) => leavesOf(l.root).flatMap((a) => a.tabs as string[]);

it('labs: so ids registrados; popouts: so paineis destaveis e areas validas', () => {
  const { prefs } = validatePrefs({
    ...defaultPrefs(),
    labs: ['lab:timeline', 'lab:timeline', 'lab:nao-existe', 'graph', 3],
    popouts: { preview: 'main', graph: 'main', props: 'right', storyboard: 'nada' },
    storyboardSize: 9999,
  });
  expect(prefs.labs).toEqual(['lab:timeline']);
  expect(prefs.popouts).toEqual({ preview: 'main' });
  expect(prefs.storyboardSize).toBe(220);
});

it('painel destacado e lab desligado somem do layout salvo', () => {
  const layout = defaultLayout();
  leavesOf(layout.root)[0]!.tabs.push('lab:timeline');
  const { prefs } = validatePrefs({ ...defaultPrefs(), layout, labs: [], popouts: { preview: 'main' } });
  const tabs = tabsIn(prefs.layout);
  expect(tabs).not.toContain('lab:timeline');
  expect(tabs).not.toContain('preview');
});

it('destaque nao apaga o painel dos layouts personalizados salvos', () => {
  const { prefs } = validatePrefs({ ...defaultPrefs(), custom: { Meu: defaultLayout() }, popouts: { preview: 'main' } });
  const tabs = tabsIn(prefs.custom.Meu!);
  expect(tabs).toContain('preview');
});

it('previa destacada de uma flutuante volta para casa depois de salvar, reabrir e trocar de espaco', () => {
  vi.stubGlobal('window', { clearTimeout: vi.fn(), setTimeout: vi.fn() });
  const p = usePrefs.getState;
  const count = (l: LayoutState) => [...tabsIn(l), ...l.floats.flatMap((f) => f.tabs)].filter((t) => t === 'preview').length;
  try {
    p().setLayout((l) => movePanel(l, 'preview', { at: 'float', x: 10, y: 10 }));
    p().popOut('preview');
    expect(p().layout.floats).toEqual([]);
    p().saveWorkspace('Meu');
    const { prefs } = validatePrefs(JSON.parse(JSON.stringify({ ...p() })));
    expect([count(prefs.layout), count(prefs.custom.Meu!), Object.keys(prefs.popouts)]).toEqual([0, 1, ['preview']]);
    usePrefs.setState(prefs);
    p().useWorkspace('cena');
    expect(count(p().layout)).toBe(0);
    p().dockBack('preview');
    expect(areaOf(p().layout, 'preview')).toBe('rightTop');
    expect(count(p().layout)).toBe(1);
  } finally {
    p().resetAll();
    vi.unstubAllGlobals();
  }
});

it('cada espaco lembra o proprio arranjo; restaurar volta ao original', () => {
  vi.stubGlobal('window', { clearTimeout: vi.fn(), setTimeout: vi.fn() });
  const p = usePrefs.getState;
  try {
    p().useWorkspace('cena');
    p().useWorkspace('escrita');
    expect(p().edited).toEqual({}); // sem mexer, nada a lembrar
    p().setLayout((l) => movePanel(l, 'assets', { at: 'float', x: 10, y: 10 }));
    p().useWorkspace('escrita'); // clicar no espaco em que ja se esta nao desfaz nada
    const mine = p().layout;
    expect(mine.floats[0]!.tabs).toEqual(['assets']);
    p().popOut('preview'); // destacado ao sair: guardado no lugar dele, sem aparecer duas vezes na volta
    p().useWorkspace('cena');
    expect(p().layout.floats).toEqual([]);
    usePrefs.setState(validatePrefs(JSON.parse(JSON.stringify({ ...p() }))).prefs);
    p().useWorkspace('escrita');
    expect(areaOf(p().layout, 'preview')).toBeNull();
    p().dockBack('preview');
    expect(p().layout.floats).toEqual(mine.floats);
    expect(areaOf(p().layout, 'preview')).toBe('rightTop');
    p().resetLayout();
    expect(p().layout.floats).toEqual([]);
    p().useWorkspace('cena');
    expect(p().edited).toEqual({});
  } finally {
    p().resetAll();
    vi.unstubAllGlobals();
  }
});

it('salvar como, apagar o espaco ativo e desligar um lab nao perdem o arranjo dos outros', () => {
  vi.stubGlobal('window', { clearTimeout: vi.fn(), setTimeout: vi.fn() });
  const p = usePrefs.getState;
  const floats = () => p().layout.floats.flatMap((f) => f.tabs);
  try {
    p().setLayout((l) => movePanel(l, 'assets', { at: 'float', x: 10, y: 10 }));
    p().saveWorkspace('Meu');
    p().setLayout((l) => movePanel(l, 'graph', { at: 'float', x: 10, y: 10 }));
    p().useWorkspace('escrita');
    expect(floats()).toEqual(['assets']);
    p().useWorkspace('Meu');
    expect(floats()).toEqual(['assets', 'graph']);
    p().deleteWorkspace('Meu');
    expect([p().workspace, floats(), p().edited]).toEqual(['escrita', ['assets'], {}]);
    p().useWorkspace('cena');
    p().useWorkspace('escrita');
    expect(floats()).toEqual(['assets']);
    p().toggleLab('lab:timeline');
    p().useWorkspace('cena');
    p().toggleLab('lab:timeline');
    expect(areaOf(p().edited.escrita!, 'lab:timeline')).toBeNull();
  } finally {
    p().resetAll();
    vi.unstubAllGlobals();
  }
});
