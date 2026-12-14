// Linha do tempo estilo Premiere (modo teste, etapa 5). Removivel: apague labs/timeline/ e a linha em labs/index.ts.
import { createElement, lazy, Suspense } from 'react';
import { FilmReelIcon } from '@phosphor-icons/react';
import { registerLab } from '../registry';

const TimelinePanel = lazy(() => import('./TimelinePanel'));

registerLab({
  id: 'lab:timeline',
  label: 'Linha do tempo',
  hint: 'Faixas de fundo, personagens, falas, música e sons do capítulo, no tempo estimado',
  icon: FilmReelIcon,
  render: () => createElement(Suspense, { fallback: null }, createElement(TimelinePanel)),
});
