import { describe, expect, it } from 'vitest';
import { createDemoProject, GraphBuilder } from './demo';
import { advance, frameOf, newRunState, startGame } from './interpreter';
import { stateAtNode } from './replay';
import { validateSaveAgainstProject } from './saveValidation';
import { SAVE_VERSION, type SaveRecord } from './systems/api';
import { parseMarkup, stripMarkup, visibleCount, wrapSelection } from './text/markup';
import type { Project, RunState } from './types';
import { canConnect, validateProject } from './validate';

const story = (p: Project) => p.graphs.find((g) => g.kind === 'story')!;
const nodeByText = (p: Project, frag: string) =>
  story(p).nodes.find((n) => n.type === 'dialogue' && String(n.data.text).includes(frag))!;

/** Joga desde o menu: Novo jogo e depois responde as escolhas por texto. */
function playDemo(p: Project, choiceText: string) {
  let r = startGame(p);
  expect(r.state.blocker?.kind).toBe('screen');
  const b = r.state.blocker!;
  const newGameBtn = b.kind === 'screen' ? b.results.find((x) => x.label === 'Novo jogo')! : null;
  r = advance(p, r.state, { kind: 'screen', result: newGameBtn!.id });
  const allEvents = [...r.events];
  for (let i = 0; i < 50 && r.state.blocker?.kind !== 'end'; i++) {
    const bl = r.state.blocker!;
    if (bl.kind === 'choice') r = advance(p, r.state, { kind: 'choose', optionId: bl.options.find((o) => o.text === choiceText)!.id });
    else if (bl.kind === 'error') throw new Error(bl.message);
    else r = advance(p, r.state, { kind: 'continue' });
    allEvents.push(...r.events);
  }
  return { state: r.state, events: allEvents };
}

describe('demo de ponta a ponta', () => {
  it('é válido (sem erros)', () => {
    const issues = validateProject(createDemoProject()).filter((i) => i.severity === 'error');
    expect(issues).toEqual([]);
  });

  it('aceitar o presente gera memória e leva ao final feliz', () => {
    const p = createDemoProject();
    const { state, events } = playDemo(p, 'Aceitar o presente');
    expect(state.blocker).toMatchObject({ kind: 'end', endingName: 'Final feliz' });
    expect(state.memories.map((m) => m.text)).toEqual(['Você aceitou o presente da Aiko.']);
    expect(events.some((e) => e.type === 'memoryAdded')).toBe(true);
    expect(state.vars['var_afeto']).toBe(1);
  });

  it('recusar leva ao final neutro e emite tremor de tela', () => {
    const p = createDemoProject();
    const { state, events } = playDemo(p, 'Recusar');
    expect(state.blocker).toMatchObject({ kind: 'end', endingName: 'Final neutro' });
    expect(state.memories).toEqual([]);
    expect(events.some((e) => e.type === 'screenEffect')).toBe(true);
  });

  it('interpola variáveis e mantém a marcação', () => {
    const p = createDemoProject();
    const r = stateAtNode(p, { graphId: 'g_cap1', nodeId: nodeByText(p, 'Oi,').id });
    expect(r.after.blocker).toMatchObject({ kind: 'dialogue', speakerName: 'Aiko' });
    const text = r.after.blocker?.kind === 'dialogue' ? r.after.blocker.text : '';
    expect(text).toContain('Oi, Viajante!');
    expect(stripMarkup(text)).toBe('Oi, Viajante! Eu sou a Aiko. Que dia lindo, né?');
  });

  it('efeitos de dados chegam ao personagem em ordem', () => {
    const p = createDemoProject();
    const r = stateAtNode(p, { graphId: 'g_cap1', nodeId: nodeByText(p, 'Oi,').id });
    expect(r.after.characters[0]?.effects.map((e) => e.kind)).toEqual(['float']);
  });
});

describe('IDs estáveis (R1.2)', () => {
  it('reordenar opções não troca destinos', () => {
    const p = createDemoProject();
    const choice = story(p).nodes.find((n) => n.type === 'choice')!;
    (choice.data.options as unknown[]).reverse();
    const { state } = playDemo(p, 'Aceitar o presente');
    expect(state.blocker).toMatchObject({ kind: 'end', endingName: 'Final feliz' });
  });
});

