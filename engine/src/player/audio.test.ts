import { expect, it, vi } from 'vitest';
import { DEFAULT_HUD_CONFIG, DEFAULT_SETTINGS } from '../core/systems/api';
import { createDemoProject } from '../core/demo';
import { configOf, nodesOfType } from '../core/graph';
import { repairProject } from '../core/repair';
import { stateAtNode } from '../core/replay';
import { validateProject } from '../core/validate';
import { assetUses } from '../core/assets';
import { AudioManager, censorSound } from './audio';

it('censura usa SFX da fala ou HUD e fica muda no skip e em projetos antigos', () => {
  const project = createDemoProject();
  const { graph, node } = nodesOfType(project, 'dialogue').find(x => String(x.node.data.text).includes('Oi,'))!;
  const hud = nodesOfType(project, 'hudConfig')[0]!.node;
  delete hud.data.censorAssetId;
  delete node.data.censorAssetId;
  repairProject(project);
  expect(validateProject(project).filter(i => i.severity === 'error')).toEqual([]);
  const audio = new AudioManager(() => null, () => DEFAULT_SETTINGS);
  const handle = vi.spyOn(audio, 'handle').mockImplementation(() => {});
  const show = (skip = false) => {
    const blocker = stateAtNode(project, { graphId: graph.id, nodeId: node.id }).after.blocker;
    censorSound(audio, blocker, configOf(project, 'hudConfig', DEFAULT_HUD_CONFIG).censorAssetId, skip)?.();
  };
  show();
  hud.data.censorAssetId = 'hud';
  show();
  node.data.censorAssetId = 'fala';
  show();
  show(true);
  expect(handle.mock.calls).toEqual(['hud', 'fala'].map(assetId => [[{ type: 'audio', channel: 'sfx', action: 'play', assetId }]]));
  expect(assetUses(project).filter(a => a.expects === 'audio').map(a => a.assetId)).toEqual(expect.arrayContaining(['hud', 'fala']));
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
