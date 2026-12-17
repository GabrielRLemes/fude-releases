// Validacao do projeto (D7 + R1.1–R1.4, R1.9). Roda no editor e antes do preview/jogador.

import { flowOrder } from './flow';
import { condOf, targetsOf } from './graph';
import { itemsOf, newRunState, willBlock } from './interpreter';
import { resolveMenuAction } from './menu';
import { normalizeKeys, targetOf } from './fx/keys';
import { textName } from './text/stageText';
import { getDef, socketOf } from './catalog';
import { wouldCreateDataCycle } from './data';
import { maskShape, RULE_PATTERNS } from './fx/rules';
import { particleKind } from './fx/particles';
import { LOOK_PRESETS } from './fx/look';
import { isHexColor, transitionDef } from './fx/transitions';
import { fxDef, normalizeQuickEffect } from './fx/registry';
import { projectRefs } from './refs';
import type { GNode, Graph, GraphRef, Project, Transition, ValidationIssue } from './types';
import { OPS_BY_TYPE } from './types';

type Items = { id: string; [k: string]: unknown }[];

/** Pontas soltas normais: nodes de um ramo paralelo quando outro ramo da mesma divisão chega a um node sem saída (Fim, Pular). */
function sideBranches(graph: Graph): Set<string> {
  const next = new Map<string, string[]>();
  const forks = new Map<string, string[]>();
  const flows = new Map(graph.nodes.map(n => [n.id, getDef(n.type)?.outputs(n.data).filter(o => o.kind === 'flow').map(o => o.id)]));
  for (const e of graph.edges) {
    if (!flows.get(e.source)?.includes(e.sourceHandle) || !flows.has(e.target)) continue;
    const key = JSON.stringify([e.source, e.sourceHandle]);
    for (const [map, id] of [[next, e.source], [forks, key]] as const) map.get(id)?.push(e.target) ?? map.set(id, [e.target]);
  }
  const split = [...forks.values()].filter(t => new Set(t).size > 1);
  if (!split.length) return new Set();

  // Um bit por ponta solta alcançada; o bit 0 diz que o caminho chega a um node sem saída.
  const loose = graph.nodes.filter(n => flows.get(n.id)?.length && !next.has(n.id)).map(n => n.id);
  const words = (loose.length >> 5) + 1;
  const reach = new Map(graph.nodes.map(n => [n.id, new Uint32Array(words)]));
  loose.forEach((id, i) => { reach.get(id)![(i + 1) >> 5]! |= 1 << ((i + 1) & 31); });
  for (const [id, outputs] of flows) if (outputs && !outputs.length) reach.get(id)![0]! |= 1;
  const order: string[] = []; // destinos antes das origens
  const seen = new Set<string>();
  for (const root of next.keys()) {
    const stack = [root];
    while (stack.length) {
      const id = stack.at(-1)!;
      if (!seen.has(id)) {
        seen.add(id);
        for (const to of next.get(id) ?? []) if (!seen.has(to)) stack.push(to);
      } else if (stack.pop() && next.has(id)) order.push(id);
    }
  }
  for (let changed = true; changed;) { // só ciclos pedem mais de uma volta
    changed = false;
    for (const id of order) {
      const mine = reach.get(id)!;
      for (const to of next.get(id)!) reach.get(to)!.forEach((bits, w) => {
        if (bits & ~mine[w]!) { mine[w]! |= bits; changed = true; }
      });
    }
  }
  const quiet = new Uint32Array(words);
  for (const targets of split) {
    const branches = targets.map(t => reach.get(t)!);
    const ending = branches.filter(b => b[0]! & 1);
    if (ending.length) for (let w = 0; w < words; w++)
      quiet[w]! |= branches.reduce((bits, b) => bits | b[w]!, 0) & ~ending.reduce((bits, b) => bits & b[w]!, -1);
  }
  return new Set(loose.filter((_, i) => quiet[(i + 1) >> 5]! & (1 << ((i + 1) & 31))));
}

const KIND_NAME: Record<string, string> = { number: 'número', string: 'texto', bool: 'sim/não' };