describe('escolha', () => {
  function choiceProject(withFallback: boolean) {
    const b = new GraphBuilder('g', 'G', 'story');
    const s = b.node('start');
    const c = b.node('choice', { options: [{ id: 'o1', text: 'só se X', cond: { all: [{ varId: 'x', op: 'is', value: true }] } }] });
    b.chain(s, c);
    const end1 = b.node('end', { name: 'A' });
    b.link(c, end1, 'out:o1');
    if (withFallback) {
      const end2 = b.node('end', { name: 'fallback' });
      b.link(c, end2, 'fallback');
    }
    const p: Project = {
      formatVersion: 1,
      meta: { projectId: 'p', title: 't', resolution: { w: 1, h: 1 }, revision: 1 },
      assets: [],
      characters: [],
      variables: [{ id: 'x', name: 'x', type: 'bool', default: false, isMemory: false }],
      graphs: [b.graph],
    };
    return { p, start: { graphId: 'g', nodeId: s } };
  }

  it('sem opções visíveis segue o fallback', () => {
    const { p, start } = choiceProject(true);
    const r = advance(p, newRunState(p, start), { kind: 'continue' });
    expect(r.state.blocker).toMatchObject({ kind: 'end', endingName: 'fallback' });
  });

  it('sem opções visíveis e sem fallback vira erro recuperável, sem travar', () => {
    const { p, start } = choiceProject(false);
    const r = advance(p, newRunState(p, start), { kind: 'continue' });
    expect(r.state.blocker?.kind).toBe('error');
    expect(r.events.some((e) => e.type === 'error')).toBe(true);
  });

  it('opção inválida mantém o bloqueante', () => {
    const p = createDemoProject();
    const target = { graphId: 'g_cap1', nodeId: story(p).nodes.find((n) => n.type === 'choice')!.id };
    const at = stateAtNode(p, target).after;
    const r = advance(p, at, { kind: 'choose', optionId: 'nao-existe' });
    expect(r.state.blocker?.kind).toBe('choice');
  });
});

describe('loop sem bloqueante', () => {
  it('é interrompido com erro', () => {
    const b = new GraphBuilder('g', 'G', 'story');
    const s = b.node('start');
    const sc = b.node('scene', { name: 'loop', enterFx: 'none' });
    b.chain(s, sc);
    b.link(sc, sc);
    const p: Project = {
      formatVersion: 1,
      meta: { projectId: 'p', title: 't', resolution: { w: 1, h: 1 }, revision: 1 },
      assets: [],
      characters: [],
      variables: [],
      graphs: [b.graph],
    };
    const r = advance(p, newRunState(p, { graphId: 'g', nodeId: s }), { kind: 'continue' }, { maxSteps: 100 });
    expect(r.state.blocker?.kind).toBe('error');
  });
});

describe('conexões (R1.3)', () => {
  it('recusa tipos incompatíveis e ciclo/self', () => {
    const p = createDemoProject();
    const g = story(p);
    const fx = g.nodes.find((n) => n.type === 'fxFloat')!;
    const dlg = g.nodes.find((n) => n.type === 'dialogue')!;
    const show = g.nodes.find((n) => n.type === 'showCharacter')!;
    expect(canConnect(p, g.id, fx.id, 'value', dlg.id, 'style').ok).toBe(false); // effect -> textStyle
    expect(canConnect(p, g.id, fx.id, 'value', show.id, 'in').ok).toBe(false); // dados -> fluxo
    expect(canConnect(p, g.id, fx.id, 'value', show.id, 'effects').ok).toBe(true);
    expect(canConnect(p, g.id, dlg.id, 'out', dlg.id, 'in').ok).toBe(false);
  });

  it('validação acusa entrada simples com duas ligações e handle órfão', () => {
    const p = createDemoProject();
    const g = story(p);
    const dlg = g.nodes.find((n) => n.type === 'dialogue')!;
    const b = new GraphBuilder('tmp', 'tmp', 'story');
    const st1 = b.node('textStyle');
    const st2 = b.node('textStyle');
    g.nodes.push(...b.graph.nodes);
    g.edges.push(
      { id: 'e1', source: st1, sourceHandle: 'value', target: dlg.id, targetHandle: 'style' },
      { id: 'e2', source: st2, sourceHandle: 'value', target: dlg.id, targetHandle: 'style' },
      { id: 'e3', source: dlg.id, sourceHandle: 'out:sumiu', target: dlg.id, targetHandle: 'in' },
    );
    const msgs = validateProject(p).filter((i) => i.severity === 'error').map((i) => i.message);
    expect(msgs.some((m) => m.includes('aceita só uma ligação'))).toBe(true);
    expect(msgs.some((m) => m.includes('não existe mais'))).toBe(true);
  });
});

