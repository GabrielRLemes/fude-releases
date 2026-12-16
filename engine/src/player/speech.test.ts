import { expect, it, vi } from 'vitest';
import { createSpeaker } from './speech';

function fake() {
  const voices = ['en-US', 'pt-PT', 'pt-BR'].map(lang => ({ lang, localService: true }));
  const queue: SpeechSynthesisUtterance[] = [];
  const synth = Object.assign(new EventTarget(), {
    getVoices: () => voices,
    speak: (u: SpeechSynthesisUtterance) => queue.push(u),
    cancel: vi.fn(() => queue.at(-1)?.dispatchEvent(new Event('error'))),
  });
  class Utterance extends EventTarget {
    constructor(public text: string) { super(); }
    set onerror(handler: EventListener) { this.addEventListener('error', handler); }
    set onend(handler: EventListener) { this.addEventListener('end', handler); }
  }
  const win = { speechSynthesis: synth, SpeechSynthesisUtterance: Utterance } as unknown as Window;
  const speaker = createSpeaker(win, { lang: 'pt-BR', rate: () => 1.25 });
  return { speaker, voices, queue, synth };
}

it('prefere pt-BR local, lê por trechos e finaliza uma vez', () => {
  const { speaker, queue, voices } = fake();
  const done = vi.fn();
  speaker.say('Olá '.repeat(70), done);
  expect(queue).toHaveLength(1);
  expect(queue[0]).toMatchObject({ lang: 'pt-BR', rate: 1.25, voice: voices[2] });
  queue[0]!.dispatchEvent(new Event('end'));
  expect(done).not.toHaveBeenCalled();
  queue[1]!.dispatchEvent(new Event('end'));
  queue[1]!.dispatchEvent(new Event('error'));
  expect(done).toHaveBeenCalledTimes(1);
});

it('substituição e stop ignoram inclusive eventos atrasados', () => {
  const { speaker, queue } = fake();
  const done = vi.fn();
  speaker.say('Um', done);
  speaker.say('Dois', done);
  queue[0]!.dispatchEvent(new Event('end'));
  speaker.stop();
  queue[1]!.dispatchEvent(new Event('end'));
  expect(done).not.toHaveBeenCalled();
});

it('sem API, sem voz local ou com falha, libera Auto e remove o ouvinte', () => {
  const { speaker, synth, voices, queue } = fake();
  const done = vi.fn(), changed = vi.fn();
  const off = speaker.onVoices(changed);
  speaker.say('Teste', done);
  queue[0]!.dispatchEvent(new Event('error'));
  queue[0]!.dispatchEvent(new Event('end'));
  voices[2]!.localService = false;
  speaker.say('Teste');
  expect(queue[1]).toMatchObject({ lang: 'pt-PT' });
  speaker.stop();
  voices[1]!.localService = false;
  synth.dispatchEvent(new Event('voiceschanged'));
  off();
  synth.dispatchEvent(new Event('voiceschanged'));
  expect(changed).toHaveBeenCalledTimes(1);
  expect(speaker.available()).toBe(false);
  speaker.say('Teste', done);
  createSpeaker({} as Window, { lang: 'pt', rate: () => 1 }).say('Teste', done);
  expect(done).toHaveBeenCalledTimes(3);
});

it('encerra se o host nunca responder', () => {
  vi.useFakeTimers();
  try {
    const { speaker } = fake();
    const done = vi.fn();
    speaker.say('Oi', done);
    vi.runAllTimers();
    expect(done).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});
