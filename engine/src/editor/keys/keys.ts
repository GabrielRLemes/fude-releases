// Node Animar no editor (etapa 18): contas sobre a lista de chaves e o cursor temporal, dividido com a Previa.

import { create } from 'zustand';
import { KEY_LIMITS, normalizeKeys, sampleTrack } from '../../core/fx/keys';
import { frameOf, type StageMotion } from '../../core/interpreter';
import { fieldsOf, TARGETS, targetOf } from '../../core/fx/targets';
import type { Frame, KeyTarget, MotionKey, MotionTrack, PoseValues, RunState } from '../../core/types';
export { targetOf };
export type { KeyTarget };

/** o que se anima, uma faixa por linha */
export interface Lane { id: string; label: string; fields: (keyof PoseValues)[] }
function lanes(target: KeyTarget): Lane[] {
  return fieldsOf(target).filter(f => f !== 'y').map(f => f === 'x'
    ? { id: 'pos', label: target === 'camera' ? 'Centro' : 'Posição', fields: ['x', 'y'] }
    : { id: f, label: TARGETS[target].fields[f]!.label, fields: [f] });
}
export const LANES = Object.fromEntries((Object.keys(TARGETS) as KeyTarget[]).map(t => [t, lanes(t)])) as Record<KeyTarget, Lane[]>;

const round2 = (n: number) => Math.round(n * 100) / 100;
export const keyTime = (t: number) => round2(Math.min(KEY_LIMITS.time[1], Math.max(0, t)));
const tidy = (p: PoseValues): PoseValues => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, typeof v === 'string' ? v : k === 'x' || k === 'y' || k === 'angle' ? Math.round(v * 10) / 10 : round2(v)]));

export const keysOf = (data: Record<string, unknown>) => normalizeKeys(data.keys, targetOf(data));
export const keyAt = (keys: MotionKey[], t: number) => keys.find((k) => Math.abs(k.t - t) < 0.005);

function newKey(keys: MotionKey[], t: number, pose: PoseValues): MotionKey {
  let n = keys.length + 1;
  while (keys.some((k) => k.id === `k${n}`)) n++;
  // entra no meio de um trecho: herda a curva dele, para um movimento constante continuar constante.
  // Com curvas diferentes vale a de quem anda: quem espera o "pula" esta parado e serve qualquer uma.
  const after = (Object.keys(pose) as (keyof PoseValues)[]).flatMap((f) => keys.find((k) => k.t > t && k[f] !== undefined)?.ease ?? []);
  const ease = after.find((e) => e !== 'hold' && e !== 'back') ?? (after.length && after.every((e) => e === 'hold') ? 'hold' : 'smooth');
  return { id: `k${n}`, t: keyTime(t), ease, ...pose };
}

/** grava `pose` na chave do instante `t`, criando uma se nao houver; null = nao cabe mais */
export function withPose(keys: MotionKey[], t: number, pose: PoseValues): { keys: MotionKey[]; id: string } | null {
  const here = keyAt(keys, t);
  if (here) return { keys: keys.map((k) => (k === here ? { ...k, ...tidy(pose) } : k)), id: here.id };
  if (keys.length >= KEY_LIMITS.count) return null;
  const made = newKey(keys, t, tidy(pose));
  return { keys: [...keys, made].sort((a, b) => a.t - b.t), id: made.id };
}

/** onde o alvo esta em `t`. Sem a trilha do jogo, parte do repouso */
export function poseAt(keys: MotionKey[], target: KeyTarget, from: PoseValues | undefined, t: number): PoseValues {
  return sampleTrack({ target, from: from ?? TARGETS[target].rest, keys, duration: keys.at(-1)?.t ?? 0 }, t);
}

/** chave nova no cursor sem mudar o movimento: so com os campos que ja se animam */
export function insertKey(keys: MotionKey[], target: KeyTarget, from: PoseValues | undefined, t: number) {
  const used = LANES[target].flatMap((l) => l.fields).filter((f) => keys.some((k) => k[f] !== undefined));
  const now = poseAt(keys, target, from, t);
  return withPose(keys, t, Object.fromEntries((used.length ? used : fieldsOf(target)).map((f) => [f, now[f]])));
}

/** instante livre mais perto de `t`: duas chaves no mesmo instante virariam uma so */
export function freeTime(keys: MotionKey[], id: string, t: number): number {
  const busy = new Set(keys.filter((k) => k.id !== id).map((k) => k.t));
  const want = keyTime(t);
  for (let step = 0; step <= KEY_LIMITS.count; step++)
    for (const at of [keyTime(want + step / 100), keyTime(want - step / 100)]) if (!busy.has(at)) return at;
  return want;
}

export const moveKey = (keys: MotionKey[], id: string, t: number) =>
  keys.map((k) => (k.id === id ? { ...k, t: freeTime(keys, id, t) } : k)).sort((a, b) => a.t - b.t);

/** trocar o alvo do node: chave de personagem nao serve para a camera, e vice-versa */
export function retarget(data: Record<string, unknown>, target: KeyTarget, pose?: PoseValues): MotionKey[] | null {
  const keys = keysOf(data);
  if (targetOf(data) === target && !pose) return null;
  const t = keys.at(-1)?.t || 1;
  return [{ id: 'k1', t, ease: 'smooth', ...(pose ?? TARGETS[target].rest) }];
}

// ------------------------------------------------------------------ cursor e previa

interface Cursor {
  /** refKey do node Animar com o cursor posto; null = a previa mostra o fim, como em qualquer node */
  node: string | null;
  t: number;
  picked: string | null;
  playing: boolean;
  set: (p: Partial<Omit<Cursor, 'set'>>) => void;
}
export const useKeyCursor = create<Cursor>((set) => ({ node: null, t: 0, picked: null, playing: false, set: (p) => set(p) }));

type Shown = Frame & { motion?: StageMotion };
/** trilha que o node tocou neste estado */
export function trackIn(run: RunState, data: Record<string, unknown>): MotionTrack | undefined {
  const tracks = frameOf(run).motion?.tracks;
  const target = targetOf(data);
  return target === 'character' ? tracks?.actors?.[String(data.characterId ?? '')] : tracks?.[target];
}

/** o quadro do jogo no instante `t` da trilha, parado */
export function frameAt(run: RunState, data: Record<string, unknown>, t: number): Shown {
  const { motion: _, ...frame } = frameOf(run) as Shown;
  const track = trackIn(run, data);
  if (!track) return frame;
  const pose = sampleTrack(track, t);
  const copy = { ...frame, characters: frame.characters.map(c => ({ ...c })) };
  TARGETS[track.target].write(copy, pose, data.characterId);
  return copy;
}
