import { expect, it } from 'vitest';
import { createDemoProject } from '../demo';
import { translationUnits } from './units';
import { decodeCsv, exportCsv, importEntries, planImport } from './csv';

it.each([',', ';'] as const)('CSV %s preserva apóstrofos, fórmulas, quebras, aspas e original antigo', sep => {
  const p = createDemoProject();
  const samples = ['=3', '+a', '-1', '@x', '\t1', "'=3", "''=3", "'oi", ' a;"b",\r\nc\nd\r ', '東京'];
  const texts = Object.fromEntries(translationUnits(p, 'en').slice(0, samples.length).map(({ id }, i) =>
    [id, { text: samples[i]!, from: samples.at(-i - 1)! }]));
  p.languages = { base: 'pt', baseName: 'PT', list: [{ id: 'en', name: 'English', texts }] };
  const csv = exportCsv(p, 'en', { sep });
  expect(csv.startsWith('\ufeff')).toBe(true);
  expect(csv).toContain("'=3");
  const plan = planImport(p, 'en', decodeCsv(new TextEncoder().encode(csv)));
  expect(plan.rejected).toEqual([]);
  expect(plan.rows.map(r => r.kind)).toEqual(samples.map(() => 'same'));
  expect(importEntries(plan, new Set(Object.keys(texts)))).toEqual(texts);
  expect(planImport(p, 'es', csv).otherLang).toBe('en');
});

it('recusa duplicatas, ids desconhecidos e aspas abertas', () => {
  const p = createDemoProject();
  const header = exportCsv(p, 'en').split('\r\n')[0]!;
  const csv = [header, '@ui/back,Voltar,Go', '@ui/back,Voltar,Back', '__proto__,x,x'].join('\n');
  expect(planImport(p, 'en', csv).rejected).toHaveLength(3);
  expect(planImport(p, 'en', csv + '"').error).toBeTruthy();
});

it('lê Windows-1252 e UTF-16 nos dois sentidos', () => {
  expect(decodeCsv(Uint8Array.of(0xe7, 0xe3, 0x6f))).toBe('ção');
  expect(decodeCsv(Uint8Array.of(255, 254, 65, 0))).toBe('A');
  expect(decodeCsv(Uint8Array.of(254, 255, 0, 65))).toBe('A');
});

it('aceita tab, distingue revisão e só aplica linhas selecionadas', () => {
  const p = createDemoProject();
  const header = exportCsv(p, 'en').split('\r\n')[0]!.replaceAll(',', '\t');
  const plan = planImport(p, 'en', [header, '@ui/back\tAntes\tBack', '@ui/save\tSalvar\tSave {x}'].join('\n'));
  expect(plan.rows).toMatchObject([{ kind: 'stale' }, { kind: 'new', problems: [{ kind: 'extraVar' }] }]);
  expect(importEntries(plan, new Set(['@ui/back']))).toEqual({ '@ui/back': { from: 'Antes', text: 'Back' } });
});

it('linha retraduzida na tabela deixa de pedir revisão; intocada continua pedindo', () => {
  const p = createDemoProject();
  const at = (text: string, from: string) => ({ text, from });
  p.languages = { base: 'pt', baseName: 'PT', list: [{ id: 'en', name: 'English', texts: { '@ui/back': at('Old', 'Antes'), '@ui/save': at('Old', 'Antes') } }] };
  const csv = exportCsv(p, 'en');
  const lines = csv.split('\r\n').map((l) => (l.includes('@ui/back,') ? l.replace(',Old,', ',New,') : l));
  const plan = planImport(p, 'en', lines.join('\r\n'));
  expect(importEntries(plan, new Set(['@ui/back', '@ui/save']))).toEqual({ '@ui/back': at('New', 'Voltar'), '@ui/save': at('Old', 'Antes') });
  expect(plan.rows.find((r) => r.unit.id === '@ui/save')?.kind).toBe('same');
  // corrigida no projeto depois da exportação: a tabela intocada traz a tradução velha ainda para revisar
  p.languages.list[0]!.texts['@ui/back'] = at('Return', 'Voltar');
  expect(planImport(p, 'en', csv).rows.find((r) => r.unit.id === '@ui/back')).toMatchObject({ kind: 'stale', text: 'Old', from: 'Antes' });
  // o original mudou depois da exportação: o tradutor não viu o texto de agora
  p.languages.list[0]!.texts['@ui/back'] = at('Old', 'Antes');
  const late = planImport(p, 'en', lines.map((l) => (l.includes('@ui/back,') ? l.replaceAll('Voltar', 'Retornar') : l)).join('\r\n'));
  expect(late.rows.find((r) => r.unit.id === '@ui/back')).toMatchObject({ kind: 'stale' });
});

it('recusa tradução acima de MAX_TEXT', () => {
  const p = createDemoProject();
  const header = exportCsv(p, 'en').split('\r\n')[0]!;
  const plan = planImport(p, 'en', [header, '@ui/back,Voltar,' + 'x'.repeat(20001), '@ui/save,Salvar,' + 'x'.repeat(20000)].join('\n'));
  expect(plan.rejected).toMatchObject([{ id: '@ui/back', why: 'Tradução passa de 20.000 letras' }]);
  expect(plan.rows.map(r => r.id)).toEqual(['@ui/save']);
});