describe('replay do preview (R1.5/R2.1)', () => {
  it('respeita condições: final feliz só é alcançável aceitando', () => {
    const p = createDemoProject();
    const dYes = nodeByText(p, 'ainda guarda');
    const r = stateAtNode(p, { graphId: 'g_cap1', nodeId: dYes.id });
    expect(r.mode).toBe('replay');
    expect(r.before.vars['var_aceitou']).toBe(true);
  });

  it('prefere a escolha do histórico quando ela leva ao alvo', () => {
    const p = createDemoProject();
    const choice = story(p).nodes.find((n) => n.type === 'choice')!;
    const optB = (choice.data.options as { id: string }[])[1]!.id;
    const scene2 = story(p).nodes.find((n) => n.type === 'scene' && n.data.name === 'Café')!;
    const r = stateAtNode(p, { graphId: 'g_cap1', nodeId: scene2.id }, { preferredChoices: { [`g_cap1:${choice.id}`]: optB } });
    expect(r.before.vars['var_aceitou']).toBe(false);
    const r2 = stateAtNode(p, { graphId: 'g_cap1', nodeId: scene2.id });
    expect(r2.before.vars['var_aceitou']).toBe(true); // sem preferência: primeiro caminho válido
  });

  it('node inalcançável cai no modo isolado', () => {
    const p = createDemoProject();
    const g = story(p);
    g.nodes.push({ id: 'solto', type: 'dialogue', position: { x: 0, y: 0 }, data: { speakerId: null, text: 'solto', speed: 1 } });
    const r = stateAtNode(p, { graphId: g.id, nodeId: 'solto' });
    expect(r.mode).toBe('isolated');
    expect(r.after.blocker?.kind).toBe('dialogue');
  });

  it('eventos retornados são só os do alvo', () => {
    const p = createDemoProject();
    const shake = story(p).nodes.find((n) => n.type === 'screenEffect')!;
    const r = stateAtNode(p, { graphId: 'g_cap1', nodeId: shake.id });
    expect(r.events.map((e) => e.type)).toEqual(['screenEffect']);
  });
});

describe('save validation (R2.2) e restore (R1.9)', () => {
  const mk = (p: Project, state: RunState, over: Partial<SaveRecord> = {}): SaveRecord => ({
    saveVersion: SAVE_VERSION,
    projectId: p.meta.projectId,
    revision: p.meta.revision,
    meta: { slotId: 'm1', kind: 'manual', savedAt: new Date(0).toISOString(), sceneName: null, progress: 0, lastLine: '' },
    state,
    ...over,
  });

  it('aceita save compatível e recusa versão/projeto diferentes', () => {
    const p = createDemoProject();
    const st = playDemo(p, 'Recusar').state;
    expect(validateSaveAgainstProject(mk(p, st), p)).toBeNull();
    expect(validateSaveAgainstProject(mk(p, st, { saveVersion: 999 }), p)).toMatch(/Versão/);
    expect(validateSaveAgainstProject(mk(p, st, { projectId: 'outro' }), p)).toMatch(/outro projeto/);
  });

  it('revalida cursor, resultados e subtipo de tela após editar o projeto', () => {
    const p = createDemoProject();
    const state = startGame(p).state;
    const save = mk(p, state);
    const menu = p.graphs.flatMap(g => g.nodes).find(n => n.type === 'mainMenu')!;
    p.meta.revision++;
    expect(validateSaveAgainstProject(save, p)).toBeNull();
    const cursor = state.cursor;
    state.cursor = { graphId: story(p).id, nodeId: story(p).nodes[0]!.id };
    expect(validateSaveAgainstProject(save, p)).toMatch(/cursor/);
    state.cursor = cursor;
    (menu.data.buttons as unknown[]).pop();
    expect(validateSaveAgainstProject(save, p)).toMatch(/opções/);
    menu.type = 'settingsScreen';
    expect(validateSaveAgainstProject(save, p)).toMatch(/tipo/);
  });

  it('com revisão nova, recusa se opção da escolha salva foi removida', () => {
    const p = createDemoProject();
    const choice = story(p).nodes.find((n) => n.type === 'choice')!;
    const at = stateAtNode(p, { graphId: 'g_cap1', nodeId: choice.id }).after;
    const save = mk(p, at);
    (choice.data.options as unknown[]).pop();
    p.meta.revision += 1;
    expect(validateSaveAgainstProject(save, p)).toMatch(/opções/);
  });

  it('restore desenha o frame sem reexecutar efeitos', () => {
    const p = createDemoProject();
    const st = playDemo(p, 'Recusar').state;
    const restored: RunState = JSON.parse(JSON.stringify(st));
    expect(frameOf(restored)).toEqual(frameOf(st)); // nada a executar: só desenhar
  });
});

