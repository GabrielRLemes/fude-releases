import { validRoute } from '../routeFile';
import type { RunState } from '../types';
import {
  SAVE_VERSION, storageKey, type CreateSaveSystem, type Result, type SaveMeta,
  type SaveRecord, type SlotKind, type SlotStatus,
} from './api';
import { failure, readJson } from './storage';

function validMeta(meta: SaveMeta | undefined, slotId: string, kind: SlotKind): meta is SaveMeta {
  return meta?.slotId === slotId && meta.kind === kind &&
    typeof meta.savedAt === 'string' && Number.isFinite(Date.parse(meta.savedAt)) &&
    (meta.sceneName === null || typeof meta.sceneName === 'string') &&
    typeof meta.lastLine === 'string' && Number.isFinite(meta.progress);
}

// A validação injetada compara referências com o projeto. A estrutura básica independe da revisão.
function validState(state: RunState | undefined): boolean {
  return state?.v === 1 && state.vars !== null && typeof state.vars === 'object' && !Array.isArray(state.vars) &&
    Array.isArray(state.characters) && Array.isArray(state.log) &&
    Array.isArray(state.memories) && Array.isArray(state.seenInRun) &&
    Number.isInteger(state.dialogueCount) && state.dialogueCount >= 0 &&
    (state.sceneName === null || typeof state.sceneName === 'string') &&
    (state.blocker === null || typeof state.blocker?.kind === 'string') &&
    (state.cursor === null || typeof state.cursor?.nodeId === 'string') &&
    typeof state.background === 'object' && typeof state.music === 'object';
}

export const createSaveSystem: CreateSaveSystem = opts => {
  const { config, storage, projectId, revision, validate, describe, now = () => new Date() } = opts;
  const slots = new Map<string, SlotKind>();
  for (let i = 1; i <= config.slots; i++) slots.set('m' + i, 'manual');
  for (let i = 1; i <= config.autosaveSlots; i++) slots.set('a' + i, 'auto');
  if (config.quicksave) slots.set('q', 'quick');
  const key = (slotId: string) => storageKey(projectId, 'save', slotId);
  const invalidSlot = failure('notFound', 'Slot inexistente ou indisponível para esta operação.');

  function read(slotId: string): Result<SaveRecord> & { meta?: SaveMeta | null } {
    const kind = slots.get(slotId);
    if (!kind) return invalidSlot;
    const result = readJson(storage, key(slotId));
    if (!result.ok) return result;
    const record = result.value as SaveRecord | null;
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      return failure('corrupt', 'Registro de save inválido.');
    }
    const meta = validMeta(record.meta, slotId, kind) ? record.meta : null;
    const incompatible = (reason: string) => ({ ...failure('incompatible', reason), meta });
    if (record.saveVersion !== SAVE_VERSION) return incompatible('Versão de save incompatível.');
    if (record.projectId !== projectId) return incompatible('Save de outro projeto.');
    if (!meta || !Number.isInteger(record.revision) || !validState(record.state)) {
      return failure('corrupt', 'Dados do save inválidos.');
    }
    try {
      if (!validRoute(record.state.route)) delete record.state.route;
      const reason = validate(record);
      if (reason !== null) return incompatible(reason);
      return { ok: true, value: record };
    } catch {
      return failure('corrupt', 'Falha ao validar o save.');
    }
  }

  function listSlots(): SlotStatus[] {
    return Array.from(slots, ([slotId, kind]): SlotStatus => {
      const result = read(slotId);
      if (result.ok) return { slotId, kind, status: 'ok', meta: result.value.meta };
      const { code, message: reason } = result.error;
      if (code === 'notFound') return { slotId, kind, status: 'empty' };
      if (code === 'incompatible') {
        return { slotId, kind, status: 'incompatible', meta: result.meta ?? null, reason };
      }
      return { slotId, kind, status: 'corrupt', reason };
    });
  }

  // Relógios de baixa resolução podem repetir o milissegundo durante o avanço rápido.
  let lastWrite = -Infinity;
  function write(slotId: string, kind: SlotKind, state: RunState): Result<SaveMeta> {
    try {
      const time = Math.max(now().getTime(), lastWrite + 1);
      const meta = { ...describe(state), slotId, kind, savedAt: new Date(time).toISOString() };
      const record: SaveRecord = { saveVersion: SAVE_VERSION, projectId, revision, meta, state };
      const result = storage.set(key(slotId), JSON.stringify(record));
      if (!result.ok) return result;
      lastWrite = time;
      return { ok: true, value: meta };
    } catch {
      return failure('corrupt', 'Falha ao criar o save.');
    }
  }

  function save(slotId: string, state: RunState): Result<SaveMeta> {
    const kind = slots.get(slotId);
    if (!kind || kind === 'auto') return invalidSlot;
    return write(slotId, kind, state);
  }

  function load(slotId: string): Result<RunState> {
    const result = read(slotId);
    return result.ok ? { ok: true, value: result.value.state } : { ok: false, error: result.error };
  }

  function autosave(state: RunState): Result<SaveMeta> {
    let oldest: SaveMeta | undefined;
    let blocked: Result<never> | undefined;
    for (const [slotId, kind] of slots) {
      if (kind !== 'auto') continue;
      const result = read(slotId);
      if (!result.ok) {
        if (result.error.code === 'notFound') return write(slotId, kind, state);
        // Uma rotação nunca apaga silenciosamente um save que não conseguimos ler.
        blocked ??= { ok: false, error: result.error };
        continue;
      }
      const { meta } = result.value;
      if (!oldest || Date.parse(meta.savedAt) < Date.parse(oldest.savedAt)) oldest = meta;
    }
    return oldest ? write(oldest.slotId, 'auto', state) : blocked ?? invalidSlot;
  }

  return {
    listSlots,
    save,
    load,
    remove: slotId => slots.has(slotId) ? storage.remove(key(slotId)) : invalidSlot,
    quicksave: state => save('q', state),
    quickload: () => load('q'),
    latest() {
      let latest: Extract<SlotStatus, { status: 'ok' }> | null = null;
      for (const slot of listSlots()) {
        if (slot.status !== 'ok') continue;
        if (!latest || Date.parse(slot.meta.savedAt) > Date.parse(latest.meta.savedAt)) latest = slot;
      }
      return latest;
    },
    onAdvance(events, state) {
      const n = config.autosaveEveryNDialogues;
      if (config.autosaveSlots > 0 && events.some(event =>
        (event.type === 'sceneEnter' && config.autosaveOnSceneStart) ||
        (event.type === 'choiceMade' && config.autosaveOnChoice) ||
        (event.type === 'dialogueShown' && n > 0 && state.dialogueCount > 0 && state.dialogueCount % n === 0)
      )) return autosave(state);
      return { ok: true, value: null };
    },
  };
};
