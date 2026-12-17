import type { Frame, KeyTarget, PoseValues } from '../types';
import { CAMERA_LIMITS, clampCamera } from './camera';

export const KEY_LIMITS = {
  time: CAMERA_LIMITS.duration, count: 40,
  x: [-50, 150], y: [-50, 150], scale: [0.1, 4], opacity: [0, 1], angle: [-720, 720],
  cameraX: [0, 100], cameraY: [0, 100], zoom: CAMERA_LIMITS.zoom,
} as const;

type Field = keyof PoseValues;
interface Control { label: string; limits: readonly [number, number]; step: number; times?: number }
const control = (label: string, limits: Control['limits'], step = 1, times = 1): Control => ({ label, limits, step, times });
const position = { x: control('X', KEY_LIMITS.cameraX), y: control('Y', KEY_LIMITS.cameraY) };
const offset = { x: control('X', KEY_LIMITS.x), y: control('Y', KEY_LIMITS.y) };
const opacity = control('Opacidade', KEY_LIMITS.opacity, 5, 100);
const angle = control('Giro', KEY_LIMITS.angle, 5);
const zoom = control('Zoom', KEY_LIMITS.zoom, 0.1);
export const sides = ['top', 'bottom', 'left', 'right'] as const;
export const barDefaults = (size: number) => ({ top: size, bottom: size, left: 0, right: 0 });

interface Target {
  label: string;
  fields: Partial<Record<Field, Control>>;
  rest: PoseValues;
  visible?: (frame: Frame, field: Field) => boolean;
  read: (frame: Frame, id?: unknown) => PoseValues | undefined;
  write: (frame: Frame, pose: PoseValues, id?: unknown) => void;
}
function compact(pose: PoseValues, defaults: PoseValues) {
  return Object.fromEntries(Object.entries(pose).filter(([k, v]) => defaults[k as Field] !== v));
}
const normal = { x: 50, y: 50, zoom: 1 };
const backdrop = { x: 0, y: 0, zoom: 1, angle: 0, opacity: 1 };
export const TARGETS: Record<KeyTarget, Target> = {
  character: {
    label: 'Personagem', fields: { ...offset, scale: control('Tamanho', KEY_LIMITS.scale, 0.05), opacity, angle },
    rest: { x: 50, y: 100, scale: 1, opacity: 1, angle: 0 },
    read: (frame, id) => frame.characters.find(c => c.characterId === id),
    write(frame, pose, id) {
      const actor = frame.characters.find(c => c.characterId === id);
      if (!actor) return;
      Object.assign(actor, pose);
      if (actor.opacity === 1) delete actor.opacity;
      if (actor.angle === 0) delete actor.angle;
    },
  },
  camera: {
    label: 'Câmera', fields: { ...position, zoom }, rest: normal,
    read: frame => frame.camera ?? normal,
    write(frame, p) {
      const camera = clampCamera(p.x ?? 50, p.y ?? 50, p.zoom ?? 1);
      if (camera) frame.camera = camera;
      else delete frame.camera;
    },
  },
  light: {
    label: 'Luz', fields: { ...position, size: control('Tamanho', [10, 150]), intensity: control('Intensidade', [0, 1], 5, 100), color: control('Cor', [0, 0]) },
    rest: { x: 75, y: 20, size: 60, intensity: 0.6, color: '#ffe2a8' },
    read: frame => frame.light,
    write(frame, pose) { if (frame.light) frame.light = { ...frame.light, ...pose }; },
  },
  particles: {
    label: 'Partículas', fields: { density: control('Quantidade', [0.05, 1], 5, 100), speed: control('Velocidade', [0.25, 3], 0.05),
      wind: control('Vento', [-1, 1], 0.05), size: control('Tamanho', [0.5, 2], 0.05), opacity },
    rest: { density: 0.5, speed: 1, wind: 0.15, size: 1, opacity: 1 },
    read: frame => frame.particles,
    write(frame, pose) {
      if (!frame.particles) return;
      const { opacity: _, ...base } = frame.particles;
      frame.particles = { ...base, ...compact(pose, { opacity: 1 }) };
    },
  },
  mask: {
    label: 'Máscara', fields: { ...position, size: control('Tamanho', [0, 200]), opacity,
      top: control('Cima', [0, 100]), bottom: control('Baixo', [0, 100]), left: control('Esquerda', [0, 100]), right: control('Direita', [0, 100]) },
    rest: { x: 50, y: 50, size: 12, opacity: 1, ...barDefaults(12) },
    visible: ({ mask }, field) => field === 'opacity' || !mask ||
      ((mask.shape === 'bars') === sides.some(side => side === field)),
    read: ({ mask }) => mask && ({ ...barDefaults(mask.size), ...mask, opacity: mask.strength }),
    write(frame, pose) {
      if (!frame.mask) return;
      const { opacity, ...rest } = pose;
      const mask = { ...frame.mask, ...rest, strength: opacity ?? frame.mask.strength };
      if (mask.shape === 'bars') mask.size = Math.min(50, mask.size);
      for (const side of sides) if (mask.shape !== 'bars' || mask[side] === barDefaults(mask.size)[side]) delete mask[side];
      frame.mask = mask;
    },
  },
  background: {
    label: 'Fundo', fields: { x: control('X', [-100, 100]), y: control('Y', [-100, 100]), zoom: control('Zoom', [0.1, 4], 0.05), angle, opacity }, rest: backdrop,
    read: frame => frame.background ?? undefined,
    write(frame, pose) {
      if (!frame.background) return;
      const { assetId, name, transition } = frame.background;
      frame.background = { assetId, name, transition, ...compact(pose, backdrop) };
    },
  },
};
export const isTarget = (v: unknown): v is KeyTarget => typeof v === 'string' && Object.hasOwn(TARGETS, v);
export const targetOf = (data: Record<string, unknown>): KeyTarget => isTarget(data.target) ? data.target : 'character';
export const fieldsOf = (target: KeyTarget) => Object.keys(TARGETS[target].fields) as Field[];
export function readPose(frame: Frame, target: KeyTarget, id?: unknown): PoseValues | undefined {
  const spec = TARGETS[target];
  const pose = spec.read(frame, id);
  return pose && Object.fromEntries(fieldsOf(target).filter(f => spec.visible?.(frame, f) ?? true).map(f => [f, pose[f] ?? spec.rest[f]]));
}
