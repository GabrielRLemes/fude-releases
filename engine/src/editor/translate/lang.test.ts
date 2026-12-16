import { beforeEach, expect, it } from 'vitest';
import { createDemoProject } from '../../core/demo';
import { uiText } from '../../core/i18n/ui';
import { useEditor } from '../store';
import { addLanguage, codeOf, editBase, editLanguage, nameOf, removeLanguage, setTexts, shownProject, useLang } from './lang';

const ed = useEditor.getState;
const langs = () => ed().project!.languages;
beforeEach(() => ed().openProject('t', createDemoProject()));

it('traduzir não muda a versão da história, e letras seguidas são um desfazer só', () => {
  addLanguage('en', 'English');
  const graphs = ed().project!.graphs;
  for (const text of ['H', 'Hi']) setTexts('en', { a: { text, from: 'Oi' } }, 'Traduzir', 'tr:en:a');
  setTexts('en', { b: { text: 'x', from: 'y' } }, 'Traduzir', 'tr:en:b');
  expect(ed().editVersion).toBe(0);
  expect(ed().dirty).toBe(true);
  expect(ed().project!.graphs).toBe(graphs);
  ed().undo();
  expect(langs()!.list[0]!.texts).toEqual({ a: { text: 'Hi', from: 'Oi' } });
  ed().undo();
  expect(langs()!.list[0]!.texts).toEqual({});
});

it('apagar o texto volta a faltar; apagar o último idioma tira o campo do projeto', () => {
  addLanguage('en', 'English');
  setTexts('en', { a: { text: 'Hi', from: 'Oi' } });
  setTexts('en', { a: { text: ' \n', from: 'Oi' }, b: null });
  expect(langs()!.list[0]!.texts).toEqual({});
  editLanguage('en', { hidden: true });
  expect(langs()!.list[0]).toMatchObject({ hidden: true });
  editLanguage('en', { hidden: undefined });
  expect('hidden' in langs()!.list[0]!).toBe(false);
  removeLanguage('en');
  expect('languages' in ed().project!).toBe(false);
});

it('apagar o último idioma guarda o original que o autor escolheu', () => {
  addLanguage('es', 'Español');
  editBase({ base: 'en', baseName: 'English' });
  removeLanguage('es');
  expect(langs()).toEqual({ base: 'en', baseName: 'English', list: [] });
  expect(uiText(shownProject()!)('save')).toBe('Save');
});

it('o original não repete um idioma da lista, e outro projeto começa no original', () => {
  addLanguage('en', 'English');
  addLanguage('en', 'English');
  editBase({ base: 'en' });
  addLanguage('pt-BR', 'Português');
  expect([langs()!.base, langs()!.list.map((l) => l.id)]).toEqual(['pt-BR', ['en']]);
  expect(useLang.getState().preview).toBe('pt-BR');
  ed().openProject('outro', createDemoProject());
  expect(useLang.getState()).toEqual({ preview: null, panel: null });
});

it('código de idioma', () => {
  expect([codeOf('PT_br'), codeOf(' sv '), codeOf('francês'), codeOf('')]).toEqual(['pt-BR', 'sv', null, null]);
  expect(nameOf('en')).toBe('English');
});