describe('markup (D6)', () => {
  it('aplica estilos aninhados', () => {
    const g = parseMarkup('a[b]b[color=#f00]c[/color][/b]d').glyphs;
    expect(g.map((x) => x.ch).join('')).toBe('abcd');
    expect(g[1]!.style.bold).toBe(true);
    expect(g[2]!.style).toMatchObject({ bold: true, color: '#f00' });
    expect(g[3]!.style.bold).toBe(false);
  });

  it('tag inválida vira texto literal e não quebra', () => {
    expect(stripMarkup('x[foo]y[color=javascript:alert(1)]z[/b]')).toBe('x[foo]y[color=javascript:alert(1)]z[/b]');
    expect(stripMarkup('abre [b sem fechar')).toBe('abre [b sem fechar');
    expect(stripMarkup('[[b]] escapado')).toBe('[b]] escapado');
  });

  it('fechar tag externa fecha as internas', () => {
    const g = parseMarkup('[b][i]x[/b]y').glyphs;
    expect(g[1]!.style).toMatchObject({ bold: false, italic: false });
  });

  it('pause e speed afetam a digitação', () => {
    const p = parseMarkup('ab[pause=1]c');
    expect(p.glyphs[2]!.pauseBefore).toBe(1);
    expect(visibleCount(p, 0.05 + 0.05 + 0.5, 20)).toBe(2); // ainda na pausa
    expect(visibleCount(p, 0.05 + 0.05 + 1 + 0.05, 20)).toBe(3);
    expect(parseMarkup('[speed=2]x[/speed]').glyphs[0]!.speed).toBe(2);
  });

  it('wrapSelection envolve a seleção', () => {
    expect(wrapSelection('ola mundo', 4, 9, 'wave').text).toBe('ola [wave]mundo[/wave]');
    expect(wrapSelection('ab', 1, 1, 'pause', '0.3').text).toBe('a[pause=0.3]b');
  });
});

describe('efeitos parametrizados e atalhos de node', () => {
  it('markup: parametros de wave/shake/neon com padrao e limites', () => {
    const g = parseMarkup('[wave=20,2]a[/wave][shake]b[/shake][neon=#f0f,2.5]c[/neon][wave=999]d');
    expect(g.glyphs[0]!.style.fx).toMatchObject({ waveH: 20, waveS: 2 });
    expect(g.glyphs[1]!.style.fx.shake).toBe(1.5);
    expect(g.glyphs[2]!.style).toMatchObject({ neon: '#f0f', fx: { neonI: 2.5 } });
    expect(stripMarkup('[wave=999]d')).toBe('[wave=999]d'); // fora do limite = literal
  });

  it('scene: fundo e transicao no proprio node; showCharacter: efeito rapido', () => {
    const p = createDemoProject();
    const g = p.graphs.find((x) => x.kind === 'story')!;
    const scene = g.nodes.find((n) => n.type === 'scene')!;
    Object.assign(scene.data, { enterFx: 'wipe', enterDuration: 1.2, enterColor: '#112233' });
    const show = g.nodes.find((n) => n.type === 'showCharacter')!;
    Object.assign(show.data, { quickFx: 'pulse', quickIntensity: 0.7, quickSpeed: 2 });
    const r = stateAtNode(p, { graphId: g.id, nodeId: scene.id });
    expect(r.events).toContainEqual({ type: 'screenEffect', effect: { kind: 'wipe', intensity: 1, duration: 1.2, color: '#112233' } });
    const r2 = stateAtNode(p, { graphId: g.id, nodeId: show.id });
    const ch = r2.after.characters.find((c) => c.source.nodeId === show.id)!;
    expect(ch.effects).toContainEqual({ kind: 'pulse', intensity: 0.7, speed: 2 });
  });
});

describe('esperas de cena e atraso de fala', () => {
  it('scene espera a transicao + extra; dialogue com atraso mostra a fala depois', () => {
    const p = createDemoProject();
    const g = p.graphs.find((x) => x.kind === 'story')!;
    const scene = g.nodes.find((n) => n.type === 'scene')!;
    Object.assign(scene.data, { enterFx: 'fadeIn', enterDuration: 0.8, waitTransition: true, startDelay: 0.5 });
    const dlg = g.nodes.find((n) => n.type === 'dialogue')!;
    dlg.data.delayBefore = 1.5;
    const start = g.nodes.find((n) => n.type === 'start')!;
    let st = newRunState(p);
    st.cursor = { graphId: g.id, nodeId: start.id };
    let r = advance(p, st, { kind: 'continue' });
    expect(r.state.blocker).toMatchObject({ kind: 'wait', seconds: 1.3, ref: { nodeId: scene.id } });
    // segue ate o atraso da fala (pode haver outros nodes no meio)
    for (let i = 0; i < 5 && !(r.state.blocker?.kind === 'wait' && r.state.blocker.ref.nodeId === dlg.id); i++) r = advance(p, r.state, { kind: 'continue' });
    expect(r.state.blocker).toMatchObject({ kind: 'wait', seconds: 1.5, resume: 'self', ref: { nodeId: dlg.id } });
    r = advance(p, r.state, { kind: 'continue' });
    expect(r.state.blocker).toMatchObject({ kind: 'dialogue', ref: { nodeId: dlg.id } });
    st = r.state;
    expect(st.log.length).toBe(1);
  });
});