export function validateProject(project: Project): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  let order: ReturnType<typeof flowOrder> | undefined;
  let initial: ReturnType<typeof newRunState> | undefined;
  const err = (message: string, ref?: GraphRef) => issues.push({ severity: 'error', message, ref });
  const warn = (message: string, ref?: GraphRef) => issues.push({ severity: 'warning', message, ref });

  const variables = new Map(project.variables.map(v => [v.id, v]));
  const reported = new Set<string>();
  for (const use of projectRefs(project)) {
    // assetIssues agrupa os arquivos por id e inclui o diagnóstico de disco.
    if (use.kind === 'asset' || !use.problem) continue;
    const key = JSON.stringify([use.ref, use.problem]);
    if (reported.has(key)) continue;
    reported.add(key);
    (use.severity === 'warning' ? warn : err)(use.problem, use.ref ?? undefined);
  }

  const textNames = new Set(project.graphs.flatMap(g =>
    g.nodes.filter(n => n.type === 'showText').map(n => textName(n.data.name) || 'Texto')));

  // singletons de projeto
  const projectCount = new Map<string, GraphRef[]>();

  for (const graph of project.graphs) {
    const graphCount = new Map<string, number>();
    // indices: capitulo com milhares de falas nao pode varrer todos os fios a cada node
    const nodes = new Map<string, GNode>();
    for (const n of graph.nodes) if (!nodes.has(n.id)) nodes.set(n.id, n); // id repetido: vale o primeiro, como em todo o resto
    const links = new Map<string, number>();
    let quiet: Set<string> | undefined;
    const port = (side: 'out' | 'in', nodeId: string, handle: string) => JSON.stringify([side, nodeId, handle]);
    for (const e of graph.edges)
      for (const k of [port('out', e.source, e.sourceHandle), port('in', e.target, e.targetHandle)]) links.set(k, (links.get(k) ?? 0) + 1);

    for (const node of graph.nodes) {
      const ref = { graphId: graph.id, nodeId: node.id };
      const def = getDef(node.type);
      if (!def) {
        err(`Tipo de node desconhecido: ${node.type}`, ref);
        continue;
      }
      if (!def.graphKinds.includes(graph.kind)) warn(`"${def.label}" não funciona ${graph.kind === 'system' ? 'no Sistema' : 'num capítulo de história'}.`, ref);
      if (def.singleton === 'project') projectCount.set(node.type, [...(projectCount.get(node.type) ?? []), ref]);
      if (def.singleton === 'graph') graphCount.set(node.type, (graphCount.get(node.type) ?? 0) + 1);

      const d = node.data;
      if (node.type === 'animate' && !normalizeKeys(d.keys, targetOf(d)).length)
        warn('Animar sem chaves válidas. A história vai passar direto.', ref);
      if (node.type === 'showText' && (typeof d.text !== 'string' || !d.text.trim()))
        warn('Texto na tela vazio. Escreva o que deve aparecer.', ref);
      if (node.type === 'hideText' && textName(d.name) && !textNames.has(textName(d.name)))
        warn(`Nenhum texto na tela usa o nome “${textName(d.name)}”. Confira o nome.`, ref);
      if (node.type === 'credits' && (!Array.isArray(d.pages) || !d.pages.length))
        warn('Créditos sem páginas. A história vai passar direto.', ref);
      if (node.type === 'titleCard' && ![d.kicker, d.title ?? graph.name, d.subtitle].some(v => typeof v === 'string' && v.trim()))
        warn('Cartão de título sem texto. Preencha pelo menos uma linha.', ref);
      if (node.type === 'particles' || node.type === 'light' || node.type === 'sceneMask') {
        const mask = node.type === 'sceneMask';
        const kind = mask ? d.shape : d.kind;
        if (mask && kind === 'bars' && d.size !== undefined &&
          (typeof d.size !== 'number' || !Number.isFinite(d.size) || d.size < 0 || d.size > 50))
          warn('Máscara da cena: a altura antiga das faixas passa de 0 a 50. Ajuste "Cima" e "Baixo".', ref);
        if (node.type === 'particles' && kind === 'image' && !d.assetId)
          warn('Escolha uma imagem para as partículas.', ref);
        if (mask && kind === 'image' && (typeof d.assetId !== 'string' || !d.assetId))
          warn('Escolha uma imagem para a máscara da cena.', ref);
        const known = mask ? maskShape(kind) : node.type === 'particles' ? particleKind(d.kind) : d.kind === 'halo' || d.kind === 'rays';
        if (!known && kind !== 'stop') warn(`"${def.label}": tipo desconhecido, será ignorado.`, ref);
        if (known && !(node.type === 'particles' && d.color === '') && !isHexColor(d.color))
          warn(`"${def.label}": cor inválida, será usada a cor padrão.`, ref);
        for (const field of def.fields) {
          if (field.type !== 'number' || (!known && field.key !== 'duration')) continue;
          if (mask && field.showIf && !Array.isArray(field.showIf) && !field.showIf.in.includes(String(kind))) continue;
          const v = d[field.key];
          if (v === undefined && ['top', 'bottom', 'left', 'right', 'opacity', 'direction', 'sway', 'spin'].includes(field.key)) continue;
          if (typeof v !== 'number' || !Number.isFinite(v) || v < field.min! || v > field.max!)
            warn(`"${def.label}": confira o valor de "${field.label}" (${field.min} a ${field.max}).`, ref);
        }
      }
      if (node.type === 'colorLook' && !LOOK_PRESETS.some(p => p.id === d.preset))
        warn('Clima de cor desconhecido, será ignorado.', ref);
      const t = d.transition as Transition | undefined;
      if (t?.kind === 'rule' && def.fields.some(f => f.type === 'transition')) {
        if (node.type !== 'background') warn('Por desenho só funciona no fundo. O ator usará fade.', ref);
        else {
          if (t.rule === 'image' && (typeof t.ruleAssetId !== 'string' || !t.ruleAssetId))
            warn('Escolha uma imagem para a transição por desenho.', ref);
          if (t.rule !== undefined && t.rule !== 'image' && (typeof t.rule !== 'string' || !Object.hasOwn(RULE_PATTERNS, t.rule)))
            warn('Desenho desconhecido. Será usada a diagonal.', ref);
          if (t.soft !== undefined && (!Number.isFinite(t.soft) || t.soft < 0 || t.soft > 1))
            warn('A suavidade do desenho deve ficar entre 0 e 1.', ref);
          if (t.invert !== undefined && typeof t.invert !== 'boolean') warn('Inversão do desenho inválida.', ref);
        }
      } else if (t != null && def.fields.some(f => f.type === 'transition') && !transitionDef(t.kind, node.type !== 'background'))
        warn(`"${def.label}": transição desconhecida, será ignorada.`, ref);
      if (def.category === 'Efeitos' && !fxDef(d.kind))
        warn(`"${def.label}": efeito desconhecido, será ignorado.`, ref);
      if (node.type === 'showCharacter' && d.quickFx != null && d.quickFx !== 'none' && !normalizeQuickEffect(d))
        warn(`"${def.label}": efeito rápido desconhecido, será ignorado.`, ref);
      // saidas flow nao ligadas / ligadas mais de uma vez
      for (const s of def.outputs(d)) {
        if (s.kind !== 'flow') continue;
        const n = links.get(port('out', node.id, s.id)) ?? 0;
        if (n === 0 && s.id !== 'fallback' && s.id !== 'none' && s.id !== 'back') {
          if (node.type === 'mainMenu') {
            const action = resolveMenuAction(project, ref, s.id.slice(4));
            if (action.kind === 'newGame' && !action.target && !d.storyTarget)
              err('Novo jogo precisa de um capítulo com Início.', ref);
            if (action.kind !== 'wire') continue;
          }
          const flows = def.outputs(d).filter(o => o.kind === 'flow');
          const only = flows.length === 1;
          if (only && (quiet ??= sideBranches(graph)).has(node.id)) continue;
          // Sem nome, o id interno (out:btn_…) não diz nada: conta a posição.
          const which = s.label.trim() ? s.label : `${flows.findIndex(o => o.id === s.id) + 1} (sem nome)`;
          warn(only && !s.label.trim() ? `"${def.label}": a saída não está ligada.` : `"${def.label}": saída ${which} não está ligada.`, ref);
        }
        if (n > 1) {
          const targets = targetsOf(graph, node.id, s.id);
          const stops = (at: GraphRef) => willBlock(project, initial ??= newRunState(project, null), at);
          if ((order ??= flowOrder(project)).differentStops(targets, stops))
            warn(graph.kind === 'system'
              ? 'Dois fios desta saída abrem telas diferentes. Elas aparecem uma depois da outra.'
              : 'Dois fios desta saída param em falas ou pausas diferentes. Elas tocam uma depois da outra.', ref);
        }
      }
      // entradas de dados simples com mais de uma aresta
      for (const s of def.inputs(d)) {
        if (s.kind !== 'data' || s.multi) continue;
        const n = links.get(port('in', node.id, s.id)) ?? 0;
        if (n > 1) err(`"${def.label}": entrada ${s.label} aceita só uma ligação.`, ref);
      }
      // referencias
      const v = variables.get(String(d.varId));
      if (v && (node.type === 'remember' || node.type === 'forget') && !v.isMemory)
        warn(`"${def.label}": "${v.name}" não está marcada como memória.`, ref);
      else if (v && node.type === 'setVariable') {
        const op = String(d.op);
        const ok = v.type === 'bool' ? ['set', 'toggle'] : v.type === 'number' ? ['set', 'add', 'sub'] : ['set'];
        if (!ok.includes(op)) err(`"${def.label}": operação "${op}" não serve para variável de ${KIND_NAME[v.type] ?? v.type}.`, ref);
      }
      // condicoes tipadas
      const conds: unknown[] = [];
      if (node.type === 'condition') conds.push(d.cond);
      if (node.type === 'choice') for (const o of itemsOf(node, 'options')) if (o.cond) conds.push(o.cond);
      for (const c of conds) {
        for (const cl of condOf(c).clauses) {
          const v = variables.get(cl.varId);
          if (v && !OPS_BY_TYPE[v.type].includes(cl.op as never)) err(`"${def.label}": a comparação "${cl.op}" não serve para variável de ${KIND_NAME[v.type] ?? v.type}.`, ref);
        }
      }
      if (node.type === 'choice' && itemsOf(node, 'options').length === 0) err('Escolha sem opções.', ref);
      if (node.type === 'mainMenu' && itemsOf(node, 'buttons').length === 0) err('Menu sem botões.', ref);
    }

    for (const [type, n] of graphCount)
      if (n > 1) err(`Capítulo "${graph.name}" tem ${n} nodes "${getDef(type)?.label}" (máximo 1).`);
    if (graph.kind === 'story' && !graph.nodes.some((n) => n.type === 'start'))
      err(`Capítulo "${graph.name}" não tem node Início.`);

    // arestas: existencia, handles validos e tipos compativeis
    for (const e of graph.edges) {
      const ref = { graphId: graph.id, nodeId: e.target };
      const src = nodes.get(e.source);
      const tgt = nodes.get(e.target);
      if (!src || !tgt) {
        err('Um fio aponta para um node que não existe mais.', ref);
        continue;
      }
      const so = socketOf(src.type, src.data, 'out', e.sourceHandle);
      const ti = socketOf(tgt.type, tgt.data, 'in', e.targetHandle);
      if (!so || !ti) {
        err('Ligação com saída/entrada que não existe mais (item removido?).', { graphId: graph.id, nodeId: e.source });
        continue;
      }
      if (so.kind !== ti.kind || (so.kind === 'data' && so.dataType !== ti.dataType))
        err('Ligação entre tipos incompatíveis.', ref);
    }
    // ciclos de dados: so entre nodes puros, nada de fluxo entra num deles
    const pure = (id: string) => !!getDef(nodes.get(id)?.type ?? '')?.pure;
    for (const e of graph.edges) {
      if (!pure(e.source) || !pure(e.target)) continue;
      const others = { ...graph, edges: graph.edges.filter((x) => x !== e) };
      if (wouldCreateDataCycle(others, e.source, e.target))
        err('Ciclo entre nodes de dados.', { graphId: graph.id, nodeId: e.source });
    }
  }

  for (const [type, refs] of projectCount)
    if (refs.length > 1) for (const r of refs) err(`Só pode existir um "${getDef(type)?.label}" no projeto.`, r);
  if (!projectCount.has('gameBoot')) warn('Falta o node "Início do jogo": sem ele o Jogar e o jogo exportado não começam.');

  return issues;
}

