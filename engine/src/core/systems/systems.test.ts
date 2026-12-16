import { describe, expect, it, vi } from 'vitest';
import { refKey, type GameEvent, type RunState } from '../types';
import {
  DEFAULT_PROGRESS_CONFIG, DEFAULT_REWIND_CONFIG, DEFAULT_SAVE_CONFIG, DEFAULT_SETTINGS,
  SAVE_VERSION, storageKey, type Result, type SaveConfig, type SaveSystemOptions,
} from './api';
import {
  createLocalStorage, createMemoryStorage, createProgressSystem, createRewindSystem, createSaveSystem, createSettingsSystem,
} from './index';

const ref = { graphId: 'story', nodeId: 'line' };
const dialogue: GameEvent = { type: 'dialogueShown', ref };
const scene: GameEvent = { type: 'sceneEnter', ref: { ...ref, nodeId: 'scene' }, name: 'Praça' };
const choice: GameEvent = { type: 'choiceMade', ref: { ...ref, nodeId: 'choice' }, optionId: 'yes' };
const ending: GameEvent = { type: 'endingReached', ref: { ...ref, nodeId: 'end' }, name: 'Fim' };

function state(dialogueCount: number): RunState {
  return {
    v: 1, cursor: null,
    blocker: { kind: 'dialogue', ref: { ...ref }, speakerId: null, speakerName: null,
      text: 'Olá', style: null, speed: 1 },
    vars: { count: dialogueCount }, background: null, characters: [], music: null,
    log: [{ ref: { ...ref }, speakerName: null, text: 'Olá' }], memories: [],
    seenInRun: [refKey(ref)], sceneName: 'Praça', dialogueCount,
  };
}

function value<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

const error = (code: string) => ({ ok: false, error: { code } });
const key = (slot: string) => storageKey('one', 'save', slot);
function options(config: Partial<SaveConfig> = {}): SaveSystemOptions {
  return {
    config: { ...DEFAULT_SAVE_CONFIG, slots: 2, autosaveSlots: 2, ...config },
    projectId: 'one', revision: 7, storage: createMemoryStorage(),
    describe: run => ({ sceneName: run.sceneName, progress: 25, lastLine: run.log.at(-1)?.text ?? '' }),
    validate: () => null,
    now: () => new Date('2026-01-01T00:00:00Z'),
  };
}

