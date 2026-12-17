let shared: AudioContext | undefined;

/** Contexto criado só no primeiro BIP audível. Rampas curtas evitam estalos. */
export function censorBeep(len: number, volume = 1, context?: AudioContext) {
  if (volume <= 0 || len <= 0) return;
  try {
    const ctx = context ?? (shared ??= new AudioContext());
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    const tone = ctx.createOscillator();
    const gain = ctx.createGain();
    const start = ctx.currentTime;
    const end = start + Math.min(0.6, len * 0.07);
    tone.type = 'sine';
    tone.frequency.value = 1000;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.12 * volume, start + 0.005);
    gain.gain.setValueAtTime(0.12 * volume, end - 0.005);
    gain.gain.linearRampToValueAtTime(0, end);
    tone.connect(gain);
    gain.connect(ctx.destination);
    tone.start(start);
    tone.stop(end);
  } catch {
    // Sem WebAudio, a digitação continua em silêncio.
  }
}
