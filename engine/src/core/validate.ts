// Validacao do projeto (D7 + R1.1–R1.4, R1.9). Roda no editor e antes do preview/jogador.

import { textName } from './text/stageText';
import { getDef, socketOf } from './catalog';
import { wouldCreateDataCycle } from './data';
import { maskShape, RULE_PATTERNS } from './fx/rules';
import { particleKind } from './fx/particles';
import { LOOK_PRESETS } from './fx/look';
import { isHexColor, transitionDef } from './fx/transitions';
import { fxDef, normalizeQuickEffect } from './fx/registry';
import { findNode, variableById } from './graph';
import type { GraphRef, Project, Transition, ValidationIssue } from './types';
import { OPS_BY_TYPE } from './types';

type Items = { id: string; [k: string]: unknown }[];

export function validateProject(project: Project): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const err = (message: string, ref?: GraphRef) => issues.push({ severity: 'error', message, ref });
  const warn = (message: string, ref?: GraphRef) => issues.push({ severity: 'warning', message, ref });

  const textNames = new Set(project.graphs.flatMap(g =>
    g.nodes.filter(n => n.type === 'showText').map(n => textName(n.data.name) || 'Texto')));

  // singletons de projeto
  const projectCount = new Map<string, GraphRef[]>();

  for (const graph of project.graphs) {
    const graphCount = new Map<string, number>();
    const nodeIds = new Set(graph.nodes.map((n) => n.id));

    for (const node of graph.nodes) {
      const ref = { graphId: graph.id, nodeId: node.id };
      const def = getDef(node.type);
      if (!def) {
        err(`Tipo de node desconhecido: ${node.type}`, ref);
        continue;
      }
      if (!def.graphKinds.includes(graph.kind)) warn(`"${def.label}" não pertence a um grafo do tipo ${graph.kind}.`, ref);
      if (def.singleton === 'project') projectCount.set(node.type, [...(projectCount.get(node.type) ?? []), ref]);
      if (def.singleton === 'graph') graphCount.set(node.type, (graphCount.get(node.type) ?? 0) + 1);

      const d = node.data;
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
        const n = graph.edges.filter((e) => e.source === node.id && e.sourceHandle === s.id).length;
        if (n === 0 && s.id !== 'fallback' && s.id !== 'none' && s.id !== 'back')
          warn(`"${def.label}": saída ${s.label || s.id} não está ligada.`, ref);
        if (n > 1) err(`"${def.label}": saída ${s.label || s.id} tem mais de uma ligação.`, ref);
      }
      // entradas de dados simples com mais de uma aresta
      for (const s of def.inputs(d)) {
        if (s.kind !== 'data' || s.multi) continue;
        const n = graph.edges.filter((e) => e.target === node.id && e.targetHandle === s.id).length;
        if (n > 1) err(`"${def.label}": entrada ${s.label} aceita só uma ligação.`, ref);
      }
      // referencias
      if (node.type === 'jump' || node.type === 'newGame') {
        const want = node.type === 'jump' ? 'scene' : 'start';
        const t = d.target as GraphRef | null;
        const found = t ? findNode(project, t) : undefined;
        if (!found || found.node.type !== want)
          err(`"${def.label}": destino ${want === 'scene' ? 'de cena' : 'de história'} inexistente.`, ref);
      }
      for (const key of ['varId']) {
        if (!(key in d) || d[key] === null) {
          if (['setVariable', 'remember', 'forget', 'switch'].includes(node.type)) err(`"${def.label}": escolha uma variável.`, ref);
          continue;
        }
        const v = variableById(project, d[key]);
        if (!v) err(`"${def.label}": variável inexistente.`, ref);
        else if ((node.type === 'remember' || node.type === 'forget') && !v.isMemory)
          warn(`"${def.label}": "${v.name}" não está marcada como memória.`, ref);
        else if (node.type === 'setVariable') {
          const op = String(d.op);
          const ok = v.type === 'bool' ? ['set', 'toggle'] : v.type === 'number' ? ['set', 'add', 'sub'] : ['set'];
          if (!ok.includes(op)) err(`"${def.label}": operação "${op}" inválida para ${v.type}.`, ref);
        }
      }
      const cameraTarget = node.type === 'camera' && d.mode !== 'point' && d.mode !== 'reset';
      for (const key of ['characterId', 'speakerId']) {
        if (node.type === 'camera' && !cameraTarget) continue;
        const cid = d[key];
        if (typeof cid === 'string' && cid && !project.characters.some((c) => c.id === cid))
          err(`"${def.label}": personagem inexistente.`, ref);
      }
      if ((cameraTarget || ['showCharacter', 'moveCharacter', 'hideCharacter', 'expression', 'characterAction'].includes(node.type)) && !d.characterId)
        err(`"${def.label}": escolha um personagem.`, ref);
      // condicoes tipadas
      const conds: unknown[] = [];
      if (node.type === 'condition') conds.push(d.cond);
      if (node.type === 'choice') for (const o of (d.options as Items) ?? []) if (o.cond) conds.push(o.cond);
      for (const c of conds) {
        const clauses = (c as { all?: unknown[]; any?: unknown[] }).all ?? (c as { any?: unknown[] }).any ?? [];
        for (const cl of clauses as { varId: string; op: string }[]) {
          const v = variableById(project, cl.varId);
          if (!v) err(`"${def.label}": condição usa variável inexistente.`, ref);
          else if (!OPS_BY_TYPE[v.type].includes(cl.op as never)) err(`"${def.label}": operador "${cl.op}" inválido para ${v.type}.`, ref);
        }
      }
      if (node.type === 'choice' && ((d.options as Items) ?? []).length === 0) err('Escolha sem opções.', ref);
      if (node.type === 'mainMenu' && ((d.buttons as Items) ?? []).length === 0) err('Menu sem botões.', ref);
    }

    for (const [type, n] of graphCount)
      if (n > 1) err(`Grafo "${graph.name}" tem ${n} nodes "${getDef(type)?.label}" (máximo 1).`);
    if (graph.kind === 'story' && !graph.nodes.some((n) => n.type === 'start'))
      err(`Grafo de história "${graph.name}" não tem node Início.`);

    // arestas: existencia, handles validos e tipos compativeis
    for (const e of graph.edges) {
      const ref = { graphId: graph.id, nodeId: e.target };
      if (!nodeIds.has(e.source) || !nodeIds.has(e.target)) {
        err('Ligação aponta para node inexistente.', ref);
        continue;
      }
      const src = graph.nodes.find((n) => n.id === e.source)!;
      const tgt = graph.nodes.find((n) => n.id === e.target)!;
      const so = socketOf(src.type, src.data, 'out', e.sourceHandle);
      const ti = socketOf(tgt.type, tgt.data, 'in', e.targetHandle);
      if (!so || !ti) {
        err('Ligação com saída/entrada que não existe mais (item removido?).', { graphId: graph.id, nodeId: e.source });
        continue;
      }
      if (so.kind !== ti.kind || (so.kind === 'data' && so.dataType !== ti.dataType))
        err('Ligação entre tipos incompatíveis.', ref);
    }
    // ciclos de dados
    for (const e of graph.edges) {
      const others = { ...graph, edges: graph.edges.filter((x) => x !== e) };
      if (wouldCreateDataCycle(others, e.source, e.target) && getDef(graph.nodes.find((n) => n.id === e.source)?.type ?? '')?.pure)
        err('Ciclo entre nodes de dados.', { graphId: graph.id, nodeId: e.source });
    }
  }

  for (const [type, refs] of projectCount)
    if (refs.length > 1) for (const r of refs) err(`Só pode existir um "${getDef(type)?.label}" no projeto.`, r);
  if (!projectCount.has('gameBoot')) warn('Projeto sem "Início do jogo" (gameBoot): o modo Jogar não funciona.');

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
