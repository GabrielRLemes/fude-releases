import { targetOf } from './fx/targets';
import { assetUses } from './assets';
import { getDef, type FieldDef } from './catalog';
import { menuStoryTarget } from './menu';
import { condOf } from './graph';
import { refKey } from './types';
import type { GraphRef, Project } from './types';

export type RefKind = 'asset' | 'character' | 'expression' | 'variable' | 'scene' | 'start';
export interface RefUse { kind: RefKind; id: string; ref: GraphRef | null; label: string; ok: boolean; problem?: string; severity?: 'error' | 'warning' }   // ref null = config do projeto, fora de node

export function projectRefs(project: Project): RefUse[] {
  const uses: RefUse[] = [];
  const assets = new Map(project.assets.map(a => [a.id, a]));
  const variables = new Map(project.variables.map(v => [v.id, v]));
  const names = new Map(project.variables.map(v => [v.name, v.id]));
  const characters = new Map(project.characters.map(c => [c.id, new Set(c.expressions.map(e => e.id))]));
  const targets = new Map<string, string>();
  for (const graph of project.graphs) for (const n of graph.nodes) {
    if (n.type === 'scene' || n.type === 'start') targets.set(refKey({ graphId: graph.id, nodeId: n.id }), n.type);
  }

  for (const use of assetUses(project)) {
    const asset = assets.get(use.assetId);
    const problem = !asset ? 'Arquivo removido do projeto.' : use.expects && asset.kind !== use.expects
      ? `"${asset.name}" deveria ser ${use.expects === 'image' ? 'uma imagem' : 'um áudio'}.` : undefined;
    uses.push({ kind: 'asset', id: use.assetId, ref: use.ref ?? null, label: use.label, ok: !problem, problem });
  }
  for (const ch of project.characters) {
    const id = ch.defaultExpressionId;
    if (!id) continue;
    const ok = characters.get(ch.id)!.has(id);
    uses.push({ kind: 'expression', id, ref: null, label: ch.name, ok,
      problem: ok ? undefined : `"${ch.name}": expressão padrão inexistente.`, severity: 'warning' });
  }

  for (const graph of project.graphs) for (const node of graph.nodes) {
    const def = getDef(node.type);
    if (!def) continue;
    const ref = { graphId: graph.id, nodeId: node.id };
    const label = def.label;
    const add = (kind: RefKind, id: string, problem?: string, severity: RefUse['severity'] = 'error') => {
      uses.push({ kind, id, ref, label, ok: !problem, ...(problem && { problem: `"${label}": ${problem}`, severity }) });
    };
    function scan(fields: FieldDef[], data: Record<string, unknown>) {
      for (const field of fields) {
        const value = data[field.key];
        const id = typeof value === 'string' ? value : '';
        switch (field.type) {
          case 'items':
            if (Array.isArray(value)) for (const item of value) if (item) scan(field.itemFields ?? [], item);
            break;
          case 'graphRef': {
            if (node.type === 'mainMenu' && field.key === 'storyTarget') {
              if (value != null) add('start', refKey(value as GraphRef), menuStoryTarget(project, node)
                ? undefined : 'destino de história inexistente.');
              break;
            }
            const target = value as GraphRef | null;
            const kind = field.refType!;
            const key = target ? refKey(target) : '';
            add(kind, key, targets.get(key) === kind ? undefined :
              `destino ${kind === 'scene' ? 'de cena' : 'de história'} inexistente.`);
            break;
          }
          case 'variable':
            add('variable', id, variables.has(id) ? undefined : value == null ? 'escolha uma variável.' : 'variável inexistente.');
            break;
          case 'character':
            if (node.type === 'animate' && targetOf(data) !== 'character') break;
            if (node.type === 'camera' && (data.mode === 'point' || data.mode === 'reset')) break;
            if (id || field.key !== 'speakerId')
              add('character', id, characters.has(id) ? undefined : id ? 'personagem inexistente.' : 'escolha um personagem.');
            break;
          case 'expression': {
            const expressions = characters.get(String(data[field.dependsOn!]));
            if (id) add('expression', id, expressions?.has(id) ? undefined : 'expressão não pertence ao personagem.', 'warning');
            break;
          }
          case 'cond': {
            for (const clause of condOf(value).clauses) {
              const variable = clause.varId ?? '';
              add('variable', variable, variables.has(variable) ? undefined : 'condição usa variável inexistente.');
            }
            break;
          }
          case 'text':
          case 'longtext':
          case 'richtext':
            if (id.includes('{')) for (const match of id.matchAll(/\{([A-Za-z_][\w]*)\}/g)) {
              const name = match[1]!;
              const variable = names.get(name);
              if (variable || name !== 'capitulo')
                add('variable', variable ?? name, variable ? undefined : `variável {${name}} inexistente.`, 'warning');
            }
            break;
        }
      }
    }
    scan(def.fields, node.data);
  }
  return uses;
}

export function usesOf(uses: RefUse[], kind: RefKind, id: string): RefUse[] {
  const seen = new Set<string>();
  return uses.filter(use => {
    if (use.kind !== kind || use.id !== id) return false;
    if (!use.ref) return true;
    const key = refKey(use.ref);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
