import { expect, it } from 'vitest';
import { createDemoProject } from '../demo';
import { checkTranslation, suggestions, unitRows } from './units';

it('compara quantidades, parâmetros, aninhamento e escapes', () => {
  expect(checkTranslation('[[b] {x}', '{x} [[i]', true)).toEqual([]);
  expect(checkTranslation('[b]{x}{x}[/b]', '[b]{x}', true).map(p => p.kind)).toEqual(
    expect.arrayContaining(['missingVar', 'brokenTag']));
  expect(checkTranslation('[pause=1]', '[pause=2]', true).map(p => p.kind)).toEqual(
    expect.arrayContaining(['missingTag', 'extraTag']));
  expect(checkTranslation('[b]', '[i]', false)).toEqual([]);
});

it('inclui órfãos nas sugestões, ignora entradas inválidas e conflitos', () => {
  const p = createDemoProject();
  const texts = JSON.parse('{"__proto__":{"text":"ok","from":"a"},"b":null,"c":{"text":"1","from":"b"},"d":{"text":"2","from":"b"}}');
  p.languages = { base: 'pt', baseName: 'PT', list: [{ id: 'en', name: 'English', texts }] };
  expect(suggestions(p, 'en')).toEqual(new Map([['a', 'ok']]));
  expect(unitRows(p, 'en').find(r => r.unit.id === '@ui/back')).toMatchObject({ status: 'ok', unit: { builtin: 'Back' } });
});

it('texto sem letras não falta traduzir; com letras falta', () => {
  const p = createDemoProject();
  const [a, b, c, d] = p.graphs.flatMap((g) => g.nodes).filter((n) => n.type === 'dialogue');
  a!.data.text = '{capitulo}'; b!.data.text = '...'; c!.data.text = '1990'; d!.data.text = '{capitulo}: é';
  p.languages = { base: 'pt', baseName: 'PT', list: [{ id: 'en', name: 'English', texts: {} }] };
  const of = (id: string) => unitRows(p, 'en').find((r) => r.unit.id.endsWith(`:${id}#text`))!.status;
  expect([a, b, c, d].map((n) => of(n!.id))).toEqual(['ok', 'ok', 'ok', 'missing']);
});
