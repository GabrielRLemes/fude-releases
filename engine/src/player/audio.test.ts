import { expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../core/systems/api';
import { AudioManager } from './audio';
import { censorBeep } from './censorBeep';

vi.mock('./censorBeep', () => ({ censorBeep: vi.fn() }));

it('aplica os volumes atuais de efeitos e geral ao BIP', () => {
  const settings = { ...DEFAULT_SETTINGS, masterVolume: 0.5, sfxVolume: 0.25 };
  const audio = new AudioManager(() => null, () => settings);
  audio.censor(4);
  expect(censorBeep).toHaveBeenCalledWith(4, 0.125);
  settings.masterVolume = 0;
  audio.censor(4);
  expect(censorBeep).toHaveBeenLastCalledWith(4, 0);
});

it('atualiza volumes ativos, respeita loop e interrompe cada canal sem afetar os outros', () => {
  const clips: Clip[] = [];
  class Clip {
    loop = false;
    volume = 1;
    pause = vi.fn();
    play = async () => {};
    constructor() { clips.push(this); }
  }
  vi.stubGlobal('Audio', Clip);
  try {
    const settings = { ...DEFAULT_SETTINGS, musicVolume: 1, sfxVolume: 1, voiceVolume: 1 };
    const audio = new AudioManager(id => id, () => settings);
    for (const channel of ['music', 'voice', 'sfx'] as const)
      audio.handle([{ type: 'audio', action: 'play', channel, assetId: channel, loop: true }]);
    settings.masterVolume = 0.25;
    audio.refreshVolumes();
    expect(clips.map(a => [a.loop, a.volume])).toEqual(Array(3).fill([true, 0.25]));
    audio.handle([{ type: 'audio', action: 'stop', channel: 'sfx' }]);
    expect(clips.map(a => a.pause.mock.calls.length)).toEqual([0, 0, 1]);
    audio.dispose();
    expect(clips.map(a => a.pause.mock.calls.length)).toEqual([1, 1, 1]);
  } finally {
    vi.unstubAllGlobals();
  }
});
