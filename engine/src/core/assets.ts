import { getDef } from './catalog';
import { advance, frameOf } from './interpreter';
import type { AdvanceInput, GraphRef, ID, Project, RunState, Transition, ValidationIssue } from './types';

export interface AssetUse {
  assetId: ID;
  expects: 'image' | 'audio' | null;
  ref?: GraphRef;
  characterId?: ID;
  label: string;
}

export function assetUses(project: Project): AssetUse[] {
  const uses: AssetUse[] = [];
  for (const graph of project.graphs) {
    for (const node of graph.nodes) {
      const def = getDef(node.type);
      if (!def) continue;
      const t = node.data.transition as Transition | undefined;
      if (node.type === 'background' && t?.kind === 'rule' && t.rule === 'image'
        && typeof t.ruleAssetId === 'string' && t.ruleAssetId) {
        uses.push({ assetId: t.ruleAssetId, expects: 'image', ref: { graphId: graph.id, nodeId: node.id }, label: 'Por desenho' });
      }
      for (const field of def.fields) {
        if (field.type !== 'asset') continue;
        const assetId = node.data[field.key];
        if (typeof assetId !== 'string' || !assetId) continue;
        if (node.type === 'particles' && node.data.kind !== 'image') continue;
        if (node.type === 'sceneMask' && node.data.shape !== 'image') continue; // sobra de quando era imagem
        const kind = field.key === 'bgAssetId' ? 'image' : field.assetKind;
        uses.push({
          assetId, expects: kind === 'audio' || kind === 'image' ? kind : null,
          ref: { graphId: graph.id, nodeId: node.id }, label: def.label,
        });
      }
    }
  }
  for (const ch of project.characters) {
    for (const expr of ch.expressions) {
      if (expr.assetId) uses.push({ assetId: expr.assetId, expects: 'image', characterId: ch.id, label: ch.name + ' (' + expr.name + ')' });
    }
    const assetId = ch.identity?.refAssetId;
    if (assetId) uses.push({ assetId, expects: 'image', characterId: ch.id, label: 'imagem de referência de ' + ch.name });
  }
  return uses;
}

export function assetIssues(project: Project, files: ReadonlySet<string> | null): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const assets = new Map(project.assets.map(a => [a.id, a]));
  const groups = new Map<ID, AssetUse[]>();
  for (const use of assetUses(project)) {
    const group = groups.get(use.assetId);
    if (group) group.push(use);
    else groups.set(use.assetId, [use]);
  }
  for (const id of new Set([...groups.keys(), ...assets.keys()])) {
    const asset = assets.get(id);
    const uses = groups.get(id) ?? [];
    const missing = asset && files && !files.has(asset.file);
    const relevant = !asset || missing ? uses : uses.filter(u => u.expects && u.expects !== asset.kind);
    const use = relevant[0];
    const more = relevant.length - 1;
    const count = more > 0 ? ` e mais ${more} ${more === 1 ? 'lugar' : 'lugares'}` : '';
    let message: string;
    if (!asset) message = 'Arquivo removido do projeto.';
    else if (missing) message = `"${asset.name}" não está mais na pasta do projeto.`;
    else if (use) message = `"${asset.name}" deveria ser ${use.expects === 'image' ? 'uma imagem' : 'um áudio'}.`;
    else continue;
    if (use) message += ` Usado em ${use.label}${count}.`;
    const target = use?.ref ? { ref: use.ref } : use ? { characterId: use.characterId } : {};
    issues.push({ severity: 'warning', message, ...target, ...(asset && { assetId: id }) });
  }
  return issues;
}

export function frameImages(project: Project, state: RunState): ID[] {
  const ids = new Set<ID>();
  const add = (id: unknown) => {
    if (typeof id === 'string' && project.assets.some(a => a.id === id && a.kind === 'image')) ids.add(id);
  };
  add(state.background?.assetId);
  const t = state.background?.transition;
  if (t?.kind === 'rule' && t.rule === 'image' && t.duration > 0
    && state.background?.assetId && ids.has(state.background.assetId) && frameOf(state).motion?.background !== undefined)
    add(t.ruleAssetId);
  add(state.mask?.assetId);
  add(state.particles?.assetId);
  for (const actor of state.characters) {
    const ch = project.characters.find(c => c.id === actor.characterId);
    add(ch?.expressions.find(e => e.id === actor.expressionId)?.assetId);
  }
  const b = state.blocker;
  if (b?.kind === 'wait' || b?.kind === 'end') add(b.card?.assetId);
  if (b?.kind === 'screen' && b.screen === 'mainMenu') add(b.data.backgroundAssetId);
  return [...ids];
}

export function upcomingImages(project: Project, state: RunState, depth = 2): ID[] {
  const ids = new Set<ID>();
  let budget = 512;
  function peek(from: RunState, input: AdvanceInput) {
    const r = advance(project, from, input, { maxSteps: budget, stopOnError: true });
    budget -= Math.max(1, r.steps);
    if (!r.state.blocker || r.state.blocker.kind === 'error') return;
    for (const id of frameImages(project, r.state)) ids.add(id);
    return r.state;
  }
  try {
    let current: RunState | undefined = state;
    while (current && depth-- > 0 && budget > 0) {
      const b = current.blocker;
      if (b?.kind === 'choice') {
        for (const option of b.options) {
          if (budget <= 0) break;
          peek(current, { kind: 'choose', optionId: option.id });
        }
        break;
      }
      if (b && b.kind !== 'dialogue' && b.kind !== 'wait') break;
      current = peek(current, { kind: 'continue' });
    }
  } catch {
    // Um trecho inválido durante a edição não pode interromper o quadro atual.
  }
  return [...ids];
}
