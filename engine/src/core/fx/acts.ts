export type ActKind = 'jump' | 'startle' | 'nod';

export interface StageAct {
  characterId: string;
  kind: ActKind;
  intensity: number;
  duration: number;
  times: number;
}

export const ACT_OPTIONS: { value: ActKind; label: string }[] = [
  { value: 'jump', label: 'Pulo' },
  { value: 'startle', label: 'Susto' },
  { value: 'nod', label: 'Aceno' },
];

function limit(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value)) : fallback;
}

export function normalizeAct(data: Record<string, unknown>): Omit<StageAct, 'characterId'> {
  return {
    kind: data.kind === 'startle' || data.kind === 'nod' ? data.kind : 'jump',
    intensity: limit(data.intensity, 0, 1, 0.5),
    duration: limit(data.duration, 0.1, 3, 0.5),
    times: Math.round(limit(data.times, 1, 5, 1)),
  };
}

/** Um ciclo em pixels do palco, com os pés em repouso nas duas pontas. */
export function actKeyframes(kind: ActKind, intensity: number): { offset: number; transform: string }[] {
  const axis = kind === 'startle' ? 'X' : 'Y';
  const move = (offset: number, px: number) => ({ offset, transform: `translate${axis}(${px * intensity}px)` });
  const start = { offset: 0, transform: 'none' };
  const end = { offset: 1, transform: 'none' };
  switch (kind) {
    case 'jump':
      return [start, move(0.2, -77), move(0.35, -109), move(0.5, -120), move(0.65, -109), move(0.8, -77), end];
    case 'startle':
      return [start, move(0.1, -24), move(0.25, 18), move(0.4, -12), move(0.55, 7), move(0.7, -4), move(0.85, 2), end];
    case 'nod':
      return [start, move(0.35, 40), move(0.5, 40), end];
  }
}
