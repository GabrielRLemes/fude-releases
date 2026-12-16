// Linha do tempo (lab): transforma a caminhada do capitulo em faixas no tempo estimado. Puro (testavel).

import { MASK_SHAPES } from '../../core/fx/rules';
import { PARTICLE_PRESETS } from '../../core/fx/particles';
import { getDef } from '../../core/catalog';
import { normalizeKeys } from '../../core/fx/keys';
import { laneOf, timingOf, type Timing } from '../../core/timing';
import { refKey } from '../../core/types';
import { parseMarkup, stripMarkup, typingDuration } from '../../core/text/markup';
import type { GraphRef, Project } from '../../core/types';
import type { Shot, Walk } from '../../core/walk';

/** velocidade de texto usada na estimativa (a mesma do padrao da previa) */
export const EST_CPS = 40;

export interface Clip {
  visit: number;
  edit?: Timing;
  keys?: { id: string; t: number }[];
  open?: true;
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
  kind: 'span' | 'action' | 'lines' | 'markers';
  id: string;
  label: string;
  clips: Clip[];
  /** faixa de marcadores (eventos instantaneos) */
  markers?: boolean;
}
export interface Timeline {
  walls: number[];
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
  const nodes = new Map(project.graphs.find(g => g.id === walk.graphId)?.nodes.map(n => [n.id, n]));
  const visits = new Map<string, number>();
  const actions = new Map<string, Clip[]>();
  const walls: number[] = [];
  const sources = new Map<string, GraphRef>();
  const previous = new Map<string, Clip>();
  const chars = new Map<string, Clip[]>();
  const open = new Map<string, { clip: Clip; value: string }>();
  const times: Timeline['times'] = [];

  /** fecha o span aberto da chave (se mudou) e abre um novo quando houver valor */
  const span = (key: string, list: Clip[], value: string | null, t: number, shot: Shot, label: string, kind: string, color?: string) => {
    const cur = open.get(key);
    // compara o id do recurso (dois fundos homonimos sao clipes diferentes)
    const ref = sources.get(key) ?? shot.ref;
    const visit = ref ? visits.get(ref.nodeId) ?? 1 : 1;
    if (cur && value !== null && cur.value === value && cur.clip.ref?.nodeId === ref?.nodeId && cur.clip.visit === visit) return;
    if (cur) {
      cur.clip.end = t;
      open.delete(key);
    }
    if (value === null) return;
    const c: Clip = { start: t, end: t, label, visit, shot: shot.index, ref, kind, color };
    list.push(c);
    open.set(key, { clip: c, value });
  };

  let t = 0;
  for (const shot of walk.shots) {
    const d = shotDuration(shot);
    times.push({ start: t, end: t + d });
    // eventos aconteceram antes deste bloqueante: marcadores no inicio dele
    if (shot.kind === 'choice') walls.push(t);
    for (const { ref, type, visit } of shot.steps) {
      visits.set(ref.nodeId, visit);
      const node = nodes.get(ref.nodeId);
      if (!node) continue;
      const data = node.data;
      const lane = laneOf(node);
      if (type === 'scene') {
        sources.set('scene', ref);
        if (data.bgAssetId) sources.set('bg', ref);
      }
      if (!lane || lane === 'lines') continue;
      if (lane === 'sounds') {
        if (type !== 'playAudio' || !data.assetId) continue;
        if (data.channel === 'sfx' || data.channel === 'voice') {
          sounds.push({ start: t, end: t, ref, visit, shot: shot.index, kind: data.channel, label: assetName(String(data.assetId)) });
        } else sources.set('music', ref);
        continue;
      }
      if (type === 'showCharacter' || ['bg', 'particles', 'mask', 'light'].includes(lane)) sources.set(lane, ref);
      const edit = timingOf(node) ?? undefined;
      const label = lane === 'fx' ? String(type === 'scene' ? data.enterFx : data.kind) : getDef(type)?.label ?? type;
      const clip: Clip = { ref, visit, start: t, end: t + (edit?.seconds ?? 0), label, shot: shot.index, kind: lane, edit };
      if (type === 'animate') clip.keys = normalizeKeys(data.keys, data.target === 'camera' ? 'camera' : 'character');
      if (lane.startsWith('ch:')) {
        const id = lane.slice(3);
        if (!chars.has(id)) chars.set(id, []);
        clip.color = charColor(id);
      }
      const target = lane === 'text' ? lane + ':' + String(data.name ?? '')
        : lane === 'look' ? lane + ':' + String(data.target) : lane;
      if (type === 'hideText' && !data.name) {
        for (const [key, prior] of previous) if (key.startsWith('text:')) prior.end = Math.min(prior.end, t);
      }
      const last = previous.get(target);
      // efeitos de tela do mesmo trecho tocam juntos; os do trecho seguinte tomam o lugar de todos
      if (lane === 'fx') {
        for (const prior of actions.get(lane) ?? []) if (prior.start < t) prior.end = Math.min(prior.end, t);
      } else if (last && last.end > t) last.end = t;
      previous.set(target, clip);
      const clips = actions.get(lane) ?? [];
      clips.push(clip);
      actions.set(lane, clips);
    }
    const visit = shot.ref ? visits.get(shot.ref.nodeId) ?? 1 : 1;
    const blocker = shot.ref && nodes.get(shot.ref.nodeId);
    const edit = shot.kind === 'wait' && blocker && laneOf(blocker) === 'lines' ? timingOf(blocker) ?? undefined : undefined;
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
      lines.push({ start: t, end: t + d, label: `${shot.speakerName ?? 'Narrador'}: ${stripMarkup(shot.text)}`, visit, shot: shot.index, ref: shot.ref, kind: 'line' });
    else
      lines.push({
        start: t,
        end: t + d,
        label: shot.kind === 'choice' ? 'Escolha' : shot.kind === 'wait' ? (shot.frame.blocker?.kind === 'wait' && shot.frame.blocker.card ? 'Cartão' : `Espera ${shot.seconds ?? ''} s`) : shot.kind === 'jump' ? 'Outro capítulo' : shot.kind === 'end' ? 'Fim' : (shot.message ?? shot.kind),
        visit, edit, shot: shot.index,
        ref: shot.ref,
        kind: shot.kind,
      });
    t += d;
  }
  for (const o of open.values()) o.clip.end = t;

