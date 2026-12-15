// "Usado em N" (etapa 15): onde uma variavel, personagem, expressao ou arquivo aparece, e o aviso antes de apagar.

import { CaretDownIcon, CaretRightIcon } from '@phosphor-icons/react';
import { useState } from 'react';
import { getDef } from '../core/catalog';
import { findNode } from '../core/graph';
import { projectRefs, type RefKind, type RefUse } from '../core/refs';
import { refKey, type Project } from '../core/types';
import { summarize } from './Canvas';
import { askConfirm } from './dialogs';
import { useEditor } from './store';

/** o projeto e imutavel: uma conta por versao, para todos os cartoes */
const cache = new WeakMap<Project, Map<string, RefUse[]>>();
export function usesIn(project: Project, kind: RefKind, id: string): RefUse[] {
  let byId = cache.get(project);
  if (!byId) {
    byId = new Map();
    for (const u of projectRefs(project)) {
      const key = `${u.kind}:${u.id}`;
      byId.get(key)?.push(u) ?? byId.set(key, [u]);
    }
    cache.set(project, byId);
  }
  return byId.get(`${kind}:${id}`) ?? [];
}

/** um node que usa duas vezes conta uma */
const places = (uses: RefUse[]): RefUse[] => {
  // a expressao padrao do proprio personagem nao conta: apagar escolhe outra
  const seen = new Set<string>();
  return uses.filter((u) => {
    if (u.kind === 'expression' && !u.ref) return false;
    const key = u.ref ? refKey(u.ref) : `fora:${u.label}`;
    return !seen.has(key) && !!seen.add(key);
  });
};

/**
 * true = pode apagar. So pergunta quando muda algo; da para desfazer de qualquer jeito.
 * `effect` diz o que acontece com quem usa. Se os usos mudarem com a pergunta aberta, pergunta de novo.
 */
export async function confirmRemove(kind: RefKind, id: string, name: string,
  effect: (n: number) => string | null = (n) => n === 0 ? null : `${n === 1 ? '1 lugar usa e vai ficar' : `${n} lugares usam e vão ficar`} com aviso em Problemas.`): Promise<boolean> {
  const ask = () => {
    const { project } = useEditor.getState();
    return { id: project?.meta.projectId, text: project && effect(places(usesIn(project, kind, id)).length) };
  };
  for (let now = ask(); ;) {
    if (!now.id) return false;
    if (!now.text) return true;
    if (!(await askConfirm(`Apagar "${name}"? ${now.text}`, 'Apagar'))) return false;
    const later = ask();
    if (later.id !== now.id) return false;
    if (later.text === now.text) return true;
    now = later;
  }
}

/** apagar expressao: quem a pede cai na padrao; apagar a padrao troca a imagem de quem nao pede nenhuma */
export const expressionEffect = (characterId: string, id: string) => (n: number): string | null => {
  const project = useEditor.getState().project;
  const c = project?.characters.find((x) => x.id === characterId); // relido: a padrao pode mudar com a pergunta aberta
  if (!project || !c) return null;
  const next = c.expressions.find((e) => e.id !== id)?.name ?? '';
  const asked = n > 0 ? `${n === 1 ? '1 lugar usa' : `${n} lugares usam`} esta expressão e ${n === 1 ? 'vai' : 'vão'} ficar com aviso em Problemas.` : '';
  const implied = c.defaultExpressionId === id && usesIn(project, 'character', c.id).length > 0
    ? `Ela é a padrão: quem mostra ${c.name} sem escolher expressão passa a mostrar "${next}".` : '';
  return [asked, implied].filter(Boolean).join(' ') || null;
};

export function UsedIn({ kind, id }: { kind: RefKind; id: string }) {
  const project = useEditor((s) => s.project)!;
  const select = useEditor((s) => s.select);
  const [open, setOpen] = useState(false);
  const uses = places(usesIn(project, kind, id));
  if (!uses.length) return <small className="hint used-none">Não usado.</small>;
  return (
    <div className="used-in">
      <button className="path-group" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <CaretDownIcon /> : <CaretRightIcon />} Usado em {uses.length}</button>
      {open && uses.map((u, i) => {
        const at = u.ref && findNode(project, u.ref);
        return (
          <button key={i} className="path-go" disabled={!at} title={at ? 'Ir ao node' : undefined} onClick={() => u.ref && select(u.ref, true)}>
            <span>{at ? `${getDef(at.node.type)?.label ?? at.node.type}: ${summarize(project, at.node)}` : u.label}{at && project.graphs.length > 1 && <i> · {at.graph.name}</i>}</span>
          </button>
        );
      })}
    </div>
  );
}
