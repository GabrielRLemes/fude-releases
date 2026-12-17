// Projeto de exemplo que exercita os nodes do M1 (criterio 6: escolha -> memoria -> condicao em outra cena).

import { getDef } from './catalog';
import { newId } from './ids';
import type { GEdge, GNode, Graph, Project } from './types';

export class GraphBuilder {
  readonly graph: Graph;
  private x = 0;
  constructor(id: string, name: string, kind: Graph['kind']) {
    this.graph = { id, name, kind, nodes: [], edges: [] };
  }
  /** cria um node com defaults do catalogo + overrides; posiciona em linha se pos nao for dado */
  node(type: string, data: Record<string, unknown> = {}, pos?: { x: number; y: number }, id?: string): string {
    const def = getDef(type);
    if (!def) throw new Error(`tipo desconhecido ${type}`);
    const n: GNode = {
      id: id ?? newId('n'),
      type,
      position: pos ?? { x: (this.x += 280), y: 0 },
      data: { ...def.defaults(), ...data },
    };
    this.graph.nodes.push(n);
    return n.id;
  }
  link(source: string, target: string, sourceHandle = 'out', targetHandle = 'in', order?: number): GEdge {
    const e: GEdge = { id: newId('e'), source, sourceHandle, target, targetHandle, ...(order !== undefined ? { order } : {}) };
    this.graph.edges.push(e);
    return e;
  }
  /** encadeia nodes flow em sequencia pela saida 'out' */
  chain(...ids: string[]): void {
    for (let i = 0; i + 1 < ids.length; i++) this.link(ids[i]!, ids[i + 1]!);
  }
}

