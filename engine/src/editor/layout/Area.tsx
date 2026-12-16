// Uma area do workbench: abas dos paineis, seletor "+" (abre/move painel para ca), maximizar e recolher.
// Graph, preview e gerador ficam montados quando a aba nao esta ativa (estado do canvas, jogo e formulario preservados).

import { useEffect } from 'react';
import { useEditor } from '../store';
import { usePrefs } from '../prefs';
import { Menu, type MenuEntry } from './Menu';
import { areaOf, closePanel, isPoppable, openPanel, PANEL_IDS, panelLabel, type AreaId, type PanelId } from './model';
import { labById } from '../../labs/registry';
import { focusPopout } from './PopoutHost';
import { FudeEmpty } from '../fude';
import { PanelIcon } from '../icons';
import { ArrowSquareOutIcon, ArrowsInIcon, ArrowsOutIcon, CaretDoubleLeftIcon, CaretDoubleRightIcon, CaretDownIcon, CaretUpIcon, PlusIcon, XIcon } from '@phosphor-icons/react';
import { PaneVisibleCtx } from './paneCtx';
import { PanelView } from './panels';

const KEEP_ALIVE: ReadonlySet<PanelId> = new Set(['graph', 'preview', 'generator']);
const AREA_LABEL: Record<AreaId, string> = {
  left: 'esquerda',
  main: 'principal',
  bottomA: 'embaixo (1)',
  bottomB: 'embaixo (2)',
  rightTop: 'direita (cima)',
  rightBottom: 'direita (baixo)',
};

/** area sob o mouse (Ctrl+Espaco maximiza ela) */
let hovered: AreaId | null = null;

