// Contrato congelado dos sistemas (R1.11). Implementacoes vivem em arquivos irmaos
// (saves.ts, rewind.ts, progress.ts, settings.ts, storage.ts). O editor/jogador integra SO por esta API.
// Alteracoes neste arquivo exigem acordo da dupla.

import type { GameEvent, GraphRef, Project, RunState, TextReveal } from '../types';

// ---------------------------------------------------------------- configuracoes (singletons do grafo system)

export interface SaveConfig {
  /** quantidade de slots manuais (>= 0) */
  slots: number;
  autosaveOnSceneStart: boolean;
  autosaveOnChoice: boolean;
  /** autosave a cada N falas mostradas; 0 = desligado */
  autosaveEveryNDialogues: number;
  /** quantidade de slots de autosave rotativos (>= 0; 0 desliga autosave) */
  autosaveSlots: number;
  quicksave: boolean;
}

export interface RewindConfig {
  enabled: boolean;
  /** maximo de estados guardados (>= 1) */
  maxSteps: number;
  /** true = nao volta alem da ultima escolha feita */
  choiceBarrier: boolean;
}

export interface ProgressConfig {
  basis: 'dialogues';
  showInMenu: boolean;
}

export interface HudConfig {
  choiceLayout: 'center' | 'left' | 'right' | 'bottom';
  choiceWidth: number;
  menuLayout: 'center' | 'left' | 'right' | 'bottom';
  slotLayout: 'cards' | 'list';
  /** classic = cada tela com as cores de sempre; custom = as cores abaixo */
  uiStyle: 'classic' | 'custom';
  uiBg: string;
  uiText: string;
  uiBorder: string;
  uiRadius: number;
  uiOpacity: number;
  save: boolean;
  load: boolean;
  quicksave: boolean;
  rewind: boolean;
  auto: boolean;
  skip: boolean;
  log: boolean;
  settings: boolean;
  /** layout (modular): onde ficam a caixa de dialogo e a barra de botoes */
  dialogPosition: 'bottom' | 'middle' | 'top' | 'custom';
  /** posicao livre (dialogPosition 'custom'): canto superior esquerdo em % da tela */
  dialogX: number;
  dialogY: number;
  dialogShape: 'rounded' | 'rect' | 'pill' | 'speech' | 'none';
  dialogPadding: number;
  speakerStyle: 'tag' | 'inside' | 'hidden';
  /** largura da caixa em % da tela */
  dialogWidth: number;
  /** opacidade do fundo da caixa, 0..1 */
  dialogOpacity: number;
  /** altura minima da caixa (px na tela virtual 1280x720) */
  dialogHeight: number;
  dialogBg: string;
  dialogBorderColor: string;
  dialogBorderWidth: number;
  dialogRadius: number;
  textColor: string;
  textSize: number;
  textReveal: TextReveal;
  /** 'box' = barra de botoes dentro da caixa de dialogo (nao sobrepoe nada) */
  hudPosition: 'box' | 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left' | 'custom';
  /** posicao livre dos botoes (hudPosition 'custom'), % da tela */
  hudX: number;
  hudY: number;
  hudDirection: 'row' | 'column';
  hudScale: number;
  hudGap: number;
  hudShape: 'rounded' | 'rect' | 'pill';
  hudBg: string;
  hudOpacity: number;
  hudTextColor: string;
  /** destaque de quem fala (etapa 6): 'dim' escurece os outros atores durante a fala */
  speakerFocus: 'off' | 'dim';
  /** quanto escurecer os outros atores, 0..1 */
  speakerDim: number;
  speakerGrow: number;
}

export const DEFAULT_SAVE_CONFIG: SaveConfig = {
  slots: 9,
  autosaveOnSceneStart: true,
  autosaveOnChoice: false,
  autosaveEveryNDialogues: 0,
  autosaveSlots: 3,
  quicksave: true,
};

