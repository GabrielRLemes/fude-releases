import { expect, it } from 'vitest';
import { createDemoProject } from '../demo';
import { UI_KEYS, uiBuiltin, uiText } from './ui';

const slots = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();

it('pt, en e es têm todos os textos, com os mesmos trechos a preencher', () => {
  for (const key of UI_KEYS) {
    const pt = uiBuiltin('pt-BR', key)!;
    for (const lang of ['en-GB', 'es']) {
      expect(uiBuiltin(lang, key)?.trim(), key).toBeTruthy();
      expect(slots(uiBuiltin(lang, key)!), key).toEqual(slots(pt));
    }
  }
  expect(uiBuiltin('fr', 'save')).toBeUndefined();
  expect(uiBuiltin('__proto__', 'save')).toBeUndefined();
});

it('tradução do autor vale mais que a pronta; sem nenhuma, o idioma original', () => {
  const p = createDemoProject();
  expect(uiText(p)('save')).toBe('Salvar');
  const texts = { '@ui/save': { text: 'Sauver {x}', from: 'Salvar' }, '@ui/load': { text: ' ', from: 'Carregar' } };
  const at = (current: string, base = 'pt-BR') => uiText({ languages: { base, baseName: '', current, list: [{ id: 'fr', name: 'Français', texts }, { id: 'en', name: 'English', texts: {} }] } });
  expect(at('fr')('save', { x: 1 })).toBe('Sauver 1');
  expect(at('fr')('load')).toBe('Carregar');
  expect(at('fr', 'en')('load')).toBe('Load');
  expect(at('en')('slot', { n: 3 })).toBe('Slot 3');
  expect(at('ja', 'ko')('save')).toBe('Salvar');
});