export function Area({
  id,
  collapsible,
  vertical,
  onToggleCollapse,
  collapsed: forced,
}: {
  id: AreaId;
  collapsible: boolean;
  /** estado de recolhido decidido pelo workbench (faixa de baixo recolhe as duas areas juntas) */
  collapsed?: boolean;
  /** recolhida vira uma faixa vertical de icones (colunas) em vez de so o cabecalho */
  vertical?: boolean;
  onToggleCollapse?: () => void;
}) {
  const stored = usePrefs((s) => s.layout.areas[id]);
  const a = forced === undefined ? stored : { ...stored, collapsed: forced };
  const maximized = usePrefs((s) => s.layout.maximized);
  const maxed = maximized === id;
  const setLayout = usePrefs((s) => s.setLayout);

  const activate = (p: PanelId) => setLayout((l) => openPanel(l, p, id));
  const toggleMax = () => setLayout((l) => ({ ...l, maximized: l.maximized === id ? null : id }));

  const picker = (): MenuEntry[] => {
    const { layout: l, labs, popouts } = usePrefs.getState();
    const ids: PanelId[] = [...PANEL_IDS, ...(labs.filter((x) => labById(x)) as PanelId[])];
    return [
      { heading: 'Mostrar nesta área' },
      ...ids.map((p) => {
        const at = areaOf(l, p);
        const away = isPoppable(p) && !!popouts[p];
        return {
          label: `${panelLabel(p)}${away ? '  ·  (em outra janela)' : at && at !== id ? `  ·  (está na ${AREA_LABEL[at]})` : ''}`,
          icon: <PanelIcon id={p} />,
          checked: at === id,
          // destacado: so traz a janela para frente (devolver e pela propria janela ou pelo menu Exibir)
          onClick: () => (away ? focusPopout(p) : activate(p)),
        };
      }),
    ];
  };
  const popOut = usePrefs((s) => s.popOut);

  const collapsed = a.collapsed && !maxed;
  const strip = collapsed && vertical;
  const visible = !collapsed && (maximized === null || maxed);

  const head = strip ? (
    <>
      <button className="ghost icon" title="Expandir" onClick={onToggleCollapse}>
        <CaretDoubleRightIcon size={14} />
      </button>
      {a.tabs.map((t) => (
        <button
          key={t}
          className={`ghost icon ${t === a.active ? 'on' : ''}`}
          title={panelLabel(t)}
          onClick={() => {
            setLayout((l) => openPanel(l, t, id));
            onToggleCollapse?.();
          }}
        >
          <PanelIcon id={t} />
        </button>
      ))}
    </>
  ) : (
    <div className="area-head" onDoubleClick={(e) => e.target === e.currentTarget && toggleMax()}>
      <div className="area-tabs" role="tablist">
        {a.tabs.map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={t === a.active}
            className={`area-tab ${t === a.active ? 'on' : ''}`}
            title={`${panelLabel(t)} — duplo clique maximiza`}
            onClick={() => {
              activate(t);
              if (collapsed) onToggleCollapse?.();
            }}
            onDoubleClick={toggleMax}
            onAuxClick={(e) => e.button === 1 && setLayout((l) => closePanel(l, t))}
          >
            <span className="ico">
              <PanelIcon id={t} />
            </span>
            <span className="lbl">{panelLabel(t)}</span>
            <span
              className="x"
              role="button"
              title="Fechar aba (reabra pelo + ou pelo menu Exibir)"
              onClick={(e) => {
                e.stopPropagation();
                setLayout((l) => closePanel(l, t));
              }}
            >
              <XIcon size={11} weight="bold" />
            </span>
          </button>
        ))}
      </div>
      <div className="area-tools">
        <Menu label={<PlusIcon size={14} weight="bold" />} title="Escolher o painel desta área" items={picker} align="right" />
        {a.active && isPoppable(a.active) && (
          <button title="Levar para outra janela (ex.: o segundo monitor)" aria-label="Destacar em outra janela" onClick={() => popOut(a.active as 'preview')}>
            <ArrowSquareOutIcon size={14} />
          </button>
        )}
        <button title={maxed ? 'Restaurar (Ctrl+Espaço ou Esc)' : 'Maximizar (Ctrl+Espaço)'} onClick={toggleMax}>
          {maxed ? <ArrowsInIcon size={14} /> : <ArrowsOutIcon size={14} />}
        </button>
        {collapsible && !maxed && (
          <button title={collapsed ? 'Expandir' : 'Recolher'} onClick={onToggleCollapse}>
            {vertical ? (
              collapsed ? <CaretDoubleRightIcon size={14} /> : <CaretDoubleLeftIcon size={14} />
            ) : collapsed ? (
              <CaretUpIcon size={14} />
            ) : (
              <CaretDownIcon size={14} />
            )}
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className={`area ${collapsed ? 'is-collapsed' : ''} ${strip ? 'is-vertical' : ''} ${maxed ? 'is-max' : ''}`} onMouseEnter={() => (hovered = id)}>
      {head}
      <div className="area-body" hidden={collapsed}>
        {a.tabs.length === 0 && (
          <FudeEmpty kind="vazio-area">
            <b>Área vazia</b>
            <span>
              Use o <b>+</b> acima para escolher um painel.
            </span>
          </FudeEmpty>
        )}
        {a.tabs.map((t) =>
          t === a.active || KEEP_ALIVE.has(t) ? (
            <div key={t} className={`pane ${t === a.active ? '' : 'hidden'}`} data-panel-id={t}>
              <PaneVisibleCtx.Provider value={visible && t === a.active}>
                <PanelView id={t} />
              </PaneVisibleCtx.Provider>
            </div>
          ) : null,
        )}
      </div>
    </div>
  );
}

/** Ctrl+Espaco maximiza/restaura a area sob o mouse; Esc sai do maximizado */
export function useMaximizeKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useEditor.getState().playerOpen) return; // o jogo cobre o editor
      const st = usePrefs.getState();
      if (e.ctrlKey && e.code === 'Space') {
        const target = st.layout.maximized ?? hovered;
        if (!target) return;
        e.preventDefault();
        st.setLayout((l) => ({ ...l, maximized: l.maximized ? null : target }));
      } else if (e.key === 'Escape' && st.layout.maximized && !document.querySelector('.dialog-backdrop, .quickadd-backdrop, .menu.open')) {
        st.setLayout((l) => ({ ...l, maximized: null }));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
