import { expect, it } from 'vitest';
import { createEmptyProject } from '../../core/demo';
import type { GNode } from '../../core/types';
import { candidateFor, candidatesFor, canInsert } from './compat';

const node = (type: string): GNode => ({ id: type, type, data: {}, position: { x: 0, y: 0 } });

it('filtra saída por tipo de dados e ignora portas ausentes', () => {
  const p = createEmptyProject();
  const g = p.graphs[0]!;
  g.nodes.push(node('textStyle'));
  const end = { nodeId: 'textStyle', handleId: 'value', side: 'source' } as const;
  expect(candidatesFor(p, g.id, end)).toEqual([{ type: 'dialogue', socketId: 'style' }, { type: 'showText', socketId: 'style' }]);
  expect(candidatesFor(p, g.id, { ...end, handleId: 'in' })).toEqual([]);
  expect(candidatesFor(p, 'ausente', end)).toEqual([]);
});

it('busca pela entrada e respeita tipo de grafo, singletons e saídas dinâmicas', () => {
  const p = createEmptyProject();
  const story = p.graphs[0]!;
  story.nodes.push(node('end'));
  const end = { nodeId: 'end', handleId: 'in', side: 'target' } as const;
  const types = candidatesFor(p, story.id, end).map((c) => c.type);
  expect(types).toContain('dialogue');
  expect(types).not.toContain('start');
  expect(types).not.toContain('mainMenu');
  expect(types).not.toContain('end');
  expect(candidateFor(p, story.id, end, 'choice', { options: [{ id: 'a' }] })).toBe('out:a');
  story.nodes.shift();
  expect(candidatesFor(p, story.id, end)).toContainEqual({ type: 'start', socketId: 'out' });
  const system = { ...p.graphs[1]!, id: 'outra', nodes: [node('newGame')] };
  p.graphs.push(system);
  expect(candidatesFor(p, system.id, { ...end, nodeId: 'newGame' }).map((c) => c.type)).not.toContain('gameBoot');
});

it('insere somente nodes livres com as duas portas compatíveis, sem alterar o grafo', () => {
  const p = createEmptyProject();
  const g = p.graphs[0]!;
  g.nodes.push(node('end'), node('dialogue'), node('scene'), node('jump'), node('textStyle'));
  g.edges.push(
    { id: 'a', source: g.nodes[0]!.id, sourceHandle: 'out', target: 'end', targetHandle: 'in' },
    { id: 'b', source: 'textStyle', sourceHandle: 'value', target: 'dialogue', targetHandle: 'style' },
  );
  const before = structuredClone(p);
  expect(canInsert(p, g.id, 'scene', 'a')).toEqual({ inHandle: 'in', outHandle: 'out' });
  expect(canInsert(p, g.id, 'dialogue', 'a')).toBeNull();
  expect(canInsert(p, g.id, 'jump', 'a')).toBeNull();
  expect(canInsert(p, g.id, 'scene', 'b')).toBeNull();
  expect(canInsert(p, g.id, 'scene', 'ausente')).toBeNull();
  expect(p).toEqual(before);
});
