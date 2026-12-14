import { expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../core/systems/api';
import { AudioManager } from './audio';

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
