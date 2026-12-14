import { describe, expect, it, vi } from 'vitest';
import { NODE_DEFS } from '../../core/catalog';
import { defaultPrefs, usePrefs, validatePrefs } from '../prefs';
import { closePanel, defaultLayout, openPanel, PANEL_IDS, validateLayout, WORKSPACES } from './model';

describe('layout model', () => {
  it('aplica a edição aos painéis, ao espaço Arte e ao layout salvo na full', () => {
    const full = process.env.FUDE_EDITION !== 'lite';
    const layout = openPanel(defaultLayout(), 'generator', 'rightTop');
    const saved = validateLayout(layout)!;
    expect(PANEL_IDS.includes('generator')).toBe(full);
    expect(Object.hasOwn(WORKSPACES, 'arte')).toBe(full);
    expect(saved.areas.rightTop.active).toBe(full ? 'generator' : 'preview');
    expect(saved.areas.rightTop.tabs.includes('generator')).toBe(full);
  });
  it('remove abas duplicadas, inclusive na mesma area', () => {
    const l = defaultLayout();
    l.areas.left.tabs = ['palette', 'palette', 'chapters'];
    l.areas.main.tabs = ['graph', 'chapters'];
    const v = validateLayout(l)!;
    expect(v.areas.left.tabs).toEqual(['palette', 'chapters']);
    expect(v.areas.main.tabs).toEqual(['graph']);
  });
  it('rejeita tamanhos que nao somam 100', () => {
    const l = defaultLayout();
    l.sizes.cols = [50, 50, 50];
    expect(validateLayout(l)).toBeNull();
  });
  it('abrir move o painel e expande a area; fechar tira a aba', () => {
    let l = defaultLayout();
    l.areas.bottomA.collapsed = true;
    l = openPanel(l, 'inspector', 'bottomA');
    expect(l.areas.rightBottom.tabs).not.toContain('inspector');
    expect(l.areas.bottomA).toMatchObject({ active: 'inspector', collapsed: false });
    l = closePanel(l, 'inspector');
    expect(l.areas.bottomA.tabs).not.toContain('inspector');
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
