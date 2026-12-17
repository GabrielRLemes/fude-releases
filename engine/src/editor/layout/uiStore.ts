// Estado efemero da interface (nao salvo): busca rapida de nodes, gerador em tela cheia e caminho tocando na previa.

import { useEffect } from 'react';
import { create } from 'zustand';
import type { TrailStep } from '../../core/trail';

export interface QuickAddAt {
  /** posicao na tela (px) onde a busca abre */
  x: number;
  y: number;
  /** ponto da tela (sobre o grafo) onde o node sera criado; guardado ao abrir, antes do fundo da busca cobrir a tela */
  place?: { x: number; y: number } | null;
  /** fio solto no vazio: so tipos que ligam nessa ponta; escolher cria e liga */
  wire?: { nodeId: string; handleId: string; side: 'source' | 'target' } | null;
  /** fio onde o node escolhido sera inserido (menu do fio > Inserir node aqui) */
  onEdge?: string | null;
  /** Ctrl+K: tambem "Ir para" e "Comandos" */
  full?: boolean;
}

export interface CtxMenuItem {
  label: string;
  kbd?: string;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
}

interface UiStore {
  quickAdd: QuickAddAt | null;
  /** null = abre no centro do grafo */
  openQuickAdd(at: QuickAddAt | null, extra?: Pick<QuickAddAt, 'full'>): void;
  closeQuickAdd(): void;
  genFullscreen: boolean;
  setGenFullscreen(v: boolean): void;
  /** janelas modais abertas (Sobre, dialogos): atalhos do grafo ficam desligados */
  modals: number;
  /** nodes que a previa acabou de executar, em ordem (fios desse caminho animam) */
  livePath: TrailStep[] | null;
  setLivePath(p: TrailStep[] | null): void;
  /** node sendo arrastado sobre um fio onde pode ser inserido */
  insertHint: { nodeId: string; edgeId: string; inHandle: string; outHandle: string } | null;
  setInsertHint(h: UiStore['insertHint']): void;
  /** menu de contexto aberto (botao direito no grafo) */
  ctxMenu: { x: number; y: number; items: (CtxMenuItem | 'sep')[] } | null;
  openCtxMenu(m: UiStore['ctxMenu']): void;
}

export const useUi = create<UiStore>((set) => ({
  quickAdd: null,
  openQuickAdd: (at, extra) => {
    if (at) return set({ quickAdd: { ...at, ...extra, place: at.place === undefined ? { x: at.x, y: at.y } : at.place } });
    const r = [...document.querySelectorAll('.canvas')].map((c) => c.getBoundingClientRect()).find((b) => b.width > 0 && b.height > 0);
    if (!r) return set({ quickAdd: { x: innerWidth / 2 - 170, y: innerHeight / 3, place: null, ...extra } });
    const place = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    set({ quickAdd: { x: place.x, y: r.top + r.height / 3, place, ...extra } });
  },
  closeQuickAdd: () => set({ quickAdd: null }),
  genFullscreen: false,
  setGenFullscreen: (v) => set({ genFullscreen: v }),
  modals: 0,
  livePath: null,
  setLivePath: (livePath) => set({ livePath }),
  insertHint: null,
  setInsertHint: (insertHint) => set({ insertHint }),
  ctxMenu: null,
  openCtxMenu: (ctxMenu) => set({ ctxMenu }),
}));

/** registra uma janela modal enquanto `open` for verdadeiro; Esc chama onEscape (captura, antes de qualquer atalho) */
export function useModal(open: boolean, onEscape?: () => void) {
  useEffect(() => {
    if (!open) return;
    useUi.setState((s) => ({ modals: s.modals + 1 }));
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !onEscape) return;
      e.preventDefault();
      e.stopPropagation();
      onEscape();
    };
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      useUi.setState((s) => ({ modals: Math.max(0, s.modals - 1) }));
    };
  }, [open, onEscape]);
}
