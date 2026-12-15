import type { Transition } from '../types';

export interface TransitionDef {
  value: Transition['kind'];
  label: string;
  sided?: boolean;
  colored?: boolean;
}

const common: TransitionDef[] = [
  { value: 'none', label: 'Nenhuma' },
  { value: 'fade', label: 'Fade' },
  { value: 'dissolve', label: 'Dissolver' },
  { value: 'slide', label: 'Deslizar', sided: true },
];

export const ACTOR_TRANSITIONS: TransitionDef[] = [
  ...common,
  { value: 'offscreen', label: 'Fora da tela', sided: true },
];

export const BACKGROUND_TRANSITIONS: TransitionDef[] = [
  ...common,
  { value: 'wipe', label: 'Cortina', sided: true },
  { value: 'push', label: 'Empurrar', sided: true },
  { value: 'iris', label: 'Íris' },
  { value: 'zoom', label: 'Zoom' },
  { value: 'blur', label: 'Desfocar' },
  { value: 'rule', label: 'Por desenho' },
  { value: 'color', label: 'Via cor', colored: true },
];

export function transitionDef(kind: unknown, actor: boolean) {
  return (actor ? ACTOR_TRANSITIONS : BACKGROUND_TRANSITIONS).find(t => t.value === kind);
}

export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[\da-f]{3}([\da-f]{3})?$/i.test(value);
}
