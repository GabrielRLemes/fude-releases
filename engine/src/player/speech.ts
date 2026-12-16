export interface Speaker {
  say(text: string, onEnd?: () => void): void;
  stop(): void;
  available(): boolean;
  onVoices(cb: () => void): () => void;
}

export function createSpeaker(win: Window, opts: { lang: string; rate: () => number }): Speaker {
  const Utterance = (win as Window & typeof globalThis).SpeechSynthesisUtterance;
  let synth: SpeechSynthesis | undefined;
  try { synth = win.speechSynthesis; } catch { /* API desabilitada */ }
  let current: SpeechSynthesisUtterance | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function voice() {
    if (!Utterance || !synth) return;
    try {
      const local = synth.getVoices().filter(v => v.localService);
      const lang = (opts.lang || 'pt-BR').toLowerCase();
      const base = lang.split('-')[0];
      return local.find(v => v.lang.toLowerCase() === lang)
        ?? local.find(v => v.lang.toLowerCase() === 'pt-br' && base === 'pt')
        ?? local.find(v => v.lang.toLowerCase().split('-')[0] === base);
    } catch { return undefined; }
  }

  function stop() {
    if (!current) return;
    current = undefined;
    clearTimeout(timer);
    try { synth?.cancel(); } catch { /* Alguns hosts encerram a API antes do player. */ }
  }

  function say(text: string, onEnd?: () => void) {
    stop();
    const selected = voice();
    const engine = synth;
    if (!engine || !selected || !text.trim()) return onEnd?.();
    // Só um trecho na fila nativa. Trocar o foco descarta o restante imediatamente.
    const chunks = text.trim().match(/.{1,180}(?:\s+|$)|\S{1,180}/gu) ?? [];
    let index = 0;
    function next() {
      const chunk = chunks[index++];
      if (!chunk) return onEnd?.();
      let utterance: SpeechSynthesisUtterance;
      try {
        utterance = new Utterance(chunk.trim());
        utterance.voice = selected!;
        utterance.lang = selected!.lang;
        utterance.rate = opts.rate();
      } catch { return onEnd?.(); }
      current = utterance;
      utterance.onend = () => {
        if (current !== utterance) return;
        clearTimeout(timer);
        current = undefined;
        next();
      };
      const fail = () => {
        if (current !== utterance) return;
        stop();
        onEnd?.();
      };
      utterance.onerror = fail;
      // Hosts que não emitem erro nem fim não podem prender o Auto.
      timer = setTimeout(fail, 5000 + 200 * chunk.length / utterance.rate);
      try { engine!.speak(utterance); } catch { fail(); }
    }
    next();
  }

  return {
    say, stop, available: () => !!voice(),
    onVoices(cb) {
      synth?.addEventListener?.('voiceschanged', cb);
      return () => synth?.removeEventListener?.('voiceschanged', cb);
    },
  };
}
