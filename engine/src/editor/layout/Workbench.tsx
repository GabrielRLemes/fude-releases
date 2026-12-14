// Workbench: 6 areas com divisorias arrastaveis (react-resizable-panels v4).
//   colunas  [ esquerda | centro | direita ]
//   centro   [ principal / faixa de baixo [ bottomA | bottomB ] ]
//   direita  [ rightTop / rightBottom ]
// Tamanhos ficam nas preferencias (so quando o usuario arrasta). Se mudarem por fora (espaco de trabalho, restaurar),
// sao aplicados pela API dos grupos: nada remonta, entao grafo, previa e gerador mantem o estado.

import { useEffect, useRef } from 'react';
import { Group, Panel, Separator, useGroupRef, usePanelRef, type Layout } from 'react-resizable-panels';
import { usePrefs } from '../prefs';
import { Area, useMaximizeKeys } from './Area';
import type { AreaId, Sizes } from './model';

const r2 = (x: number) => Math.round(x * 100) / 100;
const HEAD = 31; // altura do cabecalho de area (px) = tamanho recolhido na vertical
const STRIP = 34; // largura da coluna recolhida (px)
const COLS = ['c-left', 'c-center', 'c-right'];
const CENTER = ['v-main', 'v-bottom'];
const BOTTOM = ['b-a', 'b-b'];
const RIGHT = ['r-top', 'r-bottom'];
const lay = (ids: string[], vals: number[]): Layout => Object.fromEntries(ids.map((id, i) => [id, vals[i]!]));

