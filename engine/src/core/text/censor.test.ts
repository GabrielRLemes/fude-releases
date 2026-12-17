import { expect, it } from 'vitest';
import { markupTags, parseMarkup, splitLine, stripMarkup, wrapSelection } from './markup';

it('mascara grafemas no parse, mantendo espaços, sequência e efeitos internos', () => {
  const text = '[censor]á[b]b[shake]c[/shake][/b] de👋🏽gh[/censor]!';
  const { glyphs } = parseMarkup(text);
  expect(stripMarkup(text)).toBe('#@$ %&!*#!');
  expect(glyphs[0]?.censorLength).toBe(8);
  expect(glyphs[2]?.style).toMatchObject({ bold: true, anim: ['shake'], censor: 'shuffle' });
  expect(glyphs.at(-1)?.style.censor).toBeFalsy();
  expect(stripMarkup('[censor=barra]segredo aqui[/censor]')).toBe('███████ ████');
  expect(parseMarkup('[censor=simbolos]abc[/censor]').glyphs[0]?.style.censor).toBe('simbolos');
  expect(stripMarkup('[censor=simbolos]abc[/censor]')).toBe('#@$');
  expect(parseMarkup('[censor=barra]abc[/censor]').glyphs[0]?.style.censor).toBe('barra');
  const bad = '[censor=x]literal[/censor]';
  expect(stripMarkup(bad)).toBe(bad);
  expect(markupTags(bad).broken).toContain('[censor=x]');
});

it('mantém censura ao formatar, traduzir e dividir a fala', () => {
  const { text } = wrapSelection('ab', 0, 2, 'censor', 'barra');
  expect(markupTags(text + '[censor]c[/censor]')).toEqual({ tags: ['[censor=barra]', '[censor]'], broken: [] });
  expect(splitLine(text, text.indexOf('ab') + 1)).toEqual(['[censor=barra]a[/censor]', '[censor=barra]b[/censor]']);
});
