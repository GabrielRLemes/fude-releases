import { expect, it } from 'vitest';
import '../labs';
import { defaultLayout } from './layout/model';
import { defaultPrefs, validatePrefs } from './prefs';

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
  const areas = Object.values(layout.areas) as { tabs: string[] }[];
  areas[0]!.tabs.push('lab:timeline');
  const { prefs } = validatePrefs({ ...defaultPrefs(), layout, labs: [], popouts: { preview: 'main' } });
  const tabs = Object.values(prefs.layout.areas).flatMap((a) => (a as { tabs: string[] }).tabs);
  expect(tabs).not.toContain('lab:timeline');
  expect(tabs).not.toContain('preview');
});

it('destaque nao apaga o painel dos layouts personalizados salvos', () => {
  const { prefs } = validatePrefs({ ...defaultPrefs(), custom: { Meu: defaultLayout() }, popouts: { preview: 'main' } });
  const tabs = Object.values(prefs.custom.Meu!.areas).flatMap((a) => (a as { tabs: string[] }).tabs);
  expect(tabs).toContain('preview');
});
