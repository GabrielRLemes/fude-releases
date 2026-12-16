import { uiText } from './i18n/ui';
import { configOf } from './graph';
import { frameOf } from './interpreter';
import { DEFAULT_HUD_CONFIG } from './systems/api';
import { stripMarkup } from './text/markup';
import type { Frame, Project, RunState } from './types';

function description(project: Project, assetId?: string | null): string {
  const alt = assetId && project.assets.find(a => a.id === assetId)?.alt;
  return typeof alt === 'string' ? alt.trim() : '';
}

export function altOf(project: Project, characterId: string, expressionId: string | null): string {
  const actor = project.characters.find(c => c.id === characterId);
  if (!actor) return '';
  const expression = actor.expressions.find(e => e.id === expressionId);
  return description(project, expression?.assetId) || [actor.name, expression?.name].filter(Boolean).join(', ');
}

// silhueta esconde quem é, também para quem ouve
const secret = (c: Frame['characters'][number]) => c.effects.some(fx => fx.kind === 'silhouette');

/** Sem nome na caixa, só quem está à vista na cena é nomeado: quem ouve sabe o mesmo que quem vê. */
function speakerOf(project: Project, run: RunState, b: Extract<RunState['blocker'], { kind: 'dialogue' }>): string | null {
  if (configOf(project, 'hudConfig', DEFAULT_HUD_CONFIG).speakerStyle !== 'hidden') return b.speakerName;
  const actor = frameOf(run).characters.find(c => c.characterId === b.speakerId);
  return actor && actor.opacity !== 0 && !secret(actor) ? b.speakerName : null;
}

export function sceneAlt(project: Project, frame: Frame, before?: Frame): string {
  const parts: string[] = [];
  const bg = frame.background?.assetId;
  if (bg && bg !== before?.background?.assetId) parts.push(description(project, bg));
  for (const actor of frame.characters) {
    if (actor.opacity === 0) continue;
    const prev = before?.characters.find(c => c.characterId === actor.characterId && c.opacity !== 0);
    if (secret(actor)) {
      if (!prev || !secret(prev)) parts.push(uiText(project)('silhouette'));
    } else if (!prev || secret(prev) || prev.expressionId !== actor.expressionId) parts.push(altOf(project, actor.characterId, actor.expressionId));
  }
  return parts.filter(Boolean).join('. ');
}

export function spokenOf(project: Project, run: RunState): string | null {
  const b = run.blocker;
  if (!b) return null;
  switch (b.kind) {
    case 'dialogue':
      return [speakerOf(project, run, b), stripMarkup(b.text).trim()].filter(Boolean).join(': ') || null;
    case 'choice':
      return b.options.map((o, i) => `${i + 1}. ${stripMarkup(o.text)}`).join('\n') || null;
    case 'error':
      return stripMarkup(b.message) || null;
    case 'wait':
    case 'end': {
      const c = b.card;
      if (!c) return b.kind === 'end' ? b.endingName || uiText(project)('end') : null;
      return [description(project, c.assetId), c.kicker, c.title, c.subtitle, c.text]
        .filter(Boolean).map(stripMarkup).join('. ') || null;
    }
    default:
      return null;
  }
}
