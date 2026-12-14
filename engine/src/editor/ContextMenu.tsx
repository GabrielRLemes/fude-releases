// Menu de contexto do grafo (botao direito no fio, no node ou no vazio). Um so por vez, no <body>,
// mesmo visual do menu suspenso. Fecha com clique fora, Esc, rolagem ou ao escolher.

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useUi } from './layout/uiStore';

export function ContextMenuHost() {
  const menu = useUi((s) => s.ctxMenu);
  const close = () => useUi.getState().openCtxMenu(null);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({ visibility: 'hidden' });

  // abre no ponto do clique; vira para a esquerda/cima quando falta espaco
  useLayoutEffect(() => {
    const p = ref.current;
    if (!menu || !p) return;
    const M = 6;
    const left = Math.max(M, Math.min(menu.x, innerWidth - p.offsetWidth - M));
    const top = menu.y + p.offsetHeight > innerHeight - M ? Math.max(M, menu.y - p.offsetHeight) : menu.y;
    setPos({ left, top });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close();
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close();
    };
    window.addEventListener('mousedown', down, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('wheel', close, true);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('mousedown', down, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('wheel', close, true);
      window.removeEventListener('blur', close);
    };
  }, [menu]);

  if (!menu) return null;
  return createPortal(
    <div ref={ref} className="menu-pop portal ctx-menu" role="menu" style={pos} onContextMenu={(e) => e.preventDefault()}>
      {menu.items.map((it, i) =>
        it === 'sep' ? (
          <div key={i} className="menu-sep" />
        ) : (
          <button
            key={i}
            className={`menu-item${it.danger ? ' danger' : ''}`}
            role="menuitem"
            disabled={it.disabled}
            onClick={() => {
              close();
              it.onClick();
            }}
          >
            <span className="check" />
            {it.label}
            {it.kbd && <span className="kbd">{it.kbd}</span>}
          </button>
        ),
      )}
    </div>,
    document.body,
  );
}
