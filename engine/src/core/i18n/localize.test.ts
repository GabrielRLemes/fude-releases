import { expect, it } from 'vitest';
import { createDemoProject, GraphBuilder } from '../demo';
import { advance, newRunState } from '../interpreter';
import { resolveMenuAction } from '../menu';
import type { Project } from '../types';
import { validateSaveAgainstProject } from '../saveValidation';
import { createLanguageChoice, createMemoryStorage, createRewindSystem } from '../systems';
import { DEFAULT_REWIND_CONFIG, SAVE_VERSION, type SaveRecord } from '../systems/api';
import { auditItems, isOk, okPatch } from '../textAudit';
import { localize, pickLanguage, relocalize } from './localize';

function story() {
  const p: Project = createDemoProject();
  const g = new GraphBuilder('g', 'Lua', 'story');
  p.graphs = [g.graph];
  const texts = Object.create(null);
  p.languages = { base: 'pt', baseName: 'PT', list: [{ id: 'en', name: 'EN', texts }] };
  const put = (id: string, text: string) => { texts[id] = { text, from: 'a' }; };
  const start = g.node('start');
  const run = () => advance(p, newRunState(p, { graphId: 'g', nodeId: start }), { kind: 'continue' }).state;
  return { p, g, put, start, run };
}

it('troca idioma sem reexecutar a história nem recalcular valores antigos', () => {
  const { p, g, put, start, run } = story();
  p.variables = [{ id: 'v', name: 'x', type: 'number', default: 1, isMemory: false }];
  const scene = g.node('scene', { name: 'Rua', enterFx: 'none' });
  const label = g.node('showText', { text: '{capitulo} {x}' });
  const line = g.node('dialogue', { text: 'Oi {x}' });
  const choice = g.node('choice', { options: [{ id: 'a', text: 'A', cond: { all: [{ varId: 'v', op: '==', value: 1 }] } },
    { id: 'b', text: 'B' }] });
  g.chain(start, scene, label, line, g.node('setVariable', { varId: 'v', value: 2 }), choice);
  put('g:' + scene + '#name', 'Street');
  put('@graph/g', 'Moon');
  put('g:' + line + '#text', 'Hi {x}');
  put('g:' + choice + '#option.b', 'Go {x}');
  const first = run();
  const saved = JSON.parse(JSON.stringify(advance(p, first, { kind: 'continue' }).state));
  const en = localize(p, 'en');
  const next = relocalize(en, saved);
  expect(next).toMatchObject({ lang: 'en', sceneName: 'Street', texts: [{ text: 'Moon 1' }],
    log: [{ text: 'Hi 1' }], blocker: { options: [{ id: 'b', text: 'Go 2' }] } });
  expect(relocalize(en, next)).toBe(next);
  expect(relocalize(p, next)).toEqual(saved);
  expect(relocalize(en, first).blocker).toMatchObject({ text: 'Hi 1' });
  en.graphs[0]!.nodes = en.graphs[0]!.nodes.filter(n => n.id !== line);
  expect(relocalize(en, saved).log[0]!.text).toBe('Oi 1');
});

it('mantém página, tempos, cartão de fim e pilha de voltar', () => {
  const { p, g, put, start, run } = story();
  const pages = [{ id: 'a', text: 'Um' }, { id: 'b.c', text: 'Dois', title: 'Arte' }];
  const credits = g.node('credits', { pages });
  const end = g.node('end', { name: 'Sol', title: 'Fim' });
  g.chain(start, credits, end);
  put('g:' + credits + '#page.b.c.text', 'Two');
  put('g:' + credits + '#page.b.c.title', 'Art');
  put('g:' + end + '#name', 'Sun');
  put('g:' + end + '#title', 'The end');
  const en = localize(p, 'en');
  const second = advance(p, run(), { kind: 'continue' }).state;
  const rewind = createRewindSystem(DEFAULT_REWIND_CONFIG);
  rewind.push(second, []);
  const last = advance(en, relocalize(en, second), { kind: 'continue' }).state;
  rewind.push(last, []);
  expect(last.blocker).toMatchObject({ endingName: 'Sun', card: { subtitle: 'Sun', title: 'The end' } });
  expect(relocalize(p, last).blocker).toMatchObject({ endingName: 'Sol', card: { subtitle: 'Sol', title: 'Fim' } });
  expect(relocalize(en, rewind.rewind()!).blocker).toMatchObject({ seconds: 4,
    card: { title: 'Art', text: 'Two', page: { index: 1, total: 2 } } });
  expect(localize(en, null)).toBe(p);
});

it('recupera textos de fontes históricas removidas e recusa argumentos inválidos', () => {
  const { p, g, start, run } = story();
  const show = g.node('showText', { text: 'A' });
  g.chain(start, show, g.node('dialogue', { text: 'Oi' }));
  const state = run();
  const save = { saveVersion: SAVE_VERSION, projectId: p.meta.projectId, revision: p.meta.revision - 1, state } as SaveRecord;
  g.graph.nodes = g.graph.nodes.filter(n => n.id !== show);
  expect(validateSaveAgainstProject(save, p)).toBeNull();
  expect(relocalize(localize(p, 'en'), state).texts?.[0]?.text).toBe('A');
  save.revision = p.meta.revision;
  expect(validateSaveAgainstProject(save, p)).toBeNull();
  Object.assign(state.log[0]!, { args: { bad: 1 } });
  expect(validateSaveAgainstProject(save, p)).toMatch(/tradução/);
});

