// Comandos de edicao do grafo, num lugar so: atalhos de teclado, menu Editar, menus de contexto e Ctrl+K
// chamam as mesmas funcoes. O Canvas registra em `canvasApi` o que depende da camera (mouse, enquadrar).

import { useEffect } from 'react';
import { parseFragment, serializeFragment, type Fragment } from './clipboard';
import { useUi } from './layout/uiStore';
import { usePrefs } from './prefs';
import { activeGraph, useEditor } from './store';

type XY = { x: number; y: number };

export const canvasApi: {
  /** ponto do grafo sob o mouse (null se o mouse nao esta sobre o grafo) */
  mouseFlow: () => XY | null;
  /** centro visivel do grafo */
  centerFlow: () => XY | null;
  fitView: () => void;
} = { mouseFlow: () => null, centerFlow: () => null, fitView: () => {} };

/** ultimo ponto do mouse na janela (nao zera ao passar por cima de uma janela flutuante) */
export const lastMouse: { x: number | null; y: number | null } = { x: null, y: null };
if (typeof window !== 'undefined')
  window.addEventListener(
    'pointermove',
    (e) => {
      lastMouse.x = e.clientX;
      lastMouse.y = e.clientY;
    },
    { capture: true, passive: true },
  );

/** copia interna: vale mesmo se o sistema negar acesso a area de transferencia */
let memClip: Fragment | null = null;

const ed = () => useEditor.getState();
const hasSel = () => {
  const s = ed().selection;
  return s.nodes.length + s.edges.length + s.frames.length > 0;
};

export function undo() {
  ed().undo();
}
export function redo() {
  ed().redo();
}

/**
 * Grava na area de transferencia do sistema pelo evento `copy` (o Electron nega a API assincrona de
 * clipboard: o app nao pede permissao de leitura). execCommand dispara o evento na hora, dentro do gesto.
 */
function writeClipboard(text: string): boolean {
  let done = false;
  const onCopy = (e: ClipboardEvent) => {
    e.clipboardData?.setData('text/plain', text);
    e.preventDefault();
    e.stopImmediatePropagation();
    done = true;
  };
  document.addEventListener('copy', onCopy, true);
  try {
    document.execCommand('copy');
  } catch {
    /* sem area de transferencia: fica so a copia interna */
  }
  document.removeEventListener('copy', onCopy, true);
  return done;
}

export function copy(): boolean {
  const f = ed().copySelection();
  if (!f) return false;
  memClip = f;
  writeClipboard(serializeFragment(f));
  const n = f.nodes.length;
  ed().setStatus(`${n} ${n === 1 ? 'node copiado' : 'nodes copiados'}.`);
  return true;
}

export function cut() {
  if (copy()) ed().deleteSelection();
}

/**
 * Colar. Com `text` (Ctrl+V: vem do evento `paste`) so vale se o texto for um fragmento do Fude: texto
 * comum nao cola nada. Sem `text` (menus, que nao leem a area de transferencia) usa a ultima copia do app.
 */
export function paste(at?: XY | null, text?: string) {
  let f: Fragment | null;
  if (text !== undefined) {
    f = parseFragment(text);
    if (!f) return ed().setStatus('A área de transferência não tem nodes para colar.');
  } else f = memClip;
  if (!f) return ed().setStatus('Nada para colar: copie nodes primeiro (Ctrl+C).');
  if (!activeGraph(ed())) return;
  const ids = ed().pasteFragment(f, at ?? canvasApi.mouseFlow() ?? undefined);
  if (ids.length) ed().setStatus(`${ids.length} ${ids.length === 1 ? 'node colado' : 'nodes colados'}.`);
}

export function duplicate() {
  ed().duplicateSelection();
}

export function removeSelection() {
  if (hasSel()) ed().deleteSelection();
}

export function selectAll() {
  ed().selectAll();
}

/** moldura em volta dos nodes selecionados (ou uma vazia no centro, se nada estiver selecionado) */
export function frameSelection() {
  const s = ed();
  const g = activeGraph(s);
  if (!g) return;
  const sel = new Set(s.selection.graphId === g.id ? s.selection.nodes : []);
  const els = [...document.querySelectorAll<HTMLElement>('.canvas .react-flow__node')].filter((el) => sel.has(el.dataset.id ?? ''));
  const PAD = 24;
  const HEAD = 30;
  let rect: { x: number; y: number; w: number; h: number };
  if (els.length) {
    const pos = g.nodes.filter((n) => sel.has(n.id));
    const size = new Map(els.map((el) => [el.dataset.id!, { w: el.offsetWidth, h: el.offsetHeight }]));
    const x0 = Math.min(...pos.map((n) => n.position.x));
    const y0 = Math.min(...pos.map((n) => n.position.y));
    const x1 = Math.max(...pos.map((n) => n.position.x + (size.get(n.id)?.w ?? 200)));
    const y1 = Math.max(...pos.map((n) => n.position.y + (size.get(n.id)?.h ?? 120)));
    rect = { x: Math.round(x0 - PAD), y: Math.round(y0 - PAD - HEAD), w: Math.round(x1 - x0 + 2 * PAD), h: Math.round(y1 - y0 + 2 * PAD + HEAD) };
  } else {
    const c = canvasApi.centerFlow() ?? { x: 0, y: 0 };
    rect = { x: Math.round(c.x - 200), y: Math.round(c.y - 120), w: 400, h: 240 };
  }
  s.addFrame(g.id, rect, 'Grupo');
}

