import { expect, it } from 'vitest';
import { createDemoProject } from './demo';
import { repairProject } from './repair';
import { scriptText } from './script';
import { validateProject } from './validate';

it('nome que não é texto e tipo de variável desconhecido são consertados na abertura', () => {
  const p = createDemoProject();
  (p.characters[0] as { name: unknown }).name = JSON.parse('{"toString":null}');
  (p.characters[0]!.expressions[0] as { name: unknown }).name = 7;
  p.variables = [
    { id: 'a', name: 'a', type: 'xyz' as never, default: 'oi', isMemory: false },
    { id: 'b', name: 3 as never, type: 'number', default: NaN, isMemory: 'sim' as never },
    { id: 'c', name: 'c', type: 'bool', default: 'true', isMemory: false },
  ];
  repairProject(p);
  expect(p.characters[0]!.name).toBe('');
  expect(p.characters[0]!.expressions[0]!.name).toBe('7');
  expect(p.variables).toEqual([
    { id: 'a', name: 'a', type: 'string', default: 'oi', isMemory: false },
    { id: 'b', name: '3', type: 'number', default: 0, isMemory: false },
    { id: 'c', name: 'c', type: 'bool', default: true, isMemory: false },
  ]);
  expect(() => p.graphs.forEach(g => scriptText(p, g.id))).not.toThrow();
  expect(() => validateProject(p)).not.toThrow();
});