export const DEFAULT_REWIND_CONFIG: RewindConfig = { enabled: true, maxSteps: 50, choiceBarrier: false };
export const DEFAULT_PROGRESS_CONFIG: ProgressConfig = { basis: 'dialogues', showInMenu: true };
export const DEFAULT_HUD_CONFIG: HudConfig = {
  choiceLayout: 'center',
  choiceWidth: 520,
  menuLayout: 'center',
  slotLayout: 'cards',
  uiStyle: 'classic',
  uiBg: '#141428',
  uiText: '#ffffff',
  uiBorder: '#ffffff',
  uiRadius: 8,
  uiOpacity: 0.9,
  save: true,
  load: true,
  quicksave: true,
  rewind: true,
  auto: true,
  skip: true,
  log: true,
  settings: true,
  dialogPosition: 'bottom',
  dialogWidth: 94,
  dialogOpacity: 0.82,
  dialogHeight: 190,
  dialogBg: '#0a0a14',
  dialogBorderColor: '#5a5a6e',
  dialogBorderWidth: 2,
  dialogRadius: 10,
  textColor: '#ffffff',
  textSize: 30,
  textReveal: 'type',
  hudPosition: 'box',
  dialogX: 3,
  dialogY: 68,
  dialogShape: 'rounded',
  dialogPadding: 26,
  speakerStyle: 'tag',
  hudX: 80,
  hudY: 4,
  hudDirection: 'row',
  hudScale: 1,
  hudGap: 6,
  hudShape: 'rounded',
  hudBg: '#ffffff',
  hudOpacity: 0.08,
  hudTextColor: '#ffffff',
  speakerFocus: 'off',
  speakerDim: 0.45,
  speakerGrow: 0,
};

// ---------------------------------------------------------------- armazenamento

export type StorageErrorCode = 'unavailable' | 'quota' | 'corrupt' | 'incompatible' | 'notFound';

export interface StorageError {
  code: StorageErrorCode;
  message: string;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: StorageError };

/** Armazenamento chave-valor sincrono (localStorage no M1; memoria nos testes). */
export interface KeyValueStorage {
  get(key: string): Result<string | null>;
  set(key: string, value: string): Result<void>;
  remove(key: string): Result<void>;
  /** chaves que comecam com o prefixo */
  keys(prefix: string): Result<string[]>;
}

/** Prefixo de todas as chaves de um projeto (isolamento por projectId, R1.8). */
export const storageKey = (projectId: string, ...parts: string[]): string => ['vn', projectId, ...parts].join(':');

// ---------------------------------------------------------------- saves

export const SAVE_VERSION = 1;

export type SlotKind = 'manual' | 'auto' | 'quick';

export interface SaveMeta {
  slotId: string;
  kind: SlotKind;
  /** ISO 8601 */
  savedAt: string;
  sceneName: string | null;
  /** 0..100 */
  progress: number;
  lastLine: string;
}

export interface SaveRecord {
  saveVersion: number;
  projectId: string;
  revision: number;
  meta: SaveMeta;
  state: RunState;
}

export type SlotStatus =
  | { slotId: string; kind: SlotKind; status: 'empty' }
  | { slotId: string; kind: SlotKind; status: 'ok'; meta: SaveMeta }
  | { slotId: string; kind: SlotKind; status: 'incompatible'; meta: SaveMeta | null; reason: string }
  | { slotId: string; kind: SlotKind; status: 'corrupt'; reason: string };

/** Resultado de validateSaveAgainstProject (R2.2): null = compativel; string = motivo. */
export type SaveValidator = (save: SaveRecord) => string | null;

/** Informacoes descritivas para o metadado do save, fornecidas pelo host. */
export type SaveDescriber = (state: RunState) => { sceneName: string | null; progress: number; lastLine: string };

export interface SaveSystemOptions {
  config: SaveConfig;
  storage: KeyValueStorage;
  projectId: string;
  /** revision atual do projeto (gravada nos saves novos) */
  revision: number;
  validate: SaveValidator;
  describe: SaveDescriber;
  /** relogio injetavel para testes */
  now?: () => Date;
}

/**
 * Ids de slot: manuais 'm1'..'mN', autosave 'a1'..'aM', quicksave 'q'.
 */