  const tracks: Track[] = [];
  function add(id: string, label: string, clips: Clip[], kind: Track['kind'] = 'span') {
    if (clips.length || kind === 'lines') tracks.push({ id, label, clips, kind, markers: kind === 'markers' });
  }
  function action(lane: string, label: string) {
    const clips = actions.get(lane);
    if (!clips) return;
    let wall = 0;
    for (const clip of clips) {
      while (wall < walls.length && walls[wall]! < clip.start) wall++;
      const limit = walls[wall] ?? t;
      if (clip.end > limit) {
        clip.end = limit;
        clip.open = true;
      }
    }
    add('act:' + lane, label, clips, 'action');
  }
  add('scene', 'Cena', scene);
  add('bg', 'Fundo', bg);
  action('bg', 'Transição');
  for (const [id, clips] of chars) {
    add('ch:' + id, charName(id), clips);
    action('ch:' + id, 'Ações · ' + charName(id));
  }
  action('camera', 'Câmera');
  action('look', 'Clima');
  add('particles', 'Partículas', particles);
  action('particles', 'Transição');
  add('light', 'Luz', light);
  action('light', 'Transição');
  add('mask', 'Máscara', mask);
  action('mask', 'Transição');
  action('text', 'Texto');
  add('lines', 'Falas', lines, 'lines');
  add('music', 'Música', music);
  add('sounds', 'Sons', sounds, 'markers');
  action('fx', 'Efeitos');
  return { walls, duration: t, tracks, times };
}

/** linha de cada clipe da faixa: os que tocam ao mesmo tempo ficam um embaixo do outro */
export function rowsOf(track: Track): number[] {
  if (track.kind !== 'action' && track.kind !== 'markers') return track.clips.map(() => 0);
  const ends: { start: number; end: number }[] = [];
  return track.clips.map(({ start, end }) => {
    let row = ends.findIndex((r) => r.start < start - 1e-6 && r.end <= start + 1e-6);
    if (row < 0) row = ends.length;
    ends[row] = { start, end };
    return row;
  });
}

/** largura que um losango ocupa e distancia minima entre o centro dele e a ponta do clipe */
const DOT = 16, TIP = 10;
/** centro de cada losango no clipe, em px: no instante da chave, afastado so o bastante para todos se agarrarem.
 *  null = nao cabem com folga (mais zoom mostra). `loose` = ha espaco livre depois do clipe. */
export function dotsAt(times: number[], pps: number, width: number, loose: boolean): number[] | null {
  if (width < DOT * times.length + 8) return null;
  const at = times.map((t) => t * pps);
  for (let i = 0; i < at.length; i++) at[i] = Math.max(at[i]!, i ? at[i - 1]! + DOT : TIP);
  for (let i = at.length - 1, max = loose ? width + 1 : width - TIP; i >= 0; i--, max = at[i + 1]! - DOT) at[i] = Math.min(at[i]!, max);
  return at;
}

type Slot = { t: number; after: GraphRef; handle: string };

export function slotsOf(tl: Timeline, walk: Walk, clip: Clip): Slot[] {
  if (!clip.ref) return [];
  const slots: Slot[] = [];
  let prior: Shot['steps'][number] | undefined;
  for (const shot of walk.shots) {
    const steps = shot.steps;
    const last = steps.at(-1);
    const prev = walk.shots[shot.index - 1]?.frame.blocker;
    const resumed = prev?.kind === 'wait' && prev.resume === 'self';
    if (last && shot.ref?.nodeId === last.ref.nodeId && !resumed && ['dialogue', 'wait', 'choice', 'end'].includes(shot.kind)) {
      const before = steps.at(-2) ?? prior;
      if (before && before.type !== 'jump' && before.ref.nodeId !== clip.ref.nodeId && last.ref.nodeId !== clip.ref.nodeId) {
        slots.push({ t: tl.times[shot.index]!.start, after: before.ref, handle: before.exit ?? 'out' });
      }
    }
    if (last) prior = last;
    if (shot.kind === 'choice') {
      if (shot.index >= clip.shot) break;
      slots.length = 0;
      if (last) prior = { ...last, exit: 'out:' + shot.chosen };
    }
  }
  return slots;
}