export function createDemoProject(): Project {
  const aiko = 'char_aiko';
  const exprNormal = 'expr_normal';
  const exprFeliz = 'expr_feliz';
  const exprTriste = 'expr_triste';
  const vMem = 'var_aceitou';
  const vAfeto = 'var_afeto';
  const vNome = 'var_nome';

  // ---------------------------------------------------------- historia
  const s = new GraphBuilder('g_cap1', 'Capítulo 1', 'story');
  const start = s.node('start', {}, { x: 0, y: 0 });
  const scene1 = s.node('scene', { name: 'Praça' }, { x: 220, y: 0 });
  const bg1 = s.node('background', { name: 'Praça ao entardecer' }, { x: 440, y: 0 });
  const show1 = s.node('showCharacter', { characterId: aiko, expressionId: exprNormal, x: 35 }, { x: 660, y: 0 });
  const fxFloat = s.node('fxFloat', { intensity: 0.3 }, { x: 440, y: 220 });
  s.link(fxFloat, show1, 'value', 'effects', 0);
  const d1 = s.node(
    'dialogue',
    { speakerId: aiko, text: 'Oi, {nome}! Eu sou a [b]Aiko[/b]. Que [wave]dia lindo[/wave], né?' },
    { x: 880, y: 0 },
  );
  const d2 = s.node(
    'dialogue',
    { speakerId: null, text: '[color=#ffcc00]Ela sorri[/color] e estende um [neon=#ff66cc]presente[/neon].[pause=0.4] O que você faz?' },
    { x: 1100, y: 0 },
  );
  const optA = newId('opt');
  const optB = newId('opt');
  const choice = s.node(
    'choice',
    {
      options: [
        { id: optA, text: 'Aceitar o presente', cond: null },
        { id: optB, text: 'Recusar', cond: null },
      ],
    },
    { x: 1320, y: 0 },
  );
  s.chain(start, scene1, bg1, show1, d1, d2, choice);

  // ramo A
  const remember = s.node('remember', { varId: vMem, text: 'Você aceitou o presente da Aiko.' }, { x: 1560, y: -160 });
  const addAfeto = s.node('setVariable', { varId: vAfeto, op: 'add', value: 1 }, { x: 1780, y: -160 });
  const exprA = s.node('expression', { characterId: aiko, expressionId: exprFeliz }, { x: 2000, y: -160 });
  const dA = s.node('dialogue', { speakerId: aiko, text: '[bounce]Eba![/bounce] Cuida bem dele, tá?' }, { x: 2220, y: -160 });
  s.link(choice, remember, `out:${optA}`);
  s.chain(remember, addAfeto, exprA, dA);

  // ramo B
  const exprB = s.node('expression', { characterId: aiko, expressionId: exprTriste }, { x: 1560, y: 160 });
  const shake = s.node('screenEffect', { kind: 'shake', intensity: 0.3, duration: 0.4 }, { x: 1780, y: 160 });
  const dB = s.node('dialogue', { speakerId: aiko, text: '[shake]Ah...[/shake] tudo bem.' }, { x: 2000, y: 160 });
  s.link(choice, exprB, `out:${optB}`);
  s.chain(exprB, shake, dB);

  // cena 2: a memoria reaparece
  const scene2 = s.node('scene', { name: 'Café' }, { x: 2460, y: 0 });
  s.link(dA, scene2);
  s.link(dB, scene2);
  const bg2 = s.node('background', { name: 'Café aconchegante' }, { x: 2680, y: 0 });
  const show2 = s.node('showCharacter', { characterId: aiko, expressionId: exprNormal, x: 60 }, { x: 2900, y: 0 });
  const cond = s.node('condition', { cond: { all: [{ varId: vMem, op: 'is', value: true }] } }, { x: 3120, y: 0 });
  s.chain(scene2, bg2, show2, cond);
  const dYes = s.node('dialogue', { speakerId: aiko, text: 'Você ainda guarda o [glow]presente[/glow] que eu te dei?' }, { x: 3360, y: -120 });
  const endYes = s.node('end', { name: 'Final feliz' }, { x: 3580, y: -120 });
  const dNo = s.node('dialogue', { speakerId: aiko, text: 'Da próxima vez, aceita meu presente, tá?' }, { x: 3360, y: 120 });
  const endNo = s.node('end', { name: 'Final neutro' }, { x: 3580, y: 120 });
  s.link(cond, dYes, 'true');
  s.link(cond, dNo, 'false');
  s.chain(dYes, endYes);
  s.chain(dNo, endNo);

  // ---------------------------------------------------------- sistema
  const y = new GraphBuilder('g_sys', 'Sistema', 'system');
  const boot = y.node('gameBoot', {}, { x: 0, y: 0 });
  const bNew = newId('btn');
  const bCont = newId('btn');
  const bLoad = newId('btn');
  const bSet = newId('btn');
  const bQuit = newId('btn');
  const menu = y.node(
    'mainMenu',
    {
      title: 'Demo: O Presente',
      buttons: [
        { id: bNew, label: 'Novo jogo' },
        { id: bCont, label: 'Continuar' },
        { id: bLoad, label: 'Carregar' },
        { id: bSet, label: 'Configurações' },
        { id: bQuit, label: 'Sair' },
      ],
    },
    { x: 260, y: 0 },
  );
  y.link(boot, menu);
  const ng = y.node('newGame', { target: { graphId: s.graph.id, nodeId: start } }, { x: 560, y: -200 });
  const cont = y.node('continueGame', {}, { x: 560, y: -80 });
  const load = y.node('loadScreen', {}, { x: 560, y: 40 });
  const sett = y.node('settingsScreen', {}, { x: 560, y: 160 });
  const quit = y.node('quitGame', {}, { x: 560, y: 280 });
  y.link(menu, ng, `out:${bNew}`);
  y.link(menu, cont, `out:${bCont}`);
  y.link(menu, load, `out:${bLoad}`);
  y.link(menu, sett, `out:${bSet}`);
  y.link(menu, quit, `out:${bQuit}`);
  y.link(cont, menu, 'none');
  y.link(load, menu, 'back');
  y.link(sett, menu, 'back');
  y.node('saveConfig', { slots: 6 }, { x: 0, y: 260 });
  y.node('rewindConfig', {}, { x: 0, y: 420 });
  y.node('progressConfig', {}, { x: 0, y: 560 });
  y.node('hudConfig', {}, { x: 260, y: 420 });

  return {
    formatVersion: 1,
    meta: { projectId: globalThis.crypto.randomUUID(), title: 'Demo: O Presente', resolution: { w: 1280, h: 720 }, revision: 1 },
    assets: [],
    characters: [
      {
        id: aiko,
        name: 'Aiko',
        color: '#ff88aa',
        expressions: [
          { id: exprNormal, name: 'normal', assetId: null },
          { id: exprFeliz, name: 'feliz', assetId: null },
          { id: exprTriste, name: 'triste', assetId: null },
        ],
        defaultExpressionId: exprNormal,
      },
    ],
    variables: [
      { id: vMem, name: 'aceitou_presente', type: 'bool', default: false, isMemory: true, description: 'Aceitou o presente da Aiko' },
      { id: vAfeto, name: 'afeto', type: 'number', default: 0, isMemory: false },
      { id: vNome, name: 'nome', type: 'string', default: 'Viajante', isMemory: false },
    ],
    graphs: [s.graph, y.graph],
  };
}

export function createEmptyProject(title = 'Novo projeto'): Project {
  const s = new GraphBuilder(newId('g'), 'História', 'story');
  s.chain(
    s.node('start', {}, { x: 0, y: 0 }),
    s.node('scene', { name: 'Cena 1', enterFx: 'none' }),
    s.node('dialogue', { text: 'Aqui começa a sua história.' }),
    s.node('end'),
  );
  const y = new GraphBuilder(newId('g'), 'Sistema', 'system');
  y.link(y.node('gameBoot', {}, { x: 0, y: 0 }), y.node('mainMenu', { title }));
  return {
    formatVersion: 1,
    meta: { projectId: globalThis.crypto.randomUUID(), title, resolution: { w: 1280, h: 720 }, revision: 1 },
    assets: [],
    characters: [],
    variables: [],
    graphs: [s.graph, y.graph],
  };
}
