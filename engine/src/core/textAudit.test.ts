import { expect, it } from 'vitest';
import { createDemoProject, GraphBuilder } from './demo';
import { configOf } from './graph';
import { newRunState } from './interpreter';
import { validateSaveAgainstProject } from './saveValidation';
import { DEFAULT_HUD_CONFIG } from './systems/api';
import { projectRefs } from './refs';
import { auditItems, isOk, okPatch } from './textAudit';
import { validateProject } from './validate';

it('HUD antigo recebe os padrões sem modificar o projeto', () => {
  const p = createDemoProject();
  const hud = p.graphs.flatMap(g => g.nodes).find(n => n.type === 'hudConfig')!;
  hud.data = { save: false };
  expect(configOf(p, 'hudConfig', DEFAULT_HUD_CONFIG)).toMatchObject({
    save: false, choiceWidth: 520, choiceLayout: 'center', menuLayout: 'center', slotLayout: 'cards',
  });
  expect(hud.data).toEqual({ save: false });
});

it('usa interpolação, estilo conectado, posição, opções, capítulos e menu', () => {
  const p = createDemoProject();
  const b = new GraphBuilder('g', 'A praia', 'story');
  p.variables.push({ id: 'n', name: 'valor', type: 'number', default: 42, isMemory: false });
  const source = b.node('textStyle', { size: 2 });
  const line = b.node('dialogue', { text: '[b]{valor}[/b]', speakerId: p.characters[0]!.id });
  b.link(source, line, 'value', 'style');
  b.node('choice', { options: [{ id: 'a', text: '{valor}' }] });
  b.node('showText', { text: '{capitulo}', x: 99 });
  b.node('titleCard');
  b.node('mainMenu', { title: 'Oi', buttons: [{ id: 'a', label: 'Jogar' }] });
  const hud = b.node('hudConfig');
  p.graphs = [b.graph];
  const items = auditItems(p);
  expect(items).toMatchObject([
    { kind: 'dialogue', text: '[b]42[/b]', speaker: 'Aiko', style: { size: 2 }, place: '' },
    { kind: 'choice', options: ['42'] },
    { kind: 'text', text: 'A praia', x: 99 },
    { kind: 'card', card: { title: 'A praia' } },
    { kind: 'menu', title: 'Oi', buttons: ['Jogar'] },
  ]);
  b.graph.nodes[0]!.data.size = 3;
  const changed = auditItems(p)[0]!.hash;
  expect(changed).not.toBe(items[0]!.hash);
  b.graph.nodes.find(n => n.id === hud)!.data.textSize = 55;
  expect(auditItems(p)[0]!.hash).not.toBe(changed);
});

it('aceitar corte preserva validação, referências e hash até mudar o texto', () => {
  const p = createDemoProject();
  const item = auditItems(p).find(i => i.kind === 'dialogue')!;
  const node = p.graphs.find(g => g.id === item.ref.graphId)!.nodes.find(n => n.id === item.ref.nodeId)!;
  const save = {
    saveVersion: 1, projectId: p.meta.projectId, revision: p.meta.revision, state: newRunState(p, item.ref),
    meta: { slotId: 'm1', kind: 'manual' as const, savedAt: new Date().toISOString(), sceneName: null, progress: 0, lastLine: '' },
  };
  const issues = validateProject(p), refs = structuredClone(projectRefs(p));
  Object.assign(node.data, okPatch(node, item.hash));
  expect(isOk(node, auditItems(p).find(i => i.key === item.key)!.hash)).toBe(true);
  expect(validateProject(p)).toEqual(issues);
  expect(projectRefs(p)).toEqual(refs);
  p.meta.revision++;
  expect(validateSaveAgainstProject(save, p)).toBeNull();
  node.data.text = 'Outro texto';
  expect(isOk(node, auditItems(p).find(i => i.key === item.key)!.hash)).toBe(false);
});

it('exceções independentes por página e 2000 falas com cache por conteúdo', () => {
  const p = createDemoProject();
  const b = new GraphBuilder('g', 'Teste', 'story');
  b.node('credits', { pages: [{ title: 'A' }, { title: 'B' }] });
  const style = b.node('textStyle');
  for (let i = 0; i < 2000; i++) b.link(style, b.node('dialogue', { text: 'Oi' }), 'value', 'style');
  p.graphs = [b.graph];
  const items = auditItems(p);
  expect(new Set(items.map(i => i.key)).size).toBe(2002);
  expect(new Set(items.map(i => i.hash)).size).toBe(3);
  const credits = b.graph.nodes[0]!;
  for (const item of items.slice(0, 2)) Object.assign(credits.data, okPatch(credits, item.hash));
  expect(items.slice(0, 2).every(i => isOk(credits, i.hash))).toBe(true);
});

it('fundo do texto e linha de progresso do menu mudam o hash', () => {
  const p = createDemoProject();
  const g = p.graphs.find(x => x.kind === 'story')!;
  const t = { id: 'txt', type: 'showText', position: { x: 0, y: 0 }, data: { text: 'abc', backOpacity: 0 } as Record<string, unknown> };
  g.nodes.push(t);
  const of = (kind: string) => auditItems(p).find(i => i.kind === kind)!;
  const plain = of('text').hash, menu = of('menu').hash;
  t.data.backOpacity = 0.5;
  expect(of('text').hash).not.toBe(plain);
  const cfg = p.graphs.flatMap(x => x.nodes).find(n => n.type === 'progressConfig')!;
  cfg.data.showInMenu = cfg.data.showInMenu === false;
  expect(of('menu').hash).not.toBe(menu);
});