export function toggleSelectTool() {
  const p = usePrefs.getState();
  p.set({ selectTool: p.selectTool === 'lasso' ? 'rect' : 'lasso' });
}

export interface Command {
  id: string;
  label: string;
  kbd?: string;
  keys?: string;
  enabled?: () => boolean;
  run: () => void;
}

/** lista para o Ctrl+K e para o menu Editar */
export function commandList(): Command[] {
  const s = ed();
  return [
    { id: 'undo', label: s.undoLabel ? `Desfazer: ${s.undoLabel}` : 'Desfazer', kbd: 'Ctrl+Z', enabled: () => ed().canUndo, run: undo },
    { id: 'redo', label: s.redoLabel ? `Refazer: ${s.redoLabel}` : 'Refazer', kbd: 'Ctrl+Y', enabled: () => ed().canRedo, run: redo },
    { id: 'copy', label: 'Copiar', kbd: 'Ctrl+C', enabled: () => ed().selection.nodes.length > 0, run: () => void copy() },
    { id: 'cut', label: 'Recortar', kbd: 'Ctrl+X', enabled: () => ed().selection.nodes.length > 0, run: cut },
    { id: 'paste', label: 'Colar', kbd: 'Ctrl+V', enabled: () => memClip !== null, run: () => paste() },
    { id: 'dup', label: 'Duplicar', kbd: 'Ctrl+D', enabled: () => ed().selection.nodes.length > 0, run: duplicate },
    { id: 'del', label: 'Apagar seleção', kbd: 'Delete', enabled: hasSel, run: removeSelection },
    { id: 'all', label: 'Selecionar tudo', kbd: 'Ctrl+A', run: selectAll },
    { id: 'frame', label: 'Emoldurar seleção', kbd: 'Ctrl+G', keys: 'moldura grupo agrupar', run: frameSelection },
    { id: 'lasso', label: usePrefs.getState().selectTool === 'lasso' ? 'Seleção por retângulo' : 'Seleção por laço', kbd: 'L', keys: 'laco retangulo selecionar', run: toggleSelectTool },
    { id: 'fit', label: 'Enquadrar tudo', keys: 'zoom ver tudo', run: () => canvasApi.fitView() },
  ];
}

const typing = (t: EventTarget | null) => t instanceof Element && !!t.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]');
const blocked = () => {
  const u = useUi.getState();
  return u.modals > 0 || u.quickAdd !== null || u.genFullscreen || ed().playerOpen || !!document.querySelector('.menu.open, .start-screen, .recover-screen');
};

/**
 * Atalhos de edicao. Desfazer/refazer valem no app todo (fora de campos de texto, que tem o desfazer proprio).
 * Os de selecao so com o mouse sobre o grafo ou o foco dentro dele, para nao roubar o Ctrl+C de um texto.
 */
export function useEditShortcuts() {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (blocked() || typing(e.target)) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (ctrl && !e.altKey && (k === 'z' || k === 'y')) {
        e.preventDefault();
        if (k === 'y' || e.shiftKey) redo();
        else undo();
        return;
      }
      const inGraph = !!canvasApi.mouseFlow() || !!(document.activeElement && document.activeElement.closest('.canvas'));
      if (!inGraph) return;
      const textSel = (window.getSelection()?.toString() ?? '') !== '';
      const run = (fn: () => void) => {
        e.preventDefault();
        fn();
      };
      if (ctrl && !e.altKey && !e.shiftKey) {
        if (k === 'c' && !textSel) return run(() => void copy());
        if (k === 'x' && !textSel) return run(cut);
        if (k === 'd') return run(duplicate);
        if (k === 'a') return run(selectAll);
        if (k === 'g') return run(frameSelection);
      }
      if (!ctrl && !e.altKey && !e.shiftKey && k === 'l') return run(toggleSelectTool);
      if (!ctrl && (e.key === 'Delete' || e.key === 'Backspace')) return run(removeSelection);
    };
    // Ctrl+V pelo evento nativo: so ele traz o conteudo atual da area de transferencia
    const onPaste = (e: ClipboardEvent) => {
      if (blocked() || typing(e.target)) return;
      const inGraph = !!canvasApi.mouseFlow() || !!(document.activeElement && document.activeElement.closest('.canvas'));
      if (!inGraph) return;
      e.preventDefault();
      paste(null, e.clipboardData?.getData('text/plain') ?? '');
    };
    window.addEventListener('keydown', key);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('paste', onPaste);
    };
  }, []);
}
