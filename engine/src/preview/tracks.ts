// Movimento no palco (Mover, Câmera e Animar): toda trilha toca pela mesma amostra pura do nucleo, quadro a quadro.
// O React desenha sempre o destino; enquanto a trilha corre, este modulo escreve por cima, antes de pintar.
// Assim parar, cortar ou redesenhar o palco cai no destino, e o cursor do editor mostra o mesmo que o jogo.

import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import type { StageMotion } from '../core/interpreter';
import { cameraOf, easeAt, sampleTrack } from '../core/fx/keys';
import type { Frame, KeyEase, MotionTrack, PoseValues, StageCamera, StageCharacter } from '../core/types';

export const poseOf = (c: StageCharacter): PoseValues => ({ x: c.x, y: c.y, scale: c.scale, opacity: c.opacity ?? 1, angle: c.angle ?? 0 });

/** tamanho e lado pela base; giro pelo meio do corpo, sempre no sentido da tela mesmo espelhado */
export const bodyTransform = (scale: number, angle: number, side: number) =>
  `scale(${scale})${angle ? ` translateY(-50%) rotate(${angle}deg) translateY(50%)` : ''} scaleX(${side})`;

export const cameraTransform = (c: StageCamera | undefined) => c && `translate(${50 - c.x * c.zoom}%, ${50 - c.y * c.zoom}%) scale(${c.zoom})`;

interface Run {
  track: MotionTrack;
  at: number;
  /** virada de lado em curso; pode ter comecado numa trilha anterior */
  turn?: { from: number; to: number; at: number; duration: number; ease: KeyEase };
  /** trilha que ainda corria: segue valendo nos campos que esta nao mexe (some aos poucos e, no meio, comeca a andar) */
  prev?: Run;
}
const has = (track: MotionTrack, field: string) => track.keys.some((k) => k[field as keyof PoseValues] !== undefined);
export const runEnd = ({ track, at, prev }: Run): number => Math.max(at + track.duration * 1000, prev ? runEnd(prev) : 0);
export function sampleRun({ track, at, prev }: Run, now: number): PoseValues {
  const pose = sampleTrack(track, (now - at) / 1000);
  if (!prev || now >= runEnd(prev)) return pose;
  return { ...pose, ...Object.fromEntries(Object.entries(sampleRun(prev, now)).filter(([field]) => !has(track, field))) };
}
/** lado desenhado agora (1, -1 ou entre os dois); undefined = esta trilha nao vira o alvo */
export const sideAt = ({ turn }: Run, now: number) =>
  turn && (turn.duration <= 0 ? turn.to : turn.from + (turn.to - turn.from) * easeAt(turn.ease, (now - turn.at) / 1000 / turn.duration));
/** `track` comecando agora por cima do que corria: os campos dela partem de onde o alvo esta na tela */
export function startRun(track: MotionTrack, now: number, [was, side]: [number, number], old?: Run): Run {
  const turn = was === side ? old?.turn
    : { from: old?.turn ? sideAt(old, now)! : was, to: side, at: now, duration: track.duration, ease: track.keys.at(-1)?.ease ?? 'smooth' };
  if (!old) return { track, at: now, turn };
  const live = Object.fromEntries(Object.entries(sampleRun(old, now)).filter(([field]) => has(track, field)));
  return { track: { ...track, from: { ...track.from, ...live } }, at: now, turn, prev: old };
}
const CAMERA = 'camera';
const keyOf = (id: string) => `actor:${id}`;
const sideOf = (c: StageCharacter) => (c.flip ? -1 : 1);