export function Workbench() {
  const sizes = usePrefs((s) => s.layout.sizes);
  const areas = usePrefs((s) => s.layout.areas);
  const setLayout = usePrefs((s) => s.setLayout);
  useMaximizeKeys();

  // tamanhos que o workbench ja mostra (comparados por valor: abrir/fechar painel clona o layout)
  const shown = useRef(JSON.stringify(sizes));
  const mountSizes = useRef(sizes).current;
  const colsG = useGroupRef();
  const centerG = useGroupRef();
  const bottomG = useGroupRef();
  const rightG = useGroupRef();

  const leftRef = usePanelRef();
  const bottomRef = usePanelRef();
  const rtRef = usePanelRef();
  const rbRef = usePanelRef();

  const leftCollapsed = areas.left.collapsed;
  const bottomCollapsed = areas.bottomA.collapsed && areas.bottomB.collapsed;
  const rtCollapsed = areas.rightTop.collapsed;
  const rbCollapsed = areas.rightBottom.collapsed;

  // estado salvo -> paineis (troca de espaco, restaurar, abrir painel numa area recolhida, botoes)
  const sizesKey = JSON.stringify(sizes);
  useEffect(() => {
    if (sizesKey !== shown.current) {
      shown.current = sizesKey;
      colsG.current?.setLayout(lay(COLS, sizes.cols));
      centerG.current?.setLayout(lay(CENTER, sizes.center));
      bottomG.current?.setLayout(lay(BOTTOM, sizes.bottom));
      rightG.current?.setLayout(lay(RIGHT, sizes.right));
    }
    const sync = (ref: typeof leftRef, want: boolean) => {
      const p = ref.current;
      if (!p) return;
      if (want && !p.isCollapsed()) p.collapse();
      else if (!want && p.isCollapsed()) p.expand();
    };
    sync(leftRef, leftCollapsed);
    sync(bottomRef, bottomCollapsed);
    sync(rtRef, rtCollapsed);
    sync(rbRef, rbCollapsed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sizesKey, leftCollapsed, bottomCollapsed, rtCollapsed, rbCollapsed]);

  const setCollapsed = (ids: AreaId[], v: boolean) =>
    setLayout((l) => {
      if (ids.every((id) => l.areas[id].collapsed === v)) return l;
      const areas = { ...l.areas };
      for (const id of ids) areas[id] = { ...areas[id], collapsed: v };
      return { ...l, areas };
    });

  /** grava tamanhos de um grupo depois de arrasto do usuario; arrastar ate recolher tambem atualiza o estado */
  const saved =
    <K extends keyof Sizes>(key: K, ids: string[], collapsers: [typeof leftRef, AreaId[]][]) =>
    (layout: Layout, meta: { isUserInteraction: boolean }) => {
      if (!meta.isUserInteraction) return;
      let anyCollapsed = false;
      for (const [ref, areaIds] of collapsers) {
        const c = !!ref.current?.isCollapsed();
        anyCollapsed ||= c;
        setCollapsed(areaIds, c);
      }
      if (anyCollapsed) return; // mantem o ultimo tamanho aberto para quando expandir
      const vals = ids.map((id) => r2(layout[id] ?? 0));
      if (vals.some((v) => !(v > 0))) return;
      const next = vals as Sizes[K];
      setLayout((l) => {
        const s = { ...l.sizes, [key]: next };
        shown.current = JSON.stringify(s);
        return { ...l, sizes: s };
      });
    };

  const toggle = (ref: typeof leftRef, ids: AreaId[], collapsed: boolean) => () => {
    if (collapsed) ref.current?.expand();
    else ref.current?.collapse();
    setCollapsed(ids, !collapsed);
  };

  const m = mountSizes;

  return (
    <div className="workbench">
      <Group groupRef={colsG} orientation="horizontal" defaultLayout={lay(COLS, m.cols)} onLayoutChanged={saved('cols', COLS, [[leftRef, ['left']]])}>
        <Panel id="c-left" panelRef={leftRef} collapsible collapsedSize={STRIP} minSize={170}>
          <Area id="left" collapsible vertical onToggleCollapse={toggle(leftRef, ['left'], leftCollapsed)} />
        </Panel>
        <Separator className="resize-h" />
        <Panel id="c-center" minSize={300}>
          <Group groupRef={centerG} orientation="vertical" defaultLayout={lay(CENTER, m.center)} onLayoutChanged={saved('center', CENTER, [[bottomRef, ['bottomA', 'bottomB']]])}>
            <Panel id="v-main" minSize={160}>
              <Area id="main" collapsible={false} />
            </Panel>
            <Separator className="resize-v" />
            <Panel id="v-bottom" panelRef={bottomRef} collapsible collapsedSize={HEAD} minSize={100}>
              <Group groupRef={bottomG} orientation="horizontal" defaultLayout={lay(BOTTOM, m.bottom)} onLayoutChanged={saved('bottom', BOTTOM, [])}>
                <Panel id="b-a" minSize={180}>
                  <Area id="bottomA" collapsible collapsed={bottomCollapsed} onToggleCollapse={toggle(bottomRef, ['bottomA', 'bottomB'], bottomCollapsed)} />
                </Panel>
                <Separator className="resize-h" />
                <Panel id="b-b" minSize={180}>
                  <Area id="bottomB" collapsible collapsed={bottomCollapsed} onToggleCollapse={toggle(bottomRef, ['bottomA', 'bottomB'], bottomCollapsed)} />
                </Panel>
              </Group>
            </Panel>
          </Group>
        </Panel>
        <Separator className="resize-h" />
        <Panel id="c-right" minSize={240}>
          <Group groupRef={rightG} orientation="vertical" defaultLayout={lay(RIGHT, m.right)} onLayoutChanged={saved('right', RIGHT, [[rtRef, ['rightTop']], [rbRef, ['rightBottom']]])}>
            <Panel id="r-top" panelRef={rtRef} collapsible collapsedSize={HEAD} minSize={120}>
              <Area id="rightTop" collapsible onToggleCollapse={toggle(rtRef, ['rightTop'], rtCollapsed)} />
            </Panel>
            <Separator className="resize-v" />
            <Panel id="r-bottom" panelRef={rbRef} collapsible collapsedSize={HEAD} minSize={120}>
              <Area id="rightBottom" collapsible onToggleCollapse={toggle(rbRef, ['rightBottom'], rbCollapsed)} />
            </Panel>
          </Group>
        </Panel>
      </Group>
    </div>
  );
}
