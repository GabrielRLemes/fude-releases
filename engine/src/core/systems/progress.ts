import { refKey } from '../types';
import { storageKey, type CreateProgressSystem, type Profile } from './api';
import { readOptionalJson } from './storage';

const isStringList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(item => typeof item === 'string');

export const createProgressSystem: CreateProgressSystem = ({ storage, projectId }) => {
  const key = storageKey(projectId, 'profile');
  const seen = new Set<string>();
  const endings = new Set<string>();
  const profile = (): Profile => ({ projectId, seenDialogues: [...seen], endings: [...endings] });
  let dirty = false;

  function restore() {
    const result = readOptionalJson(storage, key);
    if (!result.ok) return result;
    const saved = result.value as Partial<Profile> | null;
    if (saved?.projectId === projectId && isStringList(saved.seenDialogues) && isStringList(saved.endings)) {
      for (const entry of saved.seenDialogues) seen.add(entry);
      for (const entry of saved.endings) endings.add(entry);
    }
    return null;
  }

  let readError = restore();
  return {
    profile,
    onAdvance(events) {
      const before = seen.size + endings.size;
      for (const event of events) {
        if (event.type === 'dialogueShown' || event.type === 'cardShown') seen.add(refKey(event.ref));
        if (event.type === 'endingReached') endings.add(refKey(event.ref));
      }
      if (seen.size + endings.size !== before) dirty = true;
      if (!dirty) return { ok: true, value: undefined };
      // Recupera o perfil antigo antes de gravar após uma indisponibilidade.
      if (readError) readError = restore();
      if (readError) return readError;
      const result = storage.set(key, JSON.stringify(profile()));
      if (result.ok) dirty = false;
      return result;
    },
    percent(allDialogueKeys) {
      const total = new Set(allDialogueKeys);
      if (!total.size) return 0;
      let count = 0;
      for (const entry of total) if (seen.has(entry)) count++;
      return Math.round(count * 1000 / total.size) / 10;
    },
    reset() {
      const result = storage.remove(key);
      if (result.ok) {
        seen.clear();
        endings.clear();
        dirty = false;
        readError = null;
      }
      return result;
    },
  };
};