/** Pode ligar source:handle -> target:handle? (usado pelo editor ao conectar). */
export function canConnect(
  project: Project,
  graphId: string,
  source: string,
  sourceHandle: string,
  target: string,
  targetHandle: string,
): { ok: true } | { ok: false; reason: string } {
  const graph = project.graphs.find((g) => g.id === graphId);
  if (!graph) return { ok: false, reason: 'grafo' };
  const src = graph.nodes.find((n) => n.id === source);
  const tgt = graph.nodes.find((n) => n.id === target);
  if (!src || !tgt) return { ok: false, reason: 'node' };
  if (source === target) return { ok: false, reason: 'Não dá para ligar um node nele mesmo.' };
  const so = socketOf(src.type, src.data, 'out', sourceHandle);
  const ti = socketOf(tgt.type, tgt.data, 'in', targetHandle);
  if (!so || !ti) return { ok: false, reason: 'Socket inexistente.' };
  if (so.kind !== ti.kind) return { ok: false, reason: 'Fluxo só liga em fluxo; dados só em dados.' };
  if (so.kind === 'data' && so.dataType !== ti.dataType) return { ok: false, reason: `Tipo ${so.dataType} não encaixa em ${ti.dataType}.` };
  if (so.kind === 'data' && wouldCreateDataCycle(graph, source, target)) return { ok: false, reason: 'Criaria um ciclo de dados.' };
  return { ok: true };
}
