import { expect, it } from 'vitest';
import { createEmptyProject } from '../core/demo';
import type { Asset } from '../core/types';
import { applyCharacterImages } from './characterImages';

const image = (n: number): Asset => ({ id: 'a' + n, kind: 'image', name: 'Foto ' + n, file: `${String(n).repeat(24)}.png` });

it('sem personagem, cria um com o nome do arquivo; as outras imagens viram expressões', () => {
  const p = createEmptyProject();
  const done = applyCharacterImages(p, null, null, [image(1), image(2)])!;
  expect(p.characters).toMatchObject([{ id: done.characterId, name: 'Foto 1', defaultExpressionId: done.expressionId,
    expressions: [{ name: 'normal', assetId: 'a1' }, { name: 'Foto 2', assetId: 'a2' }] }]);
});

it('preenche a expressão vazia; com imagem, cria uma nova e não troca a antiga', () => {
  const p = createEmptyProject();
  p.characters.push({ id: 'ana', name: 'Ana', color: '#ffffff', defaultExpressionId: 'n', expressions: [{ id: 'n', name: 'normal', assetId: null }] });
  expect(applyCharacterImages(p, 'ana', null, [image(1)])).toEqual({ characterId: 'ana', expressionId: 'n' });
  const next = applyCharacterImages(p, 'ana', 'n', [image(2)])!;
  expect(p.characters[0]!.expressions).toEqual([{ id: 'n', name: 'normal', assetId: 'a1' }, { id: next.expressionId, name: 'Foto 2', assetId: 'a2' }]);
  expect(p.characters[0]!.defaultExpressionId).toBe('n');
  expect(applyCharacterImages(p, 'ana', 'n', [])).toBeNull();
});
