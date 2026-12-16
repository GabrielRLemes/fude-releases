// Workbench: desenha o layout (model.ts) em px (geometry.ts). Cabecalhos, divisorias e paineis sao todos irmaos,
// com posicao absoluta e chave fixa: arrastar uma aba para outro lugar muda so o retangulo do painel.
// Nada remonta, entao o grafo mantem o zoom, a previa o jogo em curso e o gerador o formulario.

import { Activity, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as Key, type PointerEvent as Press } from 'react';
import { FudeEmpty } from '../fude';
import { PanelIcon } from '../icons';
import { usePrefs } from '../prefs';
import { useEditor } from '../store';
import { Frame } from './Frame';
import { dragGap, dropAt, HEAD, holderAt, layoutBoxes, type Box, type Gap, type Geometry, type Target } from './geometry';
import { collapsesTo, FLOAT_MIN, leavesOf, movePanel, panelLabel, placeFloat, raise, type Float, type Leaf, type LayoutState, type PanelId } from './model';
import { PaneVisibleCtx } from './paneCtx';
import { PanelView } from './panels';

/** continuam vivos com a aba escondida (estado do canvas, jogo e formulario). Os outros dormem: guardam o que foi digitado, sem gastar */
const KEEP_ALIVE: ReadonlySet<PanelId> = new Set(['graph', 'preview', 'generator']);
const View = memo(PanelView);

const place = (b: Box): CSSProperties => ({ left: b.x, top: b.y, width: b.w, height: b.h });
const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1);
const GRIPS = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as const;

interface Follow {
  move(dx: number, dy: number, ev: PointerEvent): void;
  end(ok: boolean): void;
}
/** segue o ponteiro ate soltar. Esc, outra janela ou toque interrompido cancelam */
function follow(e: Press<HTMLElement>, on: Follow, slack = 0) {
  const el = e.currentTarget;
  const { pointerId, clientX, clientY } = e;
  let live = false;
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    const [dx, dy] = [ev.clientX - clientX, ev.clientY - clientY];
    if (!live) {
      if (Math.hypot(dx, dy) < slack) return;
      live = true;
      el.setPointerCapture(pointerId);
      window.getSelection()?.removeAllRanges();
      document.body.classList.add('docking');
    }
    on.move(dx, dy, ev);
  };
  const stop = (ok: boolean) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('blur', cancel);
    window.removeEventListener('keydown', esc, true);
    document.body.classList.remove('docking');
    if (!live) return;
    // soltar em cima da propria aba nao e um clique nela
    const mute = (c: MouseEvent) => { c.stopPropagation(); c.preventDefault(); };
    window.addEventListener('click', mute, { capture: true, once: true });
    window.setTimeout(() => window.removeEventListener('click', mute, true));
    on.end(ok);
  };
  const up = (ev: PointerEvent) => { if (ev.pointerId === pointerId) stop(true); };
  const cancel = (ev: Event) => { if (!(ev instanceof PointerEvent) || ev.pointerId === pointerId) stop(false); };
  const esc = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape' || !live) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    stop(false);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('blur', cancel);
  window.addEventListener('keydown', esc, true);
}

/** posicao na barra de abas onde o ponto cai (e anda a barra quando o ponto encosta na ponta) */
function tabAt(id: string, x: number, y: number): number {
  const bar = document.querySelector<HTMLElement>(`[data-holder="${id}"] [role=tablist]`);
  if (!bar) return 0;
  const strip = bar.classList.contains('strip-tabs');
  const b = bar.getBoundingClientRect();
  if (!strip) bar.scrollLeft += x > b.right - 24 ? 10 : x < b.left + 24 ? -10 : 0;
  return [...bar.children].filter((c) => {
    const r = c.getBoundingClientRect();
    return strip ? r.top + r.height / 2 < y : r.left + r.width / 2 < x;
  }).length;
}

