import { DEFAULT_SETTINGS, storageKey, type CreateSettingsSystem, type PlayerSettings } from './api';
import { readOptionalJson } from './storage';

function apply(base: PlayerSettings, patch: unknown): PlayerSettings {
  const next = { ...base };
  if (!patch || typeof patch !== 'object') return next;
  for (const field of Object.keys(DEFAULT_SETTINGS) as (keyof PlayerSettings)[]) {
    const value = (patch as Partial<PlayerSettings>)[field];
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    const min = field === 'textScale' ? 0.8 : field === 'voiceRate' ? 0.5 : 0;
    const max = field === 'textScale' ? 1.6 : field === 'textSpeed' ? 200 : field === 'autoDelay' ? 10 : field === 'voiceRate' ? 2 : 1;
    const clamped = Math.max(min, Math.min(value, max));
    next[field] = ['motion', 'flashes', 'solidBox', 'plainFont', 'readAloud'].includes(field) ? Math.round(clamped) : clamped;
  }
  return next;
}

export const createSettingsSystem: CreateSettingsSystem = ({ storage, projectId }) => {
  const key = storageKey(projectId, 'settings');
  let current = { ...DEFAULT_SETTINGS };
  function restore() {
    const saved = readOptionalJson(storage, key);
    if (!saved.ok) return saved;
    current = apply(DEFAULT_SETTINGS, saved.value);
    return null;
  }
  let readError = restore();
  const get = () => ({ ...current });
  return {
    get,
    update(patch) {
      if (readError) readError = restore();
      if (readError) return readError;
      const next = apply(current, patch);
      const result = storage.set(key, JSON.stringify(next));
      if (!result.ok) return result;
      current = next;
      return { ok: true, value: get() };
    },
    reset() {
      const result = storage.remove(key);
      if (!result.ok) return result;
      current = { ...DEFAULT_SETTINGS };
      readError = null;
      return { ok: true, value: get() };
    },
  };
};
