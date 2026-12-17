import { newId } from '../core/ids';
import type { Asset, Character, ID, Project } from '../core/types';

/** Imagens importadas num node de personagem viram expressões: a primeira ocupa a expressão escolhida se ela estiver sem imagem. */
export function applyCharacterImages(p: Project, characterId: unknown, expressionId: unknown, images: Asset[]): { characterId: ID; expressionId: ID } | null {
  if (!images.length) return null;
  const rest = [...images];
  let chosen: ID | undefined;
  let ch: Character | undefined = p.characters.find((c) => c.id === characterId);
  if (!ch) {
    const first = rest.shift()!;
    chosen = newId('expr');
    p.characters.push({
      id: newId('char'), name: first.name, color: '#88aaff',
      expressions: [{ id: chosen, name: 'normal', assetId: first.id }], defaultExpressionId: chosen,
    });
    ch = p.characters.at(-1)!;
  } else {
    const now = ch.expressions.find((e) => e.id === (expressionId || ch!.defaultExpressionId));
    if (now && !now.assetId) {
      now.assetId = rest.shift()!.id;
      chosen = now.id;
    }
  }
  for (const image of rest) {
    const id = newId('expr');
    ch.expressions.push({ id, name: image.name, assetId: image.id });
    chosen ??= id;
  }
  ch.defaultExpressionId ??= chosen!;
  return { characterId: ch.id, expressionId: chosen! };
}
