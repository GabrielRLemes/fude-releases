import type { MoveEase, StageCamera, StageCharacter } from '../types';

export const CAMERA_LIMITS = { zoom: [1, 4], duration: [0, 60] } as const;
export const EASE_CSS: Record<MoveEase, string> = {
  smooth: 'ease-in-out', linear: 'linear', in: 'ease-in', out: 'ease-out',
};

export function clampCamera(x: number, y: number, zoom: number): StageCamera | undefined {
  const [min, max] = CAMERA_LIMITS.zoom;
  if (!Number.isFinite(zoom) || zoom <= min) return undefined;
  zoom = Math.min(max, zoom);
  const margin = 50 / zoom;
  const center = (v: number) => Number.isFinite(v) ? Math.max(margin, Math.min(100 - margin, v)) : 50;
  return { x: center(x), y: center(y), zoom };
}

export function frameCharacter(c: StageCharacter, height: number) {
  return { x: c.x, y: c.y - height * c.scale * (620 / 720) * 100 };
}
