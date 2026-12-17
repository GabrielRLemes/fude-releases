import { expect, it, vi } from 'vitest';
import { censorBeep } from './censorBeep';

it('sintetiza senoide com volume, duração limitada e silêncio no mudo', () => {
  const tone = { type: '', frequency: { value: 0 }, connect: vi.fn(), start: vi.fn(), stop: vi.fn() };
  const gain = { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() };
  const ctx = {
    currentTime: 0, createOscillator: vi.fn(() => tone), createGain: () => ({ gain, connect: vi.fn() }),
  } as unknown as AudioContext;
  censorBeep(3, 0, ctx);
  expect(ctx.createOscillator).not.toHaveBeenCalled();
  censorBeep(3, 0.5, ctx);
  expect(tone.type).toBe('sine');
  expect(tone.frequency.value).toBe(1000);
  expect(gain.linearRampToValueAtTime).toHaveBeenCalledWith(0.06, 0.005);
  expect(tone.stop.mock.calls[0]?.[0]).toBeCloseTo(0.21);
  censorBeep(30, 1, ctx);
  expect(tone.stop).toHaveBeenLastCalledWith(0.6);
});