describe('saves', () => {
  it('lista na ordem do contrato e carrega o snapshot sem reexecutar o host', () => {
    const opts = options();
    const describe = vi.fn(opts.describe);
    const saves = createSaveSystem({ ...opts, describe });
    expect(saves.listSlots().map(slot => slot.slotId)).toEqual(['m1', 'm2', 'a1', 'a2', 'q']);
    expect(saves.latest()).toBeNull();
    const run = state(1);
    const meta = value(saves.save('m1', run));
    expect(meta).toEqual({ slotId: 'm1', kind: 'manual', sceneName: 'Praça', progress: 25,
      savedAt: '2026-01-01T00:00:00.000Z', lastLine: 'Olá' });
    run.vars.count = 99;
    expect(JSON.parse(value(opts.storage.get(key('m1')))!)).toEqual({
      saveVersion: SAVE_VERSION, projectId: 'one', revision: 7, meta, state: state(1),
    });
    expect(value(saves.load('m1'))).toEqual(state(1));
    expect(describe).toHaveBeenCalledTimes(1);
    expect(value(saves.quicksave(state(2)))).toMatchObject({ slotId: 'q', kind: 'quick' });
    expect(value(saves.quickload())).toEqual(state(2));
    expect(saves.latest()?.slotId).toBe('q');
    value(saves.remove('q'));
    expect(saves.quickload()).toMatchObject(error('notFound'));
    expect(saves.latest()?.slotId).toBe('m1');
  });

  it('restringe gravação manual e respeita slots desligados', () => {
    const saves = createSaveSystem(options({ quicksave: false, slots: 0 }));
    for (const id of ['m1', 'a1', 'q', 'outro']) expect(saves.save(id, state(1))).toMatchObject(error('notFound'));
    expect(saves.quicksave(state(1))).toMatchObject(error('notFound'));
    expect(saves.listSlots().map(slot => slot.slotId)).toEqual(['a1', 'a2']);
  });

  it('usa o primeiro vazio e depois o mais antigo, mesmo após recarga', () => {
    const opts = options();
    const saves = createSaveSystem(opts);
    for (const n of [1, 2, 3, 4]) {
      expect(value(saves.onAdvance([scene], state(n)))?.slotId).toBe(n % 2 ? 'a1' : 'a2');
    }
    const restored = createSaveSystem({ ...opts, now: () => new Date('2026-02-01') });
    expect(value(restored.onAdvance([scene], state(5)))?.slotId).toBe('a1');
    expect(restored.latest()?.slotId).toBe('a1');
    expect(value(restored.load('a1'))).toEqual(state(5));
    expect(value(restored.load('a2'))).toEqual(state(4));
  });

  it('exige evento, contador positivo e múltiplo de N, com no máximo uma gravação', () => {
    const opts = options({ autosaveOnChoice: true, autosaveEveryNDialogues: 3 });
    const set = vi.spyOn(opts.storage, 'set');
    const saves = createSaveSystem(opts);
    for (const count of [0, 1, 2]) expect(value(saves.onAdvance([dialogue], state(count)))).toBeNull();
    expect(value(saves.onAdvance([], state(3)))).toBeNull();
    expect(value(saves.onAdvance([choice], state(1)))?.slotId).toBe('a1');
    expect(value(saves.onAdvance([dialogue], state(3)))?.slotId).toBe('a2');
    expect(value(saves.onAdvance([scene, choice, dialogue], state(6)))?.slotId).toBe('a1');
    expect(set).toHaveBeenCalledTimes(3);
    expect(value(saves.load('a1'))).toEqual(state(6));
    for (const config of [{ autosaveSlots: 0 }, { autosaveOnSceneStart: false }]) {
      const disabled = createSaveSystem(options(config));
      expect(value(disabled.onAdvance([scene, choice, dialogue], state(3)))).toBeNull();
    }
  });

  it.each(['saveVersion', 'projectId', 'validate'])('preserva incompatível por %s', field => {
    const opts = options();
    const saves = createSaveSystem(opts);
    value(saves.save('m1', state(1)));
    value(saves.save('m2', state(2)));
    const record = JSON.parse(value(opts.storage.get(key('m2')))!);
    if (field === 'saveVersion') record.saveVersion++;
    if (field === 'projectId') record.projectId = 'other';
    const raw = JSON.stringify(record);
    value(opts.storage.set(key('m2'), raw));
    const validate = vi.fn<SaveSystemOptions['validate']>(save =>
      save.meta.slotId === 'm2' ? 'Escolha removida' : null);
    const loaded = createSaveSystem({ ...opts, revision: 8, validate });
    expect(loaded.load('m2')).toMatchObject(error('incompatible'));
    expect(validate).toHaveBeenCalledTimes(field === 'validate' ? 1 : 0);
    expect(loaded.listSlots()[1]).toMatchObject({ status: 'incompatible', meta: record.meta });
    expect(loaded.latest()?.slotId).toBe('m1');
    expect(value(opts.storage.get(key('m2')))).toBe(raw);
  });

  it('protege autosaves ilegíveis e permite remoção explícita', () => {
    const opts = options();
    const saves = createSaveSystem(opts);
    value(opts.storage.set(key('a1'), '{'));
    value(opts.storage.set(key('a2'), '{"saveVersion":999}'));
    expect(saves.load('a1')).toMatchObject(error('corrupt'));
    expect(saves.listSlots().map(slot => slot.status)).toEqual(['empty', 'empty', 'corrupt', 'incompatible', 'empty']);
    expect(saves.onAdvance([scene], state(1))).toMatchObject(error('corrupt'));
    value(saves.remove('a1'));
    for (const n of [1, 2]) expect(value(saves.onAdvance([scene], state(n)))?.slotId).toBe('a1');
    expect(value(opts.storage.get(key('a2')))).toBe('{"saveVersion":999}');
  });

  it.each(['quota', 'unavailable'] as const)('reporta %s sem perder slots', code => {
    const faults = { quota: false, unavailable: false };
    const saves = createSaveSystem({ ...options({ autosaveSlots: 1 }), storage: createMemoryStorage(faults) });
    value(saves.save('m1', state(1)));
    value(saves.quicksave(state(2)));
    value(saves.onAdvance([scene], state(3)));
    faults[code] = true;
    expect(saves.save('m1', state(4))).toMatchObject(error(code));
    expect(saves.onAdvance([scene], state(5))).toMatchObject(error(code));
    if (code === 'unavailable') expect(saves.quickload()).toMatchObject(error(code));
    faults[code] = false;
    expect(value(saves.load('m1'))).toEqual(state(1));
    expect(value(saves.quickload())).toEqual(state(2));
    expect(value(saves.load('a1'))).toEqual(state(3));
  });

  it('rejeita um estado incompleto mesmo com JSON válido e a mesma revisão', () => {
    const opts = options();
    const saves = createSaveSystem(opts);
    value(saves.quicksave(state(1)));
    const record = JSON.parse(value(opts.storage.get(key('q')))!);
    delete record.state.characters;
    value(opts.storage.set(key('q'), JSON.stringify(record)));
    expect(saves.quickload()).toMatchObject(error('corrupt'));
    expect(saves.latest()).toBeNull();
  });

  it('converte falhas de serialização e validação em Result', () => {
    const saves = createSaveSystem({ ...options(), validate: () => { throw new Error(); } });
    value(saves.quicksave(state(1)));
    expect(saves.quickload()).toMatchObject(error('corrupt'));
    const cyclic = state(2);
    Object.assign(cyclic.vars, { self: cyclic });
    expect(saves.quicksave(cyclic)).toMatchObject(error('corrupt'));
  });
});

