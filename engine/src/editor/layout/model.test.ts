import { describe, expect, it, vi } from 'vitest';
import { NODE_DEFS } from '../../core/catalog';
import { defaultPrefs, usePrefs, validatePrefs } from '../prefs';
import { closePanel, defaultLayout, leavesOf, openPanel, PANEL_IDS, setCollapsed, validateLayout, WORKSPACES, type LayoutState } from './model';

const leaf = (l: LayoutState, id: string) => leavesOf(l.root).find((f) => f.id === id)!;

describe('layout model', () => {
  it('aplica a edição aos painéis, ao espaço Arte e ao layout salvo na full', () => {
    const full = process.env.FUDE_EDITION !== 'lite';
    const layout = openPanel(defaultLayout(), 'generator', 'rightTop');
    const saved = validateLayout(layout)!;
    expect(PANEL_IDS.includes('generator')).toBe(full);
    expect(Object.hasOwn(WORKSPACES, 'arte')).toBe(full);
    expect(leaf(saved, 'rightTop').active).toBe(full ? 'generator' : 'preview');
    expect(leaf(saved, 'rightTop').tabs.includes('generator')).toBe(full);
  });
  it('remove abas duplicadas, inclusive na mesma area', () => {
    const l = defaultLayout();
    leaf(l, 'left').tabs = ['palette', 'palette', 'chapters'];
    leaf(l, 'main').tabs = ['graph', 'chapters'];
    const v = validateLayout(l)!;
    expect(leaf(v, 'left').tabs).toEqual(['palette', 'chapters']);
    expect(leaf(v, 'main').tabs).toEqual(['graph']);
  });
  it('abrir com destino move o painel; fechar tira a aba', () => {
    let l = openPanel(setCollapsed(defaultLayout(), 'bottomA', true), 'inspector', 'bottomA');
    expect(leaf(l, 'rightBottom')).toBeUndefined();
    expect(leaf(l, 'bottomA')).toMatchObject({ active: 'inspector', collapsed: false });
    l = closePanel(l, 'inspector');
    expect(leaf(l, 'bottomA').tabs).not.toContain('inspector');
  });
});

describe('prefs', () => {
  it('aceita versões antigas e repara listas inválidas sem perder tipos válidos', () => {
    const { favNodes, recentNodes, ...old } = defaultPrefs();
    expect(validatePrefs(old)).toEqual({ prefs: defaultPrefs(), repaired: false });
    const types = NODE_DEFS.slice(0, 10).map((d) => d.type);
    const bad = validatePrefs({ ...old, favNodes: ['start', 'start', 3, 'inexistente'], recentNodes: [...types, ...types] });
    expect(bad.repaired).toBe(true);
    expect(bad.prefs.favNodes).toEqual(['start']);
    expect(bad.prefs.recentNodes).toEqual(types.slice(0, 8));
    expect(validatePrefs({ ...old, favNodes: {}, recentNodes: null })).toEqual({ prefs: defaultPrefs(), repaired: true });
  });

  it('alterna favoritos e move o último tipo usado para a frente', () => {
    vi.stubGlobal('window', { clearTimeout: vi.fn(), setTimeout: vi.fn() });
    const { toggleFav, pushRecent, resetAll } = usePrefs.getState();
    try {
      toggleFav('start');
      expect(usePrefs.getState().favNodes).toEqual(['start']);
      toggleFav('start');
      expect(usePrefs.getState().favNodes).toEqual([]);
      const types = NODE_DEFS.slice(0, 9).map((d) => d.type);
      types.forEach(pushRecent);
      pushRecent(types[1]!);
      expect(usePrefs.getState().recentNodes).toEqual([types[1], ...types.slice(2).reverse()]);
    } finally {
      resetAll();
      vi.unstubAllGlobals();
    }
  });

  it('escala fora da faixa e campos invalidos marcam reparo', () => {
    const { prefs: p0 } = validatePrefs({});
    const ok = validatePrefs({ ...p0 });
    expect(ok.repaired).toBe(false);
    const bad = validatePrefs({ ...p0, uiScale: 9, nodeShape: 'x' });
    expect(bad.repaired).toBe(true);
    expect(bad.prefs.uiScale).toBe(1.5);
    expect(bad.prefs.nodeShape).toBe('soft');
  });
});
