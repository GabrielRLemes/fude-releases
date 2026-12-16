import { storageKey, type KeyValueStorage } from './api';

export function createLanguageChoice({ storage, projectId }: { storage: KeyValueStorage; projectId: string }) {
  const key = storageKey(projectId, 'language');
  return {
    get() {
      const result = storage.get(key);
      return result.ok ? result.value : null;
    },
    set: (id: string) => storage.set(key, id),
  };
}
