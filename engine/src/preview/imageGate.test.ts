import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImageGate, OFFER_AFTER, SHOW_AFTER, brokenImages, isMissing, loadImage, recheckMissing, type ImageEntry } from './imageGate';

type Fake = ImageEntry & { end: (s: 'ready' | 'missing') => void };
function setup() {
  const all = new Map<string, Fake>();
  const make = (url: string) => {
    let resolve = () => {};
    const done = new Promise<void>((r) => { resolve = r; });
    const e: Fake = { state: 'loading', done, end: (s) => { if (e.state === 'loading') e.state = s; resolve(); } };
    all.set(url, e);
    return e;
  };
  const load = (url: string) => all.get(url) ?? make(url);
  const gate = new ImageGate({ load, reload: make, giveUp: (u) => all.get(u)?.end('missing') });
  return { gate, all, load };
}
const tick = () => vi.advanceTimersByTimeAsync(0);
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('tudo pronto ou ausente aplica na mesma chamada', () => {
  const { gate, load } = setup();
  (load('a') as Fake).end('ready');
  (load('b') as Fake).end('missing');
  const commit = vi.fn();
  gate.present(['a', 'b'], commit);
  expect(commit).toHaveBeenCalledOnce();
  gate.present([], commit);
  expect(commit).toHaveBeenCalledTimes(2);
  expect(gate.waiting).toBe(false);
});

it('espera todas e aplica uma vez; falha nao trava', async () => {
  const { gate, all } = setup();
  const commit = vi.fn();
  gate.present(['a', 'b'], commit);
  all.get('a')!.end('ready');
  await tick();
  expect(commit).not.toHaveBeenCalled();
  expect(gate.waiting).toBe(true);
  all.get('b')!.end('missing');
  await tick();
  expect(commit).toHaveBeenCalledOnce();
  expect(gate.waiting).toBe(false);
});

it('pedido novo e cancelamento descartam o resultado atrasado', async () => {
  const { gate, all } = setup();
  const [velho, novo, cancelado] = [vi.fn(), vi.fn(), vi.fn()];
  gate.present(['a'], velho);
  gate.present(['b'], novo);
  all.get('a')!.end('ready');
  await tick();
  expect(velho).not.toHaveBeenCalled();
  all.get('b')!.end('ready');
  await tick();
  expect(novo).toHaveBeenCalledOnce();
  gate.present(['c'], cancelado);
  gate.cancel();
  all.get('c')!.end('ready');
  await vi.advanceTimersByTimeAsync(OFFER_AFTER * 2);
  expect(cancelado).not.toHaveBeenCalled();
  expect(gate.getStage()).toBe(0);
});

it('avisa so se demorar; tentar de novo recomeca a conta e seguir sem aplica', async () => {
  const { gate, all } = setup();
  const commit = vi.fn();
  gate.present(['a'], commit);
  await vi.advanceTimersByTimeAsync(SHOW_AFTER - 1);
  expect(gate.getStage()).toBe(0);
  await vi.advanceTimersByTimeAsync(1);
  expect(gate.getStage()).toBe(1);
  await vi.advanceTimersByTimeAsync(OFFER_AFTER);
  expect(gate.getStage()).toBe(2);
  const antiga = all.get('a')!;
  gate.retry();
  expect(gate.getStage()).toBe(0);
  expect(all.get('a')).not.toBe(antiga);
  antiga.end('ready');
  await tick();
  expect(commit).not.toHaveBeenCalled();
  gate.skip();
  await tick();
  expect(commit).toHaveBeenCalledOnce();
  expect(gate.getStage()).toBe(0);
});

describe('cache de verdade, Image controlada', () => {
  const tries: { url: string; ok: () => void; fail: () => void }[] = [];
  const last = () => tries.at(-1)!;
  beforeEach(() => {
    tries.length = 0;
    vi.stubGlobal('Image', class {
      src = '';
      decode() {
        return new Promise<void>((ok, fail) => { tries.push({ url: this.src, ok, fail: () => fail(new Error()) }); });
      }
    });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('falha atrasada da tentativa trocada nao acusa a imagem que abriu', async () => {
    const gate = new ImageGate();
    const commit = vi.fn();
    gate.present(['tarde'], commit);
    const antiga = last();
    gate.retry();
    last().ok();
    await tick();
    expect(commit).toHaveBeenCalledOnce();
    antiga.fail();
    await tick();
    expect(isMissing('tarde')).toBe(false);
    expect(brokenImages.get().has('tarde')).toBe(false);
  });

  it('foco durante a espera nao troca a carga, e seguir sem ela solta o quadro', async () => {
    loadImage('foco');
    last().fail();
    await tick();
    expect(brokenImages.get().has('foco')).toBe(true);
    recheckMissing();
    const gate = new ImageGate();
    const commit = vi.fn();
    gate.present(['foco'], commit);
    recheckMissing();
    expect(tries).toHaveLength(2);
    gate.skip();
    await tick();
    expect(commit).toHaveBeenCalledOnce();
    expect(gate.waiting).toBe(false);
  });

  it('dois portoes na mesma imagem: tentar de novo em um solta os dois', async () => {
    const [a, b] = [new ImageGate(), new ImageGate()];
    const [ca, cb] = [vi.fn(), vi.fn()];
    a.present(['dupla'], ca);
    b.present(['dupla'], cb);
    a.retry();
    last().ok();
    await tick();
    expect(ca).toHaveBeenCalledOnce();
    expect(cb).toHaveBeenCalledOnce();
  });

  it('lote grande: ao concluir, so as mais novas ficam guardadas', async () => {
    const urls = Array.from({ length: 40 }, (_, i) => `lote${i}`);
    urls.forEach(loadImage);
    tries.splice(0).forEach((t) => t.ok());
    await tick();
    loadImage('lote39');
    expect(tries).toHaveLength(0);
    loadImage('lote0');
    expect(tries).toHaveLength(1);
  });
});
