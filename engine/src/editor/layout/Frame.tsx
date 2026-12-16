// Moldura de um lugar do editor (folha da arvore ou janela flutuante): barra de abas, "+", maximizar, recolher.
// So o cabecalho. O conteudo de cada painel e desenhado pelo Workbench, ao lado, para nao remontar quando muda de lugar.

import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { ArrowLineDownIcon, ArrowSquareOutIcon, ArrowsInIcon, ArrowsOutIcon, CaretDoubleLeftIcon, CaretDoubleRightIcon, CaretDownIcon, CaretUpIcon, PlusIcon, XIcon } from '@phosphor-icons/react';
import { labById } from '../../labs/registry';
import { PanelIcon } from '../icons';
import { usePrefs } from '../prefs';
import type { Shape } from './geometry';
import { Menu, type MenuEntry } from './Menu';
import { areaOf, closePanel, dockFloat, isPoppable, movePanel, openPanel, PANEL_IDS, panelLabel, setCollapsed, type Float, type Leaf, type PanelId, type Side } from './model';
import { focusPopout } from './PopoutHost';
import { useUi } from './uiStore';

export interface FrameProps {
  at: Leaf | Float;
  shape: Shape;
  maxed: boolean;
  /** em que vira ao recolher; null = nao recolhe */
  folds: 'head' | 'strip' | null;
  style: CSSProperties;
  onTab(p: PanelId, e: PointerEvent<HTMLElement>): void;
  /** arrastar o cabecalho vazio (so flutuante) */
  onHead?(e: PointerEvent<HTMLElement>): void;
}

const { setLayout } = usePrefs.getState();
const show = (p: PanelId, id: string) => setLayout((l) => openPanel(l, p, id));
const close = (p: PanelId) => setLayout((l) => closePanel(l, p));

