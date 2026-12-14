import type { KeyValueStorage, Result, StorageErrorCode } from './api';

export const failure = (code: StorageErrorCode, message: string) =>
  ({ ok: false, error: { code, message } } as const);

function access<T>(operation: () => T): Result<T> {
  try {
    return { ok: true, value: operation() };
  } catch (error) {
    if (error && typeof error === 'object' && (
      ('name' in error && (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED')) ||
      ('code' in error && error.code === 1014)
    )) {
      return failure('quota', 'Espaço de armazenamento insuficiente.');
    }
    return failure('unavailable', 'Armazenamento indisponível.');
  }
}

export function createLocalStorage(ls?: Storage): KeyValueStorage {
  // Até o acesso a window.localStorage pode lançar SecurityError.
  const storage = () => ls ?? window.localStorage;
  return {
    get: key => access(() => storage().getItem(key)),
    set: (key, value) => access(() => storage().setItem(key, value)),
    remove: key => access(() => storage().removeItem(key)),
    keys: prefix => access(() => {
      const source = storage();
      const keys: string[] = [];
      for (let i = 0; i < source.length; i++) {
        const key = source.key(i);
        if (key?.startsWith(prefix)) keys.push(key);
      }
      return keys;
    }),
  };
}

/** Os testes podem alternar as falhas sem trocar a instância nem apagar os dados. */
export function createMemoryStorage(opts: { quota?: boolean; unavailable?: boolean } = {}): KeyValueStorage {
  const data = new Map<string, string>();
  const unavailable = failure('unavailable', 'Armazenamento indisponível.');
  return {
    get: key => opts.unavailable ? unavailable : { ok: true, value: data.get(key) ?? null },
    set(key, value) {
      if (opts.unavailable) return unavailable;
      if (opts.quota) return failure('quota', 'Espaço de armazenamento insuficiente.');
      data.set(key, value);
      return { ok: true, value: undefined };
    },
    remove(key) {
      if (opts.unavailable) return unavailable;
      data.delete(key);
      return { ok: true, value: undefined };
    },
    keys: prefix => opts.unavailable ? unavailable :
      { ok: true, value: [...data.keys()].filter(key => key.startsWith(prefix)) },
  };
}

export function readJson(storage: KeyValueStorage, key: string): Result<unknown> {
  const raw = storage.get(key);
  if (!raw.ok) return raw;
  if (raw.value === null) return failure('notFound', 'Registro não encontrado.');
  try {
    return { ok: true, value: JSON.parse(raw.value) };
  } catch {
    return failure('corrupt', 'JSON inválido.');
  }
}

/** Perfil e preferências toleram conteúdo inválido, mas não podem sobrescrever dados inacessíveis. */
export function readOptionalJson(storage: KeyValueStorage, key: string): Result<unknown> {
  const result = readJson(storage, key);
  if (!result.ok && (result.error.code === 'notFound' || result.error.code === 'corrupt')) {
    return { ok: true, value: null };
  }
  return result;
}