export function Workbench() {
  const saved = usePrefs((s) => s.layout);
  const { setLayout, resetLayout } = usePrefs.getState();
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  /** divisoria ou flutuante em movimento: so vai para as preferencias ao soltar */
  const [moving, setMoving] = useState<LayoutState | null>(null);
  const [drag, setDrag] = useState<{ p: PanelId; x: number; y: number; to: Target | null } | null>(null);
  const layout = moving ?? saved;
  // arrastando, o maximizado sai da frente para mostrar os destinos; cancelar o traz de volta
  const maximized = drag ? null : layout.maximized;
  const g = useMemo(() => size && layoutBoxes(layout, size.w, size.h), [layout, size]);

  useLayoutEffect(() => {
    const el = host.current!;
    const read = () => setSize((s) => (s?.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const seen = new ResizeObserver(read);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  const now = useRef({ layout, g });
  now.current = { layout, g };
  const pointer = useRef<{ x: number; y: number } | null>(null);
  useMaximizeKeys(() => (pointer.current && g ? (holderAt(layout, g, pointer.current.x, pointer.current.y)?.id ?? null) : null));
  const local = (e: { clientX: number; clientY: number }) => {
    const b = host.current!.getBoundingClientRect();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  };

  const dragTab = (p: PanelId, e: Press<HTMLElement>) => {
    if (e.button !== 0) return;
    let to: Target | null = null;
    follow(e, {
      move(_dx, _dy, ev) {
        const { layout: l, g } = now.current;
        const { x, y } = local(ev);
        to = g && dropAt({ ...l, maximized: null }, g, x, y, p, (id) => tabAt(id, ev.clientX, ev.clientY));
        if (to && movePanel(l, p, to.drop) === l) to = null; // soltar ali nao mudaria nada: nao promete nada
        setDrag({ p, x, y, to });
      },
      end(ok) {
        setDrag(null);
        if (ok && to) setLayout((l) => movePanel(l, p, to!.drop));
      },
    }, 6);
  };
  /** arraste que muda o layout ao vivo, sempre a partir de como ele estava */
  const dragLive = (e: Press<HTMLElement>, change: (from: LayoutState, g: Geometry, dx: number, dy: number) => LayoutState, slack = 0) => {
    const { layout: from, g } = now.current;
    if (e.button !== 0 || !g) return;
    let last = from;
    follow(e, {
      move: (dx, dy) => setMoving((last = change(from, g, dx, dy))),
      end(ok) {
        setMoving(null);
        if (ok && last !== from) setLayout(() => last);
      },
    }, slack);
  };
  const dragFloat = (id: string, grip: string, e: Press<HTMLElement>) =>
    dragLive(e, (from, g, dx, dy) => {
      const b = g.floats.get(id)!;
      const box = { ...b };
      if (!grip) {
        box.x = Math.max(0, Math.min(b.x + dx, g.w - b.w));
        box.y = Math.max(0, Math.min(b.y + dy, g.h - b.h));
        return placeFloat(from, id, box);
      }
      const [mw, mh] = [Math.min(FLOAT_MIN.w, g.w), Math.min(FLOAT_MIN.h, g.h)];
      if (grip.includes('e')) box.w = Math.max(mw, Math.min(b.w + dx, g.w - b.x));
      if (grip.includes('s')) box.h = Math.max(mh, Math.min(b.h + dy, g.h - b.y));
      if (grip.includes('w')) { box.x = Math.max(0, Math.min(b.x + dx, b.x + b.w - mw)); box.w = b.x + b.w - box.x; }
      if (grip.includes('n')) { box.y = Math.max(0, Math.min(b.y + dy, b.y + b.h - mh)); box.h = b.y + b.h - box.y; }
      return placeFloat(from, id, box);
    }, 3);
  const gapKey = (b: Gap) => (e: Key) => {
    const [less, more] = b.dir === 'row' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    if (!g || (e.key !== less && e.key !== more)) return;
    e.preventDefault();
    e.stopPropagation();
    setLayout((l) => dragGap(l, g, b.id, b.index, e.key === more ? 48 : -48));
  };

  /** clicar numa flutuante, ou chegar nela pelo teclado, a traz para a frente */
  const front = (id: string) => {
    const up = () => setLayout((l) => raise(l, id));
    return { onPointerDownCapture: up, onFocusCapture: up };
  };

  const leaves = leavesOf(layout.root);
  /** paineis ja abertos nesta sessao: dormindo, guardam busca e rolagem */
  const visited = useRef(new Set<PanelId>());
  // `order` = ordem de leitura (a do Tab); na pagina a ordem e fixa, para nenhum painel ser movido
  // as flutuantes contam pelo id: a ordem delas em `floats` e a de quem esta na frente, e muda com o proprio foco
  const floatIds = layout.floats.map((f) => f.id).sort();
  const spots: { id: string; at: Leaf | Float; z: number; order: number; maxed: boolean; box: Box }[] = !g ? [] : [
    ...leaves.map((f, i) => ({ at: f, z: 0, order: i, box: g.leaves.get(f.id)! as Box })),
    ...layout.floats.map((f, i) => ({ at: f, z: 10 + i * 2, order: leaves.length + floatIds.indexOf(f.id), box: g.floats.get(f.id)! })),
  ].map((s) => (maximized === s.at.id ? { ...s, id: s.at.id, z: 900, maxed: true, box: { x: 0, y: 0, w: g.w, h: g.h } } : { ...s, id: s.at.id, maxed: false })).sort(byId);
  const shapeOf = (s: (typeof spots)[number]) => (s.maxed ? 'open' : (g!.leaves.get(s.id)?.shape ?? 'open'));
  const panes = spots.flatMap((s) => s.at.tabs.map((id) => {
    const open = shapeOf(s) === 'open';
    return { id, spot: s, open, shown: open && (maximized === null || s.maxed) && s.at.active === id };
  })).sort(byId);

  return (
    <div className="workbench">
      <div className="dock" ref={host} onPointerMove={(e) => { pointer.current = local(e); }} onPointerLeave={() => { pointer.current = null; }}>
        {spots.map((s) => {
          const float = 'x' in s.at;
          return (
            <div key={`f:${s.id}`} className={`place ${maximized !== null && !s.maxed ? 'covered' : ''}`} style={{ ...place(s.box), zIndex: s.z || undefined, readingOrder: `${s.order * 2}` } as CSSProperties}
              {...(float && front(s.id))}>
              <Frame at={s.at} shape={shapeOf(s)} maxed={s.maxed} folds={float ? null : collapsesTo(layout, s.id)} style={{ width: s.box.w, height: s.box.h }}
                onTab={dragTab} onHead={float ? (e) => dragFloat(s.id, '', e) : undefined} />
              {float && !s.maxed && GRIPS.map((k) => <div key={k} className={`grip ${k}`} onPointerDown={(e) => dragFloat(s.id, k, e)} />)}
            </div>
          );
        })}
        {g && maximized === null && g.gaps.map((b) => (
          <div key={`g:${b.id}:${b.index}`} className={b.dir === 'row' ? 'resize-h' : 'resize-v'} style={{ ...place(b), readingOrder: '9999' } as CSSProperties} role="separator" tabIndex={0}
            aria-orientation={b.dir === 'row' ? 'vertical' : 'horizontal'} aria-label="Divisória: arraste ou use as setas"
            onPointerDown={(e) => dragLive(e, (from, g, dx, dy) => dragGap(from, g, b.id, b.index, b.dir === 'row' ? dx : dy))} onKeyDown={gapKey(b)} />
        ))}
        {panes.map(({ id, spot: s, open, shown }) => {
          if (shown) visited.current.add(id);
          const alive = KEEP_ALIVE.has(id);
          if (!alive && !visited.current.has(id)) return null;
          const { x, y, w, h } = s.box;
          const style = {
            ...place({ x: x + 1, y: y + HEAD, w: Math.max(0, w - 2), h: Math.max(0, h - HEAD - 1) }),
            zIndex: s.z ? s.z + 1 : undefined, display: open ? undefined : 'none', readingOrder: `${s.order * 2 + 1}`, // texto: com numero o React poria px
          } as CSSProperties;
          return (
            <div key={`p:${id}`} className={`pane ${shown ? '' : 'hidden'}`} data-panel-id={id} style={style} {...('x' in s.at && front(s.id))}>
              <PaneVisibleCtx.Provider value={shown}>
                {alive ? <View id={id} /> : <Activity mode={shown ? 'visible' : 'hidden'}><View id={id} /></Activity>}
              </PaneVisibleCtx.Provider>
            </div>
          );
        })}
        {g && !spots.length && (
          <FudeEmpty kind="vazio-area">
            <b>Nenhum painel aberto</b>
            <span>Abra um em Exibir &gt; Painéis, ou volte ao arranjo deste espaço.</span>
            <button className="primary" onClick={resetLayout}>Restaurar layout</button>
          </FudeEmpty>
        )}
        {drag && (
          <div className="dock-drag">
            {drag.to && <div className={`dock-drop ${drag.to.drop.at}`} style={place(drag.to.box)}><span>{drag.to.say}</span></div>}
            <div className="dock-ghost" style={{ left: drag.x + 12, top: drag.y + 12 }}><PanelIcon id={drag.p} /> {panelLabel(drag.p)}</div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Ctrl+Espaco maximiza/restaura o lugar sob o mouse; Esc sai do maximizado */
function useMaximizeKeys(under: () => string | null) {
  const find = useRef(under);
  find.current = under;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useEditor.getState().playerOpen) return; // o jogo cobre o editor
      const st = usePrefs.getState();
      if (e.ctrlKey && e.code === 'Space') {
        const target = st.layout.maximized ?? find.current();
        if (!target) return;
        e.preventDefault();
        st.setLayout((l) => ({ ...l, maximized: l.maximized ? null : target }));
      } else if (e.key === 'Escape' && st.layout.maximized && !document.querySelector('.dialog-backdrop, .quickadd-backdrop, .layout-editor, .menu.open')) {
        st.setLayout((l) => ({ ...l, maximized: null }));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