describe('rewind', () => {
  it.each([true, false])('respeita choiceBarrier=%s e descarta o futuro', choiceBarrier => {
    const stack = createRewindSystem({ ...DEFAULT_REWIND_CONFIG, choiceBarrier });
    stack.push(state(1), []);
    stack.push(state(2), [choice, dialogue]);
    stack.push(state(3), [dialogue]);
    expect(stack.rewind()).toEqual(state(2));
    expect(stack.canRewind()).toBe(!choiceBarrier);
    stack.push(state(4), [dialogue]);
    expect(stack.rewind()).toEqual(state(2));
    expect(stack.rewind()).toEqual(choiceBarrier ? null : state(1));
    expect(stack.rewind()).toBeNull();
    stack.clear();
    expect(stack.size()).toBe(0);
  });

  it('limita a pilha e copia profundamente tanto na entrada quanto na saída', () => {
    const stack = createRewindSystem({ ...DEFAULT_REWIND_CONFIG, maxSteps: 2 });
    stack.push(state(1), []);
    const run = state(2);
    stack.push(run, [dialogue]);
    run.log[0]!.ref.nodeId = 'alterado';
    stack.push(state(3), [dialogue]);
    expect(stack.size()).toBe(2);
    const restored = stack.rewind()!;
    expect(restored).toEqual(state(2));
    restored.log.length = 0;
    expect(stack.rewind()).toBeNull();
    stack.push(state(4), [dialogue]);
    expect(stack.rewind()).toEqual(state(2));
  });

  it('voltar pula as esperas, que andariam sozinhas para a frente', () => {
    const stack = createRewindSystem(DEFAULT_REWIND_CONFIG);
    const waiting = (n: number) => ({ ...state(n), blocker: { kind: 'wait' as const, ref: { graphId: 'g', nodeId: 'w' }, seconds: 1 } });
    stack.push(waiting(0), []);
    stack.push(state(1), []);
    expect(stack.canRewind()).toBe(false); // antes so ha espera
    stack.push(waiting(2), []);
    stack.push(waiting(3), []);
    stack.push(state(4), []);
    expect(stack.rewind()).toEqual(state(1));
    expect(stack.canRewind()).toBe(false);
  });

  it('respeita enabled=false', () => {
    const stack = createRewindSystem({ ...DEFAULT_REWIND_CONFIG, enabled: false });
    stack.push(state(1), []);
    stack.push(state(2), []);
    expect(stack.canRewind()).toBe(false);
    expect(stack.rewind()).toBeNull();
  });
});

