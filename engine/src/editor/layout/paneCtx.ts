// O painel esta visivel para o usuario? (aba ativa, area nao recolhida, nao coberta por outra area maximizada)
// Atalhos globais de um painel (ex.: Delete no grafo) so valem quando ele esta visivel.

import { createContext, useContext } from 'react';

export const PaneVisibleCtx = createContext(true);
export const usePaneVisible = () => useContext(PaneVisibleCtx);