export function useTracks({ frame, motion, cut, host, actors }: {
  frame: Frame;
  motion: StageMotion | undefined;
  /** trecho restaurado, coberto ou sem movimento: tudo no destino */
  cut: boolean;
  host: RefObject<HTMLDivElement | null>;
  /** elemento `.char-act` de cada ator em cena */
  actors: RefObject<Map<string, HTMLDivElement>>;
}) {
  const runs = useRef(new Map<string, Run>());
  const from = useRef<StageMotion | undefined>(undefined);
  const sides = useRef(new Map<string, number>());
  const raf = useRef<{ view: Window; id: number } | null>(null);
  const latest = useRef(frame);
  latest.current = frame;

  const writeActor = (id: string, pose: PoseValues, side: number) => {
    const body = actors.current.get(id)?.parentElement;
    const el = body?.parentElement;
    if (!body || !el) return;
    el.style.left = `${pose.x ?? 50}%`;
    el.style.top = `${pose.y ?? 100}%`;
    body.style.transform = bodyTransform(pose.scale ?? 1, pose.angle ?? 0, side);
    body.style.opacity = pose.opacity === undefined || pose.opacity === 1 ? '' : String(pose.opacity);
  };
  const writeCamera = (c: StageCamera | undefined) => {
    for (const el of host.current?.querySelectorAll<HTMLElement>('.stage-camera') ?? []) el.style.transform = cameraTransform(c) ?? '';
  };
  /** larga a trilha e poe o alvo onde o quadro manda */
  const stop = (key: string) => {
    if (!runs.current.delete(key)) return;
    if (key === CAMERA) return writeCamera(latest.current.camera);
    const c = latest.current.characters.find((x) => keyOf(x.characterId) === key);
    if (c) writeActor(c.characterId, poseOf(c), sideOf(c));
  };
  const paint = () => {
    const now = performance.now();
    for (const [key, run] of [...runs.current]) {
      if (now >= runEnd(run)) {
        stop(key);
        continue;
      }
      const pose = sampleRun(run, now);
      if (key === CAMERA) writeCamera(cameraOf(pose));
      else writeActor(key.slice(6), pose, sideAt(run, now) ?? sides.current.get(key.slice(6)) ?? 1);
    }
  };
  const loop = () => {
    const view = host.current?.ownerDocument.defaultView;
    if (!runs.current.size || raf.current || !view) return;
    raf.current = { view, id: view.requestAnimationFrame(() => { raf.current = null; paint(); loop(); }) };
  };

  useLayoutEffect(() => {
    if (cut) for (const key of [...runs.current.keys()]) stop(key);
    else if (motion && from.current !== motion) {
      const now = performance.now();
      if (motion.reset) for (const key of [...runs.current.keys()]) stop(key);
      for (const id of motion.entering) stop(keyOf(id)); // Mostrar poe no lugar na hora
      const start = (key: string, track: MotionTrack, side: [number, number]) => {
        const old = runs.current.get(key);
        stop(key);
        if (track.duration <= 0 && !old) return; // com outra por baixo, ela segue nos campos que esta nao mexe
        runs.current.set(key, startRun(track, now, side, old));
      };
      for (const c of frame.characters) {
        const track = motion.tracks?.actors?.[c.characterId];
        const side = sideOf(c);
        if (track) start(keyOf(c.characterId), track, [motion.entering.includes(c.characterId) ? side : sides.current.get(c.characterId) ?? side, side]);
      }
      if (motion.tracks?.camera) start(CAMERA, motion.tracks.camera, [1, 1]);
    }
    from.current = motion;
    sides.current = new Map(frame.characters.map((c) => [c.characterId, sideOf(c)]));
    for (const key of [...runs.current.keys()]) if (key !== CAMERA && !sides.current.has(key.slice(6))) runs.current.delete(key);
    // todo desenho do palco passa por aqui: o destino que o React escreveu nao chega a aparecer
    paint();
    loop();
  });
  useEffect(() => {
    loop();
    return () => {
      raf.current?.view.cancelAnimationFrame(raf.current.id);
      raf.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** onde o ator aparece agora, no meio da trilha: quem sai sai dali. Vale ate este modulo receber o quadro novo */
  const live = (c: StageCharacter): { character: StageCharacter; side?: number } => {
    const run = runs.current.get(keyOf(c.characterId));
    const now = performance.now();
    return run && now < runEnd(run) ? { character: { ...c, ...(sampleRun(run, now) as Partial<StageCharacter>) }, side: sideAt(run, now) } : { character: c };
  };

  return { live, stopActor: (id: string) => stop(keyOf(id)), stopCamera: () => stop(CAMERA) };
}
