import { applyPatches, enablePatches, produceWithPatches, setAutoFreeze, type Patch } from 'immer';
import type { Project } from '../core/types';

enablePatches();
setAutoFreeze(import.meta.env.DEV || import.meta.env.MODE === 'test');

export interface CommitOptions {
  semantic?: boolean;
  group?: string;
  graphId?: string;
}

export interface HistEntry extends CommitOptions {
  label: string;
  patches: Patch[];
  inverse: Patch[];
  semantic: boolean;
  at: number;
}

export function edit(project: Project, label: string, recipe: (p: Project) => void, options: CommitOptions = {}) {
  // O retorno de push/splice não deve substituir o projeto.
  const [next, patches, inverse] = produceWithPatches(project, draft => { recipe(draft); });
  const entry: HistEntry = { ...options, semantic: options.semantic ?? true, label, patches, inverse, at: Date.now() };
  return { next, entry };
}

export function combine(label: string, entries: HistEntry[]): HistEntry {
  return {
    label, graphId: entries[0]?.graphId, at: entries.at(-1)!.at,
    semantic: entries.some(e => e.semantic),
    patches: entries.flatMap(e => e.patches),
    inverse: entries.slice().reverse().flatMap(e => e.inverse),
  };
}

export class History {
  private past: HistEntry[] = [];
  private future: HistEntry[] = [];
  private grouping = false;

  get labels() {
    return {
      canUndo: !!this.past.length, undoLabel: this.past.at(-1)?.label ?? null,
      canRedo: !!this.future.length, redoLabel: this.future.at(-1)?.label ?? null,
    };
  }

  push(entry: HistEntry) {
    if (!entry.patches.length) return;
    const last = this.past.at(-1);
    if (this.grouping && entry.group && last?.group === entry.group &&
        last.graphId === entry.graphId && entry.at - last.at < 1000) {
      this.past.pop();
      entry = { ...combine(entry.label, [last, entry]), group: entry.group };
    }
    this.past.push(entry);
    if (this.past.length > 200) this.past.shift();
    this.future.length = 0;
    this.grouping = true;
  }

  step(project: Project, redo: boolean) {
    const from = redo ? this.future : this.past;
    const entry = from.at(-1);
    if (!entry) return;
    const next = applyPatches(project, redo ? entry.patches : entry.inverse);
    from.pop();
    (redo ? this.past : this.future).push(entry);
    this.grouping = false;
    return { next, entry };
  }
}
