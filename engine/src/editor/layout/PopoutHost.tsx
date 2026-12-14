// Painel em outra janela (etapa 5): Previa e Gerador. Janela-filha do mesmo app (about:blank liberado so para
// fude-pop-<painel> no main) e o painel renderizado nela por portal: mesmos stores, nada a sincronizar.
// O grafo ficou para depois (React Flow captura o window da janela principal).

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowSquareInIcon } from '@phosphor-icons/react';
import { BRAND } from '../../brand';
import { notify } from '../dialogs';
import { usePrefs } from '../prefs';
import { panelLabel, type CorePanelId } from './model';
import { PaneVisibleCtx } from './paneCtx';
import { InPopoutCtx, PanelView } from './panels';

/** uma janela por painel (o main nega reabrir pelo mesmo nome: a referencia mora aqui) */
const wins = new Map<CorePanelId, Window>();
const pendingClose = new Map<CorePanelId, number>();

export function focusPopout(p: CorePanelId) {
  const w = wins.get(p);
  if (w && !w.closed) w.focus();
}

export function PopoutHost() {
  const popouts = usePrefs((s) => s.popouts);
  return (
    <>
      {(Object.keys(popouts) as CorePanelId[]).map((p) => (
        <Popout key={p} panel={p} />
      ))}
    </>
  );
}

const isEditable = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName ?? ''));
};

/** estilos + atributos da raiz da janela principal espelhados na filha (tema, densidade, cor de destaque, CSS preguicoso) */
function mirror(doc: Document) {
  const syncStyles = () => {
    doc.head.querySelectorAll('[data-fude-copy]').forEach((n) => n.remove());
    document.head.querySelectorAll('style, link[rel="stylesheet"]').forEach((n) => {
      const c = doc.importNode(n, true) as HTMLElement;
      c.setAttribute('data-fude-copy', '');
      doc.head.appendChild(c);
    });
  };
  const syncRoot = () => {
    const src = document.documentElement;
    const dst = doc.documentElement;
    for (const a of [...dst.attributes]) if (!src.hasAttribute(a.name)) dst.removeAttribute(a.name);
    for (const a of [...src.attributes]) dst.setAttribute(a.name, a.value);
    doc.body.className = document.body.className;
  };
  syncStyles();
  syncRoot();
  const heads = new MutationObserver(syncStyles);
  heads.observe(document.head, { childList: true, subtree: true, characterData: true });
  const roots = new MutationObserver(syncRoot);
  roots.observe(document.documentElement, { attributes: true });
  return () => {
    heads.disconnect();
    roots.disconnect();
  };
}

function Popout({ panel }: { panel: CorePanelId }) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const dockBack = usePrefs((s) => s.dockBack);

  useEffect(() => {
    // remonte rapido (StrictMode em dev): reaproveita a janela em vez de fechar e reabrir
    window.clearTimeout(pendingClose.get(panel));
    pendingClose.delete(panel);
    let w = wins.get(panel);
    if (!w || w.closed) w = window.open('about:blank', `fude-pop-${panel}`) ?? undefined;
    if (!w) {
      usePrefs.getState().dockBack(panel);
      void notify('Não foi possível abrir a outra janela. O painel voltou para a janela principal.');
      return;
    }
    const win = w;
    wins.set(panel, win);
    const doc = win.document;
    doc.title = `${panelLabel(panel)} — ${BRAND.name}`;
    const unmirror = mirror(doc);
    doc.body.querySelectorAll('.popout-root').forEach((n) => n.remove());
    const root = doc.createElement('div');
    root.className = 'popout-root';
    doc.body.appendChild(root);
    setHost(root);

    // atalhos (Ctrl+Z, Ctrl+S, escala...) valem com o foco na filha: repassa para os ouvintes da principal
    const onKey = (e: KeyboardEvent) => {
      if (isEditable(e.target) && !(e.ctrlKey && /^[sS]$/.test(e.key))) return;
      const copy = new KeyboardEvent('keydown', {
        key: e.key, code: e.code, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey,
        repeat: e.repeat, bubbles: true, cancelable: true,
      });
      if (!window.dispatchEvent(copy)) e.preventDefault();
    };
    win.addEventListener('keydown', onKey);

    // usuario fechou a filha: o painel volta para a area de onde saiu
    let gone = false;
    const closed = () => {
      if (gone) return;
      gone = true;
      wins.delete(panel);
      if (usePrefs.getState().popouts[panel]) usePrefs.getState().dockBack(panel);
    };
    win.addEventListener('pagehide', closed);
    const poll = window.setInterval(() => win.closed && closed(), 800);

    return () => {
      window.clearInterval(poll);
      win.removeEventListener('keydown', onKey);
      win.removeEventListener('pagehide', closed);
      unmirror();
      setHost(null);
      // devolvido ou desmontado (ex.: tela inicial): fecha a filha, a menos que remonte logo em seguida (StrictMode).
      // A preferencia fica: ao voltar ao editor a janela reabre.
      pendingClose.set(
        panel,
        window.setTimeout(() => {
          pendingClose.delete(panel);
          wins.delete(panel);
          if (!win.closed) win.close();
        }, 60),
      );
    };
  }, [panel]);

  if (!host) return null;
  return createPortal(
    <InPopoutCtx.Provider value={true}>
      <div className="popout">
        <div className="popout-bar">
          <span className="popout-title">{panelLabel(panel)}</span>
          <button className="ghost" onClick={() => dockBack(panel)} title="Trazer este painel de volta para a janela principal">
            <ArrowSquareInIcon size={14} /> Devolver à janela principal
          </button>
        </div>
        <div className="popout-body pane">
          <PaneVisibleCtx.Provider value={true}>
            <PanelView id={panel} />
          </PaneVisibleCtx.Provider>
        </div>
      </div>
    </InPopoutCtx.Provider>,
    host,
  );
}
