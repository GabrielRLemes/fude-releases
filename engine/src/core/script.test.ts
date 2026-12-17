import { expect, it } from 'vitest';
import { createEmptyProject } from './demo';
import { draftText, MAX_DRAFT, parseScript, scriptText, speakerPrefix, splitLine, textUnits } from './script';
import { MAX_TEXT } from './text/markup';

const character = (name: string, id: string) => ({ name, id, color: '#ffffff', defaultExpressionId: null, expressions: [] });

it('prefixo exige espaço na digitação e não troca falante desconhecido', () => {
  const p = createEmptyProject();
  p.characters.push(character('Lúcia', 'l'));
  expect(speakerPrefix(p, 'LUCIA: oi')).toEqual({ speakerId: 'l', rest: 'oi' });
  for (const s of ['Lúcia:', 'Eva: oi', '12:30']) expect(speakerPrefix(p, s)).toBeNull();
  for (const s of [': ', 'NARRADOR: ']) expect(speakerPrefix(p, s)).toEqual({ speakerId: null, rest: '' });
  expect(parseScript(p, 'Eva: oi\r\n  tudo bem?\r\n\r\n12:30').lines).toEqual([
    { speaker: { kind: 'new', name: 'Eva' }, text: 'oi\ntudo bem?' },
    { speaker: { kind: 'narrator' }, text: '12:30' },
  ]);
});

it('corte conta falas e não anexa continuação de fala descartada', () => {
  const draft = parseScript(createEmptyProject(), 'x\n'.repeat(MAX_DRAFT) + 'y\n  fim\nz');
  expect(draft.cut).toBe(2);
  expect(draft.lines).toHaveLength(MAX_DRAFT);
  expect(draft.lines.at(-1)?.text).toBe('x');
});

it('copia na ordem do fluxo, com homônimos, nome reservado, recuos e falas vazias', () => {
  const p = createEmptyProject();
  const g = p.graphs[0]!;
  g.nodes = g.nodes.filter(n => n.type === 'start');
  g.edges = [];
  p.graphs = [g];
  p.characters.push(character('João', 'a'), character('Joao', 'b'), character('Narrador', 'c'));
  const expected = ['João: opa\n  recuo\n\n\tfim\n', '', '  oi', 'fim'].map((text, i) => ({
    text, speaker: i ? { kind: 'known', id: p.characters[i - 1]!.id } : { kind: 'narrator' },
  }));
  let source = g.nodes[0]!.id;
  expected.forEach(({ text, speaker }, i) => {
    const id = String(i);
    g.nodes.unshift({ id, type: 'dialogue', data: { text, speakerId: speaker.id }, position: { x: i, y: 0 } });
    g.edges.push({ id, source, sourceHandle: 'out', target: id, targetHandle: 'in' });
    source = id;
  });
  g.edges.push({ id: 'loop', source, sourceHandle: 'out', target: '0', targetHandle: 'in' });
  expect(parseScript(p, scriptText(p, g.id))).toEqual({ lines: expected, cut: 0, long: 0 });
});

it('equilibra spans válidos e preserva escapes, variáveis, pausa e grafemas', () => {
  expect(splitLine('[b]ab[/b]', 4)).toEqual(['[b]a[/b]', '[b]b[/b]']);
  expect(splitLine('[i][color=red]xy[/color][/i]', 15)).toEqual([
    '[i][color=red]x[/color][/i]', '[i][color=red]y[/color][/i]',
  ]);
  for (const token of ['{var}', '[[', '👩🏽‍💻', 'e\u0301', '[pause=1]']) {
    for (let i = 1; i < token.length; i++) expect(splitLine(token + 'x', i)).toEqual([token, 'x']);
  }
  expect(splitLine('[b]x[/b]', 2)).toEqual(['[b][/b]', '[b]x[/b]']);
  expect(splitLine('[size=99]xy', 10)).toEqual(['[size=99]x', 'y']);
});

it('IDs usam campo e item estáveis, sem campos de controle ou texto vazio', () => {
  const p = createEmptyProject();
  const g = p.graphs[0]!;
  g.nodes = g.nodes.filter(n => n.type === 'start');
  g.edges = [];
  p.graphs = [g];
  const position = { x: 0, y: 0 };
  g.nodes.push(
    { id: 't', type: 'showText', position, data: { name: 'controle', text: 'olá' } },
    { id: 'c', type: 'choice', position, data: { options: [{ id: 'o', text: 'sim' }] } },
    { id: 'p', type: 'credits', position, data: { pages: [{ id: 'a', title: ' ', text: 'fim' }] } },
  );
  expect(textUnits(p).map(u => u.id)).toEqual(['t#text', 'c#option.o', 'p#page.a.text'].map(id => g.id + ':' + id));
});

it('texto todo recuado não vira uma fala só', () => {
  const p = createEmptyProject();
  expect(parseScript(p, '\n    Um\n    Dois\n      mais\n\n    Três').lines.map(l => l.text)).toEqual(['Um', 'Dois\nmais', 'Três']);
});

it('fala colada maior que o campo é cortada e contada', () => {
  const p = createEmptyProject();
  const big = parseScript(p, 'Narrador: ' + 'a'.repeat(30000) + '\n  continua');
  expect(big.long).toBe(1);
  expect(big.lines[0]!.text).toHaveLength(MAX_TEXT);
});

it('nome desconhecido que vira narração entra no limite da fala', () => {
  const p = createEmptyProject();
  const [line] = parseScript(p, 'Vento: ' + 'a'.repeat(MAX_TEXT - 3)).lines;
  expect(line!.long).toBeUndefined();
  expect(draftText(line!, false)).toEqual({ text: line!.text, long: false });
  const told = draftText(line!, true);
  expect(told.text).toHaveLength(MAX_TEXT);
  expect(told.text.startsWith('Vento: ')).toBe(true);
  expect(told.long).toBe(true);
});
