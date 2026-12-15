// Conforto no editor (etapa 6): a previa segue "Reduzir animações" das preferências mais o sistema.

import { useMemo } from 'react';
import { comfortOf, type Comfort } from '../core/fx/registry';
import { useSystemReducedMotion } from '../preview/systemMotion';
import { usePrefs } from './prefs';

export function useEditorComfort(): Comfort {
  const reduced = usePrefs((s) => s.reducedMotion);
  const system = useSystemReducedMotion();
  return useMemo(() => comfortOf({ motion: reduced ? 0 : 1, flashes: reduced ? 0 : 1 }, system), [reduced, system]);
}
