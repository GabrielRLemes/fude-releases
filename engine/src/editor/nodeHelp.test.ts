import { expect, it } from 'vitest';
import { NODE_DEFS } from '../core/catalog';
import { helpOf } from './nodeHelp';

it.each(NODE_DEFS)('ajuda completa para $type', ({ type }) => {
  const help = helpOf(type);
  expect(help).toBeDefined();
  expect(help?.line).toMatch(/\S/);
  expect(help?.keys).toMatch(/\S/);
  expect(help?.example).toMatch(/\S/);
});
