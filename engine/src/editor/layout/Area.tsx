// Uma area do workbench: abas dos paineis, seletor "+" (abre/move painel para ca), maximizar e recolher.
// Graph, preview e gerador ficam montados quando a aba nao esta ativa (estado do canvas, jogo e formulario preservados).

import { useEffect } from 'react';
import { usePrefs } from '../prefs';
import { Menu, type MenuEntry } from './Menu';
import { areaOf, closePanel, openPanel, PANEL_IDS, PANELS, type AreaId, type PanelId } from './model';
import { FudeEmpty } from '../fude';
import { PanelIcon } from '../icons';
import { ArrowsInIcon, ArrowsOutIcon, CaretDoubleLeftIcon, CaretDoubleRightIcon, CaretDownIcon, CaretUpIcon, PlusIcon, XIcon } from '@phosphor-icons/react';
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
    const l = usePrefs.getState().layout;
    return [
      { heading: 'Mostrar nesta área' },
      ...PANEL_IDS.map((p) => {
        const at = areaOf(l, p);
        return {
          label: `${PANELS[p].label}${at && at !== id ? `  ·  (está na ${AREA_LABEL[at]})` : ''}`,
          icon: <PanelIcon id={p} />,
          checked: at === id,
          onClick: () => activate(p),
        };
      }),
    ];
  };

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
          title={PANELS[t].label}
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
            title={`${PANELS[t].label} — duplo clique maximiza`}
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
            <span className="lbl">{PANELS[t].label}</span>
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
