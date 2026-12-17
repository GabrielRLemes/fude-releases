import { expect, it } from 'vitest';
import { createDemoProject } from '../src/core/demo';
import { validateProject } from '../src/core/validate';
import { auditItems } from '../src/core/textAudit';
import type { Project } from '../src/core/types';
import { parseProject } from './projectFiles';

it('objeto com "toString" ou "valueOf" no JSON não derruba a engine', () => {
  const p = createDemoProject();
  const node = p.graphs.flatMap(g => g.nodes).find(n => n.type === 'mainMenu')!;
  const buttons = node.data.buttons as { label: unknown }[];
  buttons[0]!.label = { toString: null, valueOf: 1, ok: 2 };
  const json = JSON.stringify(p);
  expect(() => validateProject(JSON.parse(json))).toThrow();
  const parsed = parseProject(json);
  expect((parsed.graphs.flatMap(g => g.nodes).find(n => n.type === 'mainMenu')!.data.buttons as { label: unknown }[])[0]!.label).toEqual({ ok: 2 });
  expect(() => validateProject(parsed)).not.toThrow();
  expect(() => auditItems(parsed)).not.toThrow();
  // Chave escrita com escape e metadados do gerador, que ficam intactos.
  p.assets.push({ id: 'a1', kind: 'image', file: '0123456789abcdef01234567.png', name: 'a.png', source: { tool: 'comfy', meta: { toString: 'livre', valueOf: 3 } } } as Project['assets'][number]);
  const escaped = JSON.stringify(p).replace('"toString":null', '"to\\u0053tring":null');
  expect(escaped).toContain('to\\u0053tring');
  const again = parseProject(escaped);
  expect(() => validateProject(again)).not.toThrow();
  expect(again.assets.at(-1)!.source!.meta).toEqual({ toString: 'livre', valueOf: 3 });
});