export function Frame({ at, shape, maxed, folds, style, onTab, onHead }: FrameProps) {
  const { id, tabs, active } = at;
  const float = 'x' in at;
  const bar = useRef<HTMLDivElement>(null);
  /** abas fora da vista, agora */
  const [hidden, setHidden] = useState(0);
  const popOut = usePrefs((s) => s.popOut);
  const toggleMax = () => setLayout((l) => ({ ...l, maximized: l.maximized === id ? null : id }));
  const fold = (shut: boolean) => setLayout((l) => setCollapsed(l, id, shut));

  // a aba ativa fica a vista quando muda, e quando o painel muda de largura
  const width = style.width;
  useLayoutEffect(() => {
    bar.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active, width, tabs.length, shape, hidden > 0]);
  const count = () => {
    const el = bar.current;
    if (!el || el.scrollWidth <= el.clientWidth + 1) return setHidden(0);
    const b = el.getBoundingClientRect();
    setHidden([...el.children].filter((c) => {
      const r = c.getBoundingClientRect();
      return Math.min(r.right, b.right) - Math.max(r.left, b.left) < Math.min(28, r.width - 2); // com o icone a vista, da para achar
    }).length);
  };
  useLayoutEffect(count, [width, tabs, active, shape, hidden > 0]);

  const picker = (): MenuEntry[] => {
    const { layout: l, labs, popouts } = usePrefs.getState();
    const ids: PanelId[] = [...PANEL_IDS, ...(labs.filter((x) => labById(x)) as PanelId[])];
    return [
      { heading: 'Mostrar aqui' },
      ...ids.map((p) => {
        const where = areaOf(l, p);
        const away = isPoppable(p) && !!popouts[p];
        return {
          label: `${panelLabel(p)}${away ? '  ·  (em outra janela)' : where && where !== id ? '  ·  (aberto em outro lugar)' : ''}`,
          icon: <PanelIcon id={p} />,
          checked: where === id,
          // destacado: so traz a janela para frente (devolver e pela propria janela ou pelo menu Exibir)
          onClick: () => (away ? focusPopout(p) : show(p, id)),
        };
      }),
    ];
  };

  /** as mesmas acoes do arraste, sem arrastar */
  const menu = (p: PanelId, x: number, y: number) => {
    const split = (side: Side) => () => setLayout((l) => movePanel(l, p, { at: 'edge', id, side }));
    const alone = tabs.length < 2;
    const box = bar.current?.closest('.area')?.getBoundingClientRect();
    const host = bar.current?.closest('.dock')?.getBoundingClientRect();
    const free = { x: (box?.left ?? 80) - (host?.left ?? 0) + 40, y: (box?.top ?? 80) - (host?.top ?? 0) + 40 };
    useUi.getState().openCtxMenu({
      x, y,
      items: [
        ...(float
          ? [{ label: 'Encaixar no lugar de costume', onClick: () => setLayout((l) => openPanel(closePanel(l, p), p)) }]
          : [
              { label: 'Soltar em janela flutuante', onClick: () => setLayout((l) => movePanel(l, p, { at: 'float', ...free })) },
              { label: 'Dividir, à esquerda', disabled: alone, onClick: split('left') },
              { label: 'Dividir, à direita', disabled: alone, onClick: split('right') },
              { label: 'Dividir, em cima', disabled: alone, onClick: split('top') },
              { label: 'Dividir, embaixo', disabled: alone, onClick: split('bottom') },
            ]),
        ...(isPoppable(p) ? [{ label: 'Levar para outra janela', onClick: () => popOut(p) }] : []),
        'sep' as const,
        { label: maxed ? 'Restaurar tamanho' : 'Maximizar', kbd: 'Ctrl+Espaço', onClick: () => { show(p, id); toggleMax(); } },
        { label: 'Fechar aba', onClick: () => close(p) },
      ],
    });
  };

  const tabKey = (p: PanelId) => (e: KeyboardEvent<HTMLElement>) => {
    const i = tabs.indexOf(p);
    const strip = shape === 'strip';
    const step = e.key === (strip ? 'ArrowDown' : 'ArrowRight') ? 1 : e.key === (strip ? 'ArrowUp' : 'ArrowLeft') ? -1 : 0;
    const to = step ? tabs[(i + step + tabs.length) % tabs.length] : e.key === 'Home' ? tabs[0] : e.key === 'End' ? tabs.at(-1) : undefined;
    const host = e.currentTarget.parentElement!;
    const focus = (t: PanelId) => requestAnimationFrame(() => host.querySelector<HTMLElement>(`[data-tab="${t}"]`)?.focus());
    if (to) {
      // fechado, as setas so andam: abrir e com Enter
      if (shape === 'open') show(to, id);
      focus(to);
    } else return; // Delete nao fecha a aba: ele apaga o que esta selecionado no grafo
    e.preventDefault();
    e.stopPropagation();
  };
  const tab = (p: PanelId) => ({
    role: 'tab' as const,
    'data-tab': p,
    'aria-selected': p === active,
    tabIndex: p === active ? 0 : -1,
    onPointerDown: (e: PointerEvent<HTMLElement>) => { if (!(e.target as Element).closest('.x')) onTab(p, e); },
    onKeyDown: tabKey(p),
    onContextMenu: (e: MouseEvent) => { e.preventDefault(); menu(p, e.clientX, e.clientY); },
    onAuxClick: (e: MouseEvent) => { if (e.button === 1) close(p); },
    onClick: () => show(p, id),
  });

  const cls = `area ${shape !== 'open' ? 'is-collapsed' : ''} ${maxed ? 'is-max' : ''} ${float ? 'is-float' : ''}`;
  if (shape === 'strip')
    return (
      <div className={`${cls} is-vertical`} data-holder={id} style={style}>
        <button className="ghost icon" title="Expandir" aria-label="Expandir" onClick={() => fold(false)}><CaretDoubleRightIcon size={14} /></button>
        <div ref={bar} className="strip-tabs" role="tablist" aria-orientation="vertical">
          {tabs.map((t) => (
            <button key={t} {...tab(t)} className={`ghost icon ${t === active ? 'on' : ''}`} title={panelLabel(t)} aria-label={panelLabel(t)}>
              <PanelIcon id={t} />
            </button>
          ))}
        </div>
      </div>
    );

  return (
    <div className={cls} data-holder={id} style={style}>
      <div className="area-head"
        onDoubleClick={(e) => { if (!(e.target as Element).closest('button')) toggleMax(); }}
        onPointerDown={(e) => { if (onHead && !maxed && !(e.target as Element).closest('button')) onHead(e); }}>
        {/* a roda do mouse anda nas abas; com o dedo, deslizar */}
        <div ref={bar} className="area-tabs" role="tablist" onScroll={count} onWheel={(e) => { bar.current!.scrollLeft += e.deltaY || e.deltaX; }}>
          {tabs.map((t) => (
            <button key={t} {...tab(t)} className={`area-tab ${t === active ? 'on' : ''}`} title={`${panelLabel(t)}\nArraste para outro lugar · duplo clique maximiza · botão direito: mais opções`} onDoubleClick={toggleMax}>
              <span className="ico"><PanelIcon id={t} /></span>
              <span className="lbl">{panelLabel(t)}</span>
              <span className="x" title="Fechar aba (reabra pelo + ou pelo menu Exibir)" onClick={(e) => { e.stopPropagation(); close(t); }}>
                <XIcon size={11} weight="bold" />
              </span>
            </button>
          ))}
        </div>
        <div className="area-tools">
          {hidden > 0 && (
            <Menu className="more-tabs" label={<>+{hidden}<CaretDownIcon size={10} weight="bold" /></>} title={`Todas as abas deste painel (${hidden} fora da vista)`} align="right"
              items={() => tabs.map((t) => ({ label: panelLabel(t), icon: <PanelIcon id={t} />, checked: t === active, onClick: () => show(t, id) }))} />
          )}
          <Menu label={<PlusIcon size={14} weight="bold" />} title="Trazer um painel para cá" items={picker} align="right" />
          {active && isPoppable(active) && (
            <button className="opt" title="Levar para outra janela (ex.: o segundo monitor)" aria-label="Destacar em outra janela" onClick={() => popOut(active as 'preview')}>
              <ArrowSquareOutIcon size={14} />
            </button>
          )}
          {float && !maxed && (
            <button title="Encaixar: as abas voltam ao lugar de costume" aria-label="Encaixar" onClick={() => setLayout((l) => dockFloat(l, id))}><ArrowLineDownIcon size={14} /></button>
          )}
          <button className="opt" title={maxed ? 'Restaurar (Ctrl+Espaço ou Esc)' : 'Maximizar (Ctrl+Espaço)'} aria-label={maxed ? 'Restaurar' : 'Maximizar'} onClick={toggleMax}>
            {maxed ? <ArrowsInIcon size={14} /> : <ArrowsOutIcon size={14} />}
          </button>
          {folds && !maxed && (
            <button title={shape === 'open' ? 'Recolher' : 'Expandir'} aria-label={shape === 'open' ? 'Recolher' : 'Expandir'} onClick={() => fold(shape === 'open')}>
              {folds === 'strip' ? <CaretDoubleLeftIcon size={14} /> : shape === 'open' ? <CaretDownIcon size={14} /> : <CaretUpIcon size={14} />}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
