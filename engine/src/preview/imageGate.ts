// Portao de apresentacao (etapa 8): um quadro so e aplicado quando as imagens dele ja foram decodificadas.
// Vive no host (jogo e previa). O interprete nao sabe que existe: carga nao gera espera, fala nem avanco.

import { useCallback, useSyncExternalStore } from 'react';
import type { Project } from '../core/types';

export interface ImageEntry {
  state: 'loading' | 'ready' | 'missing';
  /** resolve sempre: falha vira 'missing' e o palco usa o substituto */
  done: Promise<void>;
}

/** Uma entrada por url: enquanto carrega ela nunca e trocada (tentar de novo so reinicia a tentativa), assim todos os portoes esperam a mesma. */
interface Entry extends ImageEntry {
  url: string;
  /** so a tentativa mais nova pode concluir */
  attempt: number;
  img: HTMLImageElement | null;
  resolve: () => void;
}

/** imagens prontas guardadas (as usadas ha mais tempo saem primeiro); as que falharam ficam, para nao tentar a cada quadro */
const KEEP = 32;
const cache = new Map<string, Entry>();

let broken: ReadonlySet<string> = new Set();
const brokenListeners = new Set<() => void>();
const setBroken = (url: string, on: boolean) => {
  if (broken.has(url) === on) return;
  const next = new Set(broken);
  if (on) next.add(url);
  else next.delete(url);
  broken = next;
  brokenListeners.forEach((cb) => cb());
};
/** urls que falharam de verdade (nao as que alguem pulou); o editor mostra em Problemas */
export const brokenImages = {
  get: () => broken,
  subscribe: (cb: () => void) => { brokenListeners.add(cb); return () => { brokenListeners.delete(cb); }; },
};

function start(entry: Entry) {
  const attempt = ++entry.attempt;
  const img = new Image();
  const settle = (state: 'ready' | 'missing') => {
    if (entry.attempt !== attempt) return;
    entry.state = state;
    setBroken(entry.url, state === 'missing');
    entry.resolve();
    prune();
  };
  entry.img = img;
  img.src = entry.url;
  img.decode().then(() => settle('ready'), () => settle('missing'));
}

function prune() {
  let extra = [...cache.values()].filter((e) => e.state === 'ready').length - KEEP;
  for (const [key, e] of cache) {
    if (extra <= 0) break;
    if (e.state === 'ready') { cache.delete(key); extra--; }
  }
}

export function loadImage(url: string): ImageEntry {
  const old = cache.get(url);
  if (old) {
    cache.delete(url);
    cache.set(url, old);
    return old;
  }
  let resolve = () => {};
  const done = new Promise<void>((r) => { resolve = r; });
  const entry: Entry = { url, state: 'loading', done, resolve, attempt: 0, img: null };
  cache.set(url, entry);
  start(entry);
  return entry;
}

/** a imagem ja decodificada, para desenhar em canvas */
export const readyImage = (url: string): HTMLImageElement | null => {
  const entry = cache.get(url);
  return entry?.state === 'ready' && entry.img?.naturalWidth ? entry.img : null;
};

export const isMissing = (url: string) => cache.get(url)?.state === 'missing';

/** quem espera por ela segue com o substituto; a tentativa em curso nao conta mais */
function giveUp(url: string) {
  const entry = cache.get(url);
  if (entry?.state !== 'loading') return;
  entry.attempt++;
  entry.state = 'missing';
  if (entry.img) entry.img.src = '';
  entry.resolve();
}

function reload(url: string): ImageEntry {
  const entry = cache.get(url);
  if (entry?.state === 'loading') {
    start(entry);
    return entry;
  }
  if (entry?.state === 'missing') cache.delete(url);
  return loadImage(url);
}

/** o arquivo pode ter voltado ou sido consertado: esquece as que alguem pulou e tenta de novo as que falharam */
export function recheckMissing() {
  for (const [url, e] of cache) if (e.state === 'missing' && !broken.has(url)) cache.delete(url);
  for (const url of broken) if (cache.get(url)?.state !== 'loading') reload(url);
}

/** 0 = nada pendente (ou ainda rapido), 1 = mostra "Carregando", 2 = demorou: oferece opcoes */
export type GateStage = 0 | 1 | 2;
export const SHOW_AFTER = 250;
export const OFFER_AFTER = 5000;

export class ImageGate {
  private token = 0;
  private pending: { urls: string[]; commit: () => void } | null = null;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private stage: GateStage = 0;
  private listeners = new Set<() => void>();

  constructor(private images = { load: loadImage, reload, giveUp }) {}

  /** ha um quadro esperando imagem: avancar e escolher nao valem */
  get waiting() { return this.pending !== null; }
  subscribe = (cb: () => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };
  getStage = () => this.stage;

  /** Aplica na mesma chamada se tudo ja esta pronto. Um pedido novo descarta o anterior. */
  present(urls: string[], commit: () => void) {
    this.cancel();
    const entries = urls.map((u) => this.images.load(u));
    if (entries.every((e) => e.state !== 'loading')) return commit();
    this.pending = { urls, commit };
    this.wait(entries);
  }

  retry = () => {
    if (!this.pending) return;
    this.stop();
    this.wait(this.pending.urls.map((u) => this.images.reload(u)));
  };

  /** segue ja, com o substituto no lugar do que falta */
  skip = () => { this.pending?.urls.forEach((u) => this.images.giveUp(u)); };

  cancel = () => {
    this.pending = null;
    this.stop();
  };

  private wait(entries: ImageEntry[]) {
    const token = this.token;
    this.timers = [setTimeout(() => this.set(1), SHOW_AFTER), setTimeout(() => this.set(2), OFFER_AFTER)];
    void Promise.all(entries.map((e) => e.done)).then(() => {
      if (token !== this.token || !this.pending) return;
      const { commit } = this.pending;
      this.cancel();
      commit();
    });
  }

  private stop() {
    this.token++;
    this.timers.forEach(clearTimeout);
    this.timers = [];
    this.set(0);
  }

  private set(stage: GateStage) {
    if (this.stage === stage) return;
    this.stage = stage;
    this.listeners.forEach((cb) => cb());
  }
}

export const useGateStage = (gate: ImageGate): GateStage => useSyncExternalStore(gate.subscribe, gate.getStage);

type UrlOf = (assetId: string | null | undefined) => string | null;
export const urlsOf = (ids: string[], assetUrl: UrlOf): string[] => ids.flatMap((id) => assetUrl(id) ?? []);

/** url para o palco: o que falhou ou nao e imagem vira null e o palco desenha o substituto */
export function useShownUrl(project: Project | null, assetUrl: UrlOf): UrlOf {
  const failed = useSyncExternalStore(brokenImages.subscribe, brokenImages.get); // consertou: o palco troca o substituto pela imagem
  return useCallback((id) => {
    const url = project?.assets.find((a) => a.id === id)?.kind === 'image' ? assetUrl(id) : null;
    return url && (failed.has(url) || isMissing(url)) ? null : url;
  }, [project, assetUrl, failed]);
}
