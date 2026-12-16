// Frases do painel Tradução.

import { getDef } from '../../core/catalog';
import { findNode } from '../../core/graph';
import type { TextProblem, TransUnit } from '../../core/i18n/units';
import type { Project } from '../../core/types';

export function problemText(p: TextProblem): string {
  switch (p.kind) {
    case 'missingVar': return `Falta ${p.what}.`;
    case 'extraVar': return `${p.what} não existe no original.`;
    case 'missingTag': return `Falta a marca ${p.what}.`;
    case 'extraTag': return `A marca ${p.what} não existe no original.`;
    case 'brokenTag': return `A marca ${p.what} está incompleta.`;
  }
}

const FIELD: Record<string, string> = { title: 'título', subtitle: 'subtítulo', kicker: 'linha de cima', name: 'nome', text: 'texto' };

/** quem fala, ou o que este texto é no jogo */
export function whoOf(project: Project, u: TransUnit): string {
  if (u.speakerId !== undefined) return project.characters.find((c) => c.id === u.speakerId)?.name ?? 'Narrador';
  if (u.group === 'ui') return 'Interface';
  if (!u.ref) return u.id.startsWith('@char') ? 'Personagem' : u.id.startsWith('@graph') ? 'Capítulo' : 'Imagem (descrição)';
  const node = findNode(project, u.ref)?.node;
  const type = getDef(node?.type ?? '')?.label ?? '';
  if (u.field.startsWith('option.')) return 'Opção';
  if (u.field.startsWith('button.')) return 'Botão do menu';
  const field = FIELD[u.field.split('.').at(-1)!];
  return field && field !== 'texto' ? `${type}, ${field}` : type;
}