describe('perfil e configurações', () => {
  const profile = (storage = createMemoryStorage(), projectId = 'one') =>
    createProgressSystem({ storage, projectId, config: DEFAULT_PROGRESS_CONFIG });

  it('persiste só mudanças e calcula a interseção com falas ainda existentes', () => {
    const storage = createMemoryStorage();
    const set = vi.spyOn(storage, 'set');
    const first = profile(storage);
    value(first.onAdvance([dialogue, ending, dialogue, { type: 'dialogueShown', ref: { ...ref, graphId: 'old' } }]));
    value(first.onAdvance([dialogue, ending]));
    expect(set).toHaveBeenCalledTimes(1);
    const loaded = profile(storage);
    loaded.profile().seenDialogues.length = 0;
    expect(loaded.profile()).toEqual({ projectId: 'one', seenDialogues: ['story:line', 'old:line'], endings: ['story:end'] });
    expect(loaded.percent([])).toBe(0);
    expect(loaded.percent(['story:line', 'story:b', 'story:c'])).toBe(33.3);
    value(loaded.reset());
    expect(profile(storage).profile()).toEqual({ projectId: 'one', seenDialogues: [], endings: [] });
  });

  it.each(['{', 'null', '{"projectId":"one","seenDialogues":[1],"endings":[]}'])('recupera perfil inválido %s', raw => {
    const storage = createMemoryStorage();
    value(storage.set(storageKey('one', 'profile'), raw));
    const progress = profile(storage);
    expect(progress.profile().seenDialogues).toEqual([]);
    value(progress.onAdvance([dialogue]));
    expect(profile(storage).percent([refKey(ref)])).toBe(100);
  });

  it('limita os valores ao atualizar e ao ler, ignora tipos inválidos e restaura os padrões', () => {
    const opts = options();
    const settings = createSettingsSystem(opts);
    expect(settings.get()).toEqual(DEFAULT_SETTINGS);
    const limited = value(settings.update({
      masterVolume: -1, musicVolume: 2, sfxVolume: 0.25, voiceVolume: 4, autoDelay: 11, textSpeed: 250, textScale: 2,
    }));
    expect(limited).toEqual({
      masterVolume: 0, musicVolume: 1, sfxVolume: 0.25, voiceVolume: 1, autoDelay: 10, textSpeed: 200, textScale: 1.6,
      motion: 1, flashes: 1, readAloud: 0, solidBox: 0, plainFont: 0, voiceRate: 1,
    });
    expect(value(settings.update({ textSpeed: NaN, musicVolume: '2' as unknown as number }))).toEqual(limited);
    expect(createSettingsSystem(opts).get()).toEqual(limited);
    value(opts.storage.set(storageKey('one', 'settings'), '{"textSpeed":-1,"autoDelay":-1,"sfxVolume":false}'));
    const restored = createSettingsSystem(opts);
    expect(restored.get()).toEqual({ ...DEFAULT_SETTINGS, textSpeed: 0, autoDelay: 0 });
    expect(value(restored.reset())).toEqual(DEFAULT_SETTINGS);
    expect(createSettingsSystem(opts).get()).toEqual(DEFAULT_SETTINGS);
  });

  it('abre configurações da 0.7.0 sem regravar e persiste os dois controles de conforto', () => {
    const opts = options();
    const key = storageKey(opts.projectId, 'settings');
    const old = '{"textSpeed":28,"autoDelay":2,"masterVolume":0.3,"musicVolume":1,"sfxVolume":0,"voiceVolume":1}';
    value(opts.storage.set(key, old));
    const settings = createSettingsSystem(opts);
    expect(settings.get()).toEqual({ ...DEFAULT_SETTINGS, ...JSON.parse(old) });
    expect(value(opts.storage.get(key))).toBe(old);
    expect(value(settings.update({ textScale: 0, motion: 0 })).textScale).toBe(0.8);
    expect(value(settings.update({ readAloud: 0.6, solidBox: 2, plainFont: -1, voiceRate: 5 })))
      .toMatchObject({ readAloud: 1, solidBox: 1, plainFont: 0, voiceRate: 2 });
    expect(value(settings.update({ voiceRate: 0 })).voiceRate).toBe(0.5);
    const reopened = createSettingsSystem(opts);
    expect(reopened.get()).toMatchObject({ readAloud: 1, solidBox: 1, plainFont: 0, voiceRate: 0.5 });
    expect(reopened.get()).toMatchObject({ motion: 0, flashes: 1, textScale: 0.8, textSpeed: 28 });
    value(reopened.update({ motion: 1, flashes: 0 }));
    expect(createSettingsSystem(opts).get()).toMatchObject({ motion: 1, flashes: 0, masterVolume: 0.3 });
    expect(value(reopened.update({ motion: -1, flashes: 7 }))).toMatchObject({ motion: 0, flashes: 1 });
    value(opts.storage.set(key, '{"motion":0.8,"flashes":0.1}'));
    expect(createSettingsSystem(opts).get()).toMatchObject({ motion: 1, flashes: 0 });
  });

  it('preserva dados após falha de leitura e tenta persistir novamente', () => {
    const faults = { unavailable: false, quota: false };
    const storage = createMemoryStorage(faults);
    const opts = { storage, projectId: 'one' };
    value(profile(storage).onAdvance([dialogue]));
    value(createSettingsSystem(opts).update({ textSpeed: 20 }));
    faults.unavailable = true;
    const progress = profile(storage);
    const settings = createSettingsSystem(opts);
    expect(progress.onAdvance([ending])).toMatchObject(error('unavailable'));
    expect(settings.update({ autoDelay: 2 })).toMatchObject(error('unavailable'));
    faults.unavailable = false;
    faults.quota = true;
    expect(progress.onAdvance([])).toMatchObject(error('quota'));
    expect(settings.update({ autoDelay: 2 })).toMatchObject(error('quota'));
    expect(settings.get()).toEqual({ ...DEFAULT_SETTINGS, textSpeed: 20 });
    faults.quota = false;
    value(progress.onAdvance([]));
    value(settings.update({ autoDelay: 2 }));
    expect(profile(storage).profile()).toMatchObject({ seenDialogues: ['story:line'], endings: ['story:end'] });
    expect(createSettingsSystem(opts).get()).toMatchObject({ textSpeed: 20, autoDelay: 2 });
  });

  it('isola saves, perfil e preferências entre projetos', () => {
    const one = options();
    const two = { ...one, projectId: 'two' };
    value(createSaveSystem(one).quicksave(state(1)));
    value(profile(one.storage).onAdvance([dialogue]));
    value(createSettingsSystem(one).update({ textSpeed: 100 }));
    expect(createSaveSystem(two).latest()).toBeNull();
    expect(profile(two.storage, 'two').profile().seenDialogues).toEqual([]);
    expect(createSettingsSystem(two).get()).toEqual(DEFAULT_SETTINGS);
    value(createSaveSystem(two).quicksave(state(2)));
    expect(value(createSaveSystem(one).quickload())).toEqual(state(1));
    expect(value(one.storage.keys(storageKey('two') + ':'))).toEqual([storageKey('two', 'save', 'q')]);
  });
});

