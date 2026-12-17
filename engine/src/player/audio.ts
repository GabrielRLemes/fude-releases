// Audio do modo jogador. Musica em um canal persistente; sfx/voz disparados.

import type { Blocker, GameEvent, MusicState } from '../core/types';
import type { PlayerSettings } from '../core/systems/api';

export function censorSound(audio: AudioManager, blocker: Blocker | null, fallback: string | undefined, skip: boolean) {
  const assetId = (blocker?.kind === 'dialogue' && blocker.censorAssetId) || fallback;
  if (!skip && assetId) return () => audio.handle([{ type: 'audio', channel: 'sfx', action: 'play', assetId }]);
}

export class AudioManager {
  private music: HTMLAudioElement | null = null;
  private musicState: MusicState | null = null;
  private transient = new Map<HTMLAudioElement, { channel: 'sfx' | 'voice'; volume: number }>();
  constructor(
    private url: (assetId: string) => string | null,
    private settings: () => PlayerSettings,
  ) {}

  private vol(channel: 'music' | 'sfx' | 'voice', v: number): number {
    const s = this.settings();
    const ch = channel === 'music' ? s.musicVolume : channel === 'sfx' ? s.sfxVolume : s.voiceVolume;
    return Math.max(0, Math.min(1, v * ch * s.masterVolume));
  }

  handle(events: GameEvent[]): void {
    for (const e of events) {
      if (e.type !== 'audio') continue;
      if (e.channel === 'music') {
        if (e.action === 'play' && e.assetId) this.playMusic({ assetId: e.assetId, volume: e.volume ?? 1, loop: e.loop ?? true });
        else if (e.action === 'stop') this.syncMusic(null);
      } else if (e.action === 'stop') {
        this.stopTransient(e.channel);
      } else if (e.assetId) {
        const src = this.url(e.assetId);
        if (!src) continue;
        const a = new Audio(src);
        a.volume = this.vol(e.channel, e.volume ?? 1);
        a.loop = e.loop ?? false;
        this.transient.set(a, { channel: e.channel, volume: e.volume ?? 1 });
        const release = () => { this.transient.delete(a); };
        a.onended = a.onerror = release;
        void a.play().catch(release);
      }
    }
  }

  private playMusic(m: MusicState): void {
    const src = this.url(m.assetId);
    this.music?.pause();
    this.music = null;
    this.musicState = m;
    if (!src) return;
    const a = new Audio(src);
    a.loop = m.loop;
    a.volume = this.vol('music', m.volume);
    void a.play().catch(() => undefined);
    this.music = a;
  }

  /** restaura a musica de um estado (load/rewind) sem reiniciar se ja for a mesma (R1.9) */
  syncMusic(m: MusicState | null): void {
    if (m && this.musicState && m.assetId === this.musicState.assetId) {
      this.musicState = m;
      if (this.music) {
        this.music.volume = this.vol('music', m.volume);
        this.music.loop = m.loop;
      }
      return;
    }
    if (!m) {
      this.music?.pause();
      this.music = null;
      this.musicState = null;
      return;
    }
    this.playMusic(m);
  }

  refreshVolumes(): void {
    if (this.music && this.musicState) this.music.volume = this.vol('music', this.musicState.volume);
    for (const [a, info] of this.transient) a.volume = this.vol(info.channel, info.volume);
  }

  stopTransient(channel?: 'sfx' | 'voice'): void {
    for (const [a, info] of this.transient) {
      if (channel && info.channel !== channel) continue;
      a.pause();
      this.transient.delete(a);
    }
  }

  dispose(): void {
    this.stopTransient();
    this.syncMusic(null);
  }
}