it('isola idioma por projeto, ignora ocultos e separa exceções de corte', () => {
  const { p, g } = story();
  g.node('dialogue', { text: 'Oi' });
  const storage = createMemoryStorage();
  const choice = createLanguageChoice({ storage, projectId: 'one' });
  expect(choice.set('pt').ok).toBe(true);
  expect(createLanguageChoice({ storage, projectId: 'two' }).get()).toBeNull();
  expect(pickLanguage(p, choice.get(), ['en-US'])).toBe('pt');
  expect(pickLanguage(p, null, ['en-US'])).toBe('en');
  p.languages!.list[0]!.hidden = true;
  expect(pickLanguage(p, 'en', ['en-US'])).toBe('pt');
  const node = g.graph.nodes[1]!;
  const pt = auditItems(p)[0]!.hash, en = auditItems(localize(p, 'en'))[0]!.hash;
  Object.assign(node.data, okPatch(node, pt));
  expect(isOk(node, en)).toBe(false);
  Object.assign(node.data, okPatch(node, en));
  expect(isOk(node, pt)).toBe(true);
});

it('preserva argumento __proto__ de memória antes da atribuição e traduz o menu por ID', () => {
  const { p, g, put, start, run } = story();
  p.variables = [{ id: 'm', name: '__proto__', type: 'bool', default: false, isMemory: true }];
  const memory = g.node('remember', { varId: 'm', text: 'Antes {__proto__}' });
  const menu = g.node('mainMenu', { title: 'Jogo', buttons: [{ id: '__proto__', label: 'Jogar' }] });
  g.chain(start, memory, menu);
  put('g:' + memory + '#text', 'Before {__proto__}');
  put('g:' + menu + '#title', 'Game');
  put('g:' + menu + '#button.__proto__', 'Play');
  const state = JSON.parse(JSON.stringify(run()));
  const en = localize(p, 'en');
  expect(relocalize(en, state)).toMatchObject({ vars: { m: true }, memories: [{ text: 'Before false' }],
    blocker: { data: { title: 'Game' }, results: [{ id: '__proto__', label: 'Play' }] } });
  expect(p.graphs[0]!.nodes.at(-1)!.data.title).toBe('Jogo');
});

it.each(['load', 'settings', 'continue', 'quit'])('valida o botão salvo e traduz a tela aberta pela ação %s', action => {
  const { p, put } = story();
  const g = new GraphBuilder('sys', 'Sistema', 'system');
  p.graphs.push(g.graph);
  const button = { id: 'back', action, label: 'Botão' };
  const menu = g.node('mainMenu', { buttons: [button] });
  const ref = { graphId: g.graph.id, nodeId: menu };
  put('sys:' + menu + '#button.back', 'Button');
  const result = resolveMenuAction(p, ref, button.id);
  if (result.kind !== 'screen') throw new Error('Esperava uma tela.');
  const state = newRunState(p, ref);
  state.blocker = result.block;
  const save = { saveVersion: SAVE_VERSION, projectId: p.meta.projectId, revision: p.meta.revision, state } as SaveRecord;
  const en = relocalize(localize(p, 'en'), state);
  expect(en.blocker).toMatchObject({ screen: action, results: action === 'quit' ? [] : [{ label: 'Back' }] });
  expect(en.blocker).not.toHaveProperty('data.title');
  expect(validateSaveAgainstProject(save, p)).toBeNull();
  p.meta.revision++;
  expect(validateSaveAgainstProject(save, p)).toBeNull();
  const original = result.block.results;
  result.block.results = [{ id: 'extra', label: 'Extra' }];
  expect(validateSaveAgainstProject(save, p)).toBeTruthy();
  result.block.results = original;
  save.revision = p.meta.revision;
  button.action = 'wire';
  expect(validateSaveAgainstProject(save, p)).toBeTruthy();
  button.action = action;
  g.link(menu, g.node('quitGame'), 'out:back');
  expect(validateSaveAgainstProject(save, p)).toBeTruthy();
});

it('idiomas estragados à mão são consertados na abertura, sem perder as traduções boas', async () => {
  const { normalizeLanguages } = await import('./normalize');
  const p = createDemoProject();
  const good = { id: 'en', name: 'English', texts: { a: { text: 'Hi', from: 'Oi' } } };
  (p as { languages: unknown }).languages = { base: 42, list: [null, 7, good, { id: 'en', name: 'dup', texts: {} }, { id: 'es', texts: [] }, { id: 'fr', name: 3, texts: {} }], current: 'en' };
  normalizeLanguages(p);
  expect(p.languages).toEqual({ base: 'pt', baseName: 'pt', list: [good, { id: 'fr', name: 'fr', texts: {} }] });
  expect(pickLanguage(p, 'en', [])).toBe('en');
  (p as { languages: unknown }).languages = 'lixo';
  normalizeLanguages(p);
  expect(p.languages).toBeUndefined();
});

it('base perdida não engole uma tradução pt válida', async () => {
  const { normalizeLanguages } = await import('./normalize');
  const p = createDemoProject();
  const pt = { id: 'pt', name: 'Português', texts: { a: { text: 'Oi', from: 'Hi' } } };
  (p as { languages: unknown }).languages = { base: '', baseName: 'English', list: [pt] };
  normalizeLanguages(p);
  expect(p.languages!.base).toBe('original');
  expect(p.languages!.list).toEqual([pt]);
});
