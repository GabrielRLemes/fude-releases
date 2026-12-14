import { expect, it } from 'vitest';
import { createEmptyProject } from '../core/demo';
import { edit, History } from './history';

it('aplica patches, preserva grafos intactos e agrupa apenas dentro da janela', () => {
  const h = new History();
  const original = createEmptyProject();
  let p = original;
  for (const at of [1, 900, 1800, 2800]) {
    const { next, entry } = edit(p, 'Digitar', d => { d.graphs[0]!.name = String(at); }, { group: 'nome' });
    p = next;
    h.push({ ...entry, at });
  }
  expect(p.graphs[1]).toBe(original.graphs[1]);
  const first = h.step(p, false)!.next;
  expect(first.graphs[0]!.name).toBe('1800');
  const back = h.step(first, false)!.next;
  expect(back).toEqual(original);
  expect(h.labels.canUndo).toBe(false);
  expect(h.step(back, true)!.next).toEqual(first);
  h.push(edit(first, 'Outra ação', d => { d.meta.title = 'A'; }).entry);
  expect(h.labels.canRedo).toBe(false);
});

it('limita a 200 passos e ignora receitas sem mudança', () => {
  const h = new History();
  let p = createEmptyProject();
  for (let i = 0; i <= 200; i++) {
    const { next, entry } = edit(p, String(i), d => { d.meta.title = String(i); });
    h.push(entry);
    p = next;
  }
  h.push(edit(p, 'Nada', () => {}).entry);
  expect(h.labels.undoLabel).toBe('200');
  for (let i = 0; i < 200; i++) p = h.step(p, false)!.next;
  expect(p.meta.title).toBe('0');
  expect(h.labels.canUndo).toBe(false);
});