describe('adaptador localStorage', () => {
  it.each([{ name: 'NS_ERROR_DOM_QUOTA_REACHED' }, { code: 1014 }])('reconhece quota do Firefox por %o', cause => {
    const storage = createLocalStorage({
      length: 0, key: () => null, getItem: () => null, clear() {}, removeItem() {},
      setItem() { throw cause; },
    });
    expect(storage.set('x', '1')).toMatchObject(error('quota'));
  });

  it('trata ausência de window e SecurityError inclusive na leitura da propriedade', () => {
    const storage = createLocalStorage();
    expect(storage.get('x')).toMatchObject(error('unavailable'));
    vi.stubGlobal('window', {
      get localStorage() { throw new DOMException('Bloqueado', 'SecurityError'); },
    });
    try {
      expect(storage.set('x', '1')).toMatchObject(error('unavailable'));
      expect(storage.get('x')).toMatchObject(error('unavailable'));
      expect(storage.keys('')).toMatchObject(error('unavailable'));
      expect(storage.remove('x')).toMatchObject(error('unavailable'));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('filtra chaves e converte QuotaExceededError sem apagar a versão anterior', () => {
    const data = new Map([['vn:one', '1'], ['other', '0']]);
    const storage = createLocalStorage({
      get length() { return data.size; },
      key: i => [...data.keys()][i] ?? null,
      getItem: key => data.get(key) ?? null,
      setItem: () => { throw new DOMException('Cheio', 'QuotaExceededError'); },
      removeItem: key => { data.delete(key); },
      clear: () => data.clear(),
    });
    expect(value(storage.keys('vn:'))).toEqual(['vn:one']);
    expect(storage.set('vn:one', '2')).toMatchObject(error('quota'));
    expect(value(storage.get('vn:one'))).toBe('1');
    value(storage.remove('vn:one'));
    expect(value(storage.get('vn:one'))).toBeNull();
  });
});
