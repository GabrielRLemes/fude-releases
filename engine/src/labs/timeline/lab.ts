// Linha do tempo estilo Premiere (modo teste, etapa 5). Removivel: apague labs/timeline/ e a linha em labs/index.ts.
import { createElement, lazy, Suspense } from 'react';
import { FilmReelIcon } from '@phosphor-icons/react';
import { registerLab } from '../registry';

const TimelinePanel = lazy(() => import('./TimelinePanel'));

registerLab({
  id: 'lab:timeline',
  label: 'Linha do tempo',
  hint: 'O capítulo em faixas, no tempo estimado: estique a duração, mova as chaves e leve um clipe para antes de outra fala',
  icon: FilmReelIcon,
  render: () => createElement(Suspense, { fallback: null }, createElement(TimelinePanel)),
});
