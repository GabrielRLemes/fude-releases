import { expect, it } from 'vitest';
import { allowedPanel, fitBounds } from '../electron/popouts';

const preview = { url: 'about:blank', frameName: 'fude-pop-preview', features: '' };
const generator = { ...preview, frameName: 'fude-pop-generator' };

it('permite apenas os painéis da edição e da janela principal confiável', () => {
  expect(allowedPanel(true, true, false, preview)).toBe('preview');
  expect(allowedPanel(true, true, true, generator)).toBe('generator');
  expect(allowedPanel(true, true, false, generator)).toBeNull();
  expect(allowedPanel(false, true, true, preview)).toBeNull();
  expect(allowedPanel(true, false, true, preview)).toBeNull();
  for (const patch of [{ url: 'about:blank#x' }, { url: 'vnstudio://app/' }, { url: 'https://example.org' },
    { frameName: 'fude-pop-preview ' }, { frameName: '_blank' }, { features: 'width=900' }]) {
    expect(allowedPanel(true, true, true, { ...preview, ...patch })).toBeNull();
  }
});

it('restaura em DIP à esquerda e recupera telas desconectadas ou limites inválidos', () => {
  const primary = { x: 0, y: 0, width: 900, height: 600 };
  const left = { ...primary, x: -900 };
  const saved = { x: -660, y: -20, width: 600, height: 500 };
  expect(fitBounds(saved, primary, [left, primary])).toEqual({ ...saved, y: 0 });
  expect(fitBounds(saved, primary, [primary])).toEqual({ ...saved, x: 150, y: 50 });
  expect(fitBounds({ x: 'bad' }, primary, [primary])).toEqual(primary);
});
