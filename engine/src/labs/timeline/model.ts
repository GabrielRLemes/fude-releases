// Linha do tempo (lab): transforma a caminhada do capitulo em faixas no tempo estimado. Puro (testavel).

import { MASK_SHAPES } from '../../core/fx/rules';
import { PARTICLE_PRESETS } from '../../core/fx/particles';
import { refKey } from '../../core/types';
import { parseMarkup, stripMarkup, typingDuration } from '../../core/text/markup';
import type { GraphRef, Project } from '../../core/types';
import type { Shot, Walk } from '../../core/walk';

/** velocidade de texto usada na estimativa (a mesma do padrao da previa) */
export const EST_CPS = 40;

export interface Clip {
  start: number;
  end: number;
  label: string;
  /** shot onde o clipe comeca (clique leva ao node dele) */
  shot: number;
  ref: GraphRef | null;
  kind: string;
  color?: string;
}
export interface Track {
  id: string;
  label: string;
  clips: Clip[];
  /** faixa de marcadores (eventos instantaneos) */
  markers?: boolean;
}
export interface Timeline {
  duration: number;
  tracks: Track[];
  /** inicio e fim de cada shot no tempo */
  times: { start: number; end: number }[];
}

export function shotDuration(shot: Shot): number {
  switch (shot.kind) {
    case 'dialogue':
      return Math.max(1.2, typingDuration(parseMarkup(shot.text), EST_CPS, shot.speed || 1) + 0.6);
    case 'wait':
      return Math.max(0.2, shot.seconds ?? 1);
    case 'choice':
    case 'screen':
      return 2;
    default:
      return 0.8;
  }
}

export function buildTimeline(walk: Walk, project: Project): Timeline {
  const assetName = (id: string | null | undefined) => (id ? (project.assets.find((a) => a.id === id)?.name ?? 'arquivo') : '');
  const charName = (id: string) => project.characters.find((c) => c.id === id)?.name ?? 'Personagem';
  const charColor = (id: string) => project.characters.find((c) => c.id === id)?.color;

  const particles: Clip[] = [];
  const mask: Clip[] = [];
  const light: Clip[] = [];
  const scene: Clip[] = [];
  const bg: Clip[] = [];
  const lines: Clip[] = [];
  const music: Clip[] = [];
  const sounds: Clip[] = [];
  const effects: Clip[] = [];
  const chars = new Map<string, Clip[]>();
  const open = new Map<string, { clip: Clip; value: string }>();
  const times: Timeline['times'] = [];

  /** fecha o span aberto da chave (se mudou) e abre um novo quando houver valor */
  const span = (key: string, list: Clip[], value: string | null, t: number, shot: Shot, label: string, kind: string, color?: string) => {
    const cur = open.get(key);
    // compara o id do recurso (dois fundos homonimos sao clipes diferentes)
    if (cur && value !== null && cur.value === value) return;
    if (cur) {
      cur.clip.end = t;
      open.delete(key);
    }
    if (value === null) return;
    const c: Clip = { start: t, end: t, label, shot: shot.index, ref: shot.ref, kind, color };
    list.push(c);
    open.set(key, { clip: c, value });
  };

  let t = 0;
  for (const shot of walk.shots) {
    const d = shotDuration(shot);
    times.push({ start: t, end: t + d });
    // eventos aconteceram antes deste bloqueante: marcadores no inicio dele
    for (const e of shot.events) {
      if (e.type === 'audio' && e.action === 'play' && e.channel !== 'music')
        sounds.push({ start: t, end: t, label: assetName(e.assetId) || (e.channel === 'voice' ? 'voz' : 'som'), shot: shot.index, ref: shot.ref, kind: e.channel });
      else if (e.type === 'screenEffect')
        effects.push({ start: t, end: t, label: e.effect.kind, shot: shot.index, ref: shot.ref, kind: 'fx' });
    }
    span('scene', scene, shot.sceneName, t, shot, shot.sceneName ?? '', 'scene');
    const b = shot.frame.background;
    span('bg', bg, b ? (b.assetId ?? b.name) : null, t, shot, b ? b.name || assetName(b.assetId) : '', 'bg');
    const p = shot.frame.particles;
    span('particles', particles, p ? refKey(p.source) : null, t, shot, p ? PARTICLE_PRESETS[p.kind].label : '', 'particles');
    const maskValue = shot.frame.mask;
    span('mask', mask, maskValue ? refKey(maskValue.source) : null, t, shot, maskValue ? MASK_SHAPES[maskValue.shape] : '', 'mask');
    const l = shot.frame.light;
    span('light', light, l ? refKey(l.source) : null, t, shot, l?.kind === 'rays' ? 'Raios de luz' : 'Halo', 'light');
    const m = shot.frame.music;
    span('music', music, m ? m.assetId : null, t, shot, m ? assetName(m.assetId) : '', 'music');
    const present = new Set(shot.frame.characters.map((c) => c.characterId));
    for (const id of new Set([...present, ...chars.keys()])) {
      if (!chars.has(id)) chars.set(id, []);
      span(`ch:${id}`, chars.get(id)!, present.has(id) ? id : null, t, shot, charName(id), 'char', charColor(id));
    }
    if (shot.kind === 'dialogue')
      lines.push({ start: t, end: t + d, label: `${shot.speakerName ?? 'Narrador'}: ${stripMarkup(shot.text)}`, shot: shot.index, ref: shot.ref, kind: 'line' });
    else
      lines.push({
        start: t,
        end: t + d,
        label: shot.kind === 'choice' ? 'Escolha' : shot.kind === 'wait' ? (shot.frame.blocker?.kind === 'wait' && shot.frame.blocker.card ? 'Cartão' : `Espera ${shot.seconds ?? ''} s`) : shot.kind === 'jump' ? 'Outro capítulo' : shot.kind === 'end' ? 'Fim' : (shot.message ?? shot.kind),
        shot: shot.index,
        ref: shot.ref,
        kind: shot.kind,
      });
    t += d;
  }
  for (const o of open.values()) o.clip.end = t;

  const tracks: Track[] = [
    { id: 'scene', label: 'Cena', clips: scene },
    { id: 'bg', label: 'Fundo', clips: bg },
    ...[...chars.entries()].filter(([, c]) => c.length).map(([id, clips]) => ({ id: `ch:${id}`, label: charName(id), clips })),
    { id: 'particles', label: 'Partículas', clips: particles },
    { id: 'light', label: 'Luz', clips: light },
    { id: 'mask', label: 'Máscara', clips: mask },
    { id: 'lines', label: 'Falas', clips: lines },
    { id: 'music', label: 'Música', clips: music },
    { id: 'sounds', label: 'Sons', clips: sounds, markers: true },
    { id: 'fx', label: 'Efeitos', clips: effects, markers: true },
  ];
  return { duration: t, tracks: tracks.filter((tr) => tr.clips.length || tr.id === 'lines'), times };
}