export interface SaveSystem {
  /** todos os slots configurados, na ordem: manuais, autosaves, quick (se habilitado) */
  listSlots(): SlotStatus[];
  /** grava em um slot manual ou quick */
  save(slotId: string, state: RunState): Result<SaveMeta>;
  /** carrega e valida; incompativel/corrupto retorna erro e NAO apaga o slot */
  load(slotId: string): Result<RunState>;
  remove(slotId: string): Result<void>;
  quicksave(state: RunState): Result<SaveMeta>;
  quickload(): Result<RunState>;
  /** slot valido mais recente (manual, auto ou quick) para "Continuar"; null se nenhum */
  latest(): SlotStatus | null;
  /**
   * Chamado pelo jogador (modo run) apos cada advance(), com os eventos e o estado resultante
   * (estavel, no bloqueante). Decide e executa autosaves rotativos. Retorna o slot gravado, se houver.
   */
  onAdvance(events: GameEvent[], state: RunState): Result<SaveMeta | null>;
}

export type CreateSaveSystem = (opts: SaveSystemOptions) => SaveSystem;

// ---------------------------------------------------------------- rewind

export interface RewindSystem {
  /**
   * Registra o estado estavel alcancado apos um advance() (modo run), com os eventos que o produziram.
   * O primeiro push e o estado inicial (events vazio).
   */
  push(state: RunState, events: GameEvent[]): void;
  /** existe estado anterior permitido (respeita choiceBarrier)? */
  canRewind(): boolean;
  /** descarta o estado atual e devolve o anterior; null se nao permitido */
  rewind(): RunState | null;
  /** limpa a pilha (ex.: apos load ou novo jogo) */
  clear(): void;
  size(): number;
}

export type CreateRewindSystem = (config: RewindConfig) => RewindSystem;

// ---------------------------------------------------------------- perfil, progresso e configuracoes

export interface PlayerSettings {
  readAloud: number;
  solidBox: number;
  plainFont: number;
  voiceRate: number;
  /** caracteres por segundo; 0 = instantaneo */
  textSpeed: number;
  textScale: number;
  /** segundos de espera no modo auto apos terminar de digitar */
  autoDelay: number;
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  voiceVolume: number;
  /** 1 = movimento completo, 0 = reduzido */
  motion: number;
  /** 1 = permitir flashes, 0 = sem flashes */
  flashes: number;
}

export const DEFAULT_SETTINGS: PlayerSettings = {
  readAloud: 0,
  solidBox: 0,
  plainFont: 0,
  voiceRate: 1,
  textSpeed: 40,
  textScale: 1,
  autoDelay: 1.5,
  masterVolume: 1,
  musicVolume: 0.8,
  sfxVolume: 1,
  voiceVolume: 1,
  motion: 1,
  flashes: 1,
};

/** Dados persistentes por projeto, fora dos saves (R1.7). */
export interface Profile {
  projectId: string;
  /** chaves refKey das falas ja vistas em qualquer partida */
  seenDialogues: string[];
  /** nomes/refs dos finais desbloqueados (refKey do node end) */
  endings: string[];
}

export interface ProgressSystem {
  profile(): Profile;
  /** atualiza o perfil a partir dos eventos (so modo run) e persiste */
  onAdvance(events: GameEvent[]): Result<void>;
  /** porcentagem 0..100 de falas vistas sobre o total informado */
  percent(allDialogueKeys: string[]): number;
  /** apaga o perfil (opcao "resetar progresso") */
  reset(): Result<void>;
}

export type CreateProgressSystem = (opts: { storage: KeyValueStorage; projectId: string; config: ProgressConfig }) => ProgressSystem;

export interface SettingsSystem {
  get(): PlayerSettings;
  /** valida/limita valores e persiste */
  update(patch: Partial<PlayerSettings>): Result<PlayerSettings>;
  reset(): Result<PlayerSettings>;
}

export type CreateSettingsSystem = (opts: { storage: KeyValueStorage; projectId: string }) => SettingsSystem;

// ---------------------------------------------------------------- utilitarios esperados em core/

/** Implementado pelo Claude em core/saveValidation.ts (R2.2). */
export type ValidateSaveAgainstProject = (save: SaveRecord, project: Project) => string | null;

/** Lista as chaves refKey de todas as falas dos grafos de historia. Implementado em core/graph.ts. */
export type AllDialogueKeys = (project: Project) => string[];

export type { GraphRef };
