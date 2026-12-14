// Menu suspenso simples (barra de cima, "+" das areas). Fecha com clique fora ou Esc.
// A lista e desenhada no <body> (portal) com posicao fixa presa a janela: nenhuma area com overflow a corta.

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CheckIcon } from '@phosphor-icons/react';

export type MenuEntry =
  | { label: string; icon?: ReactNode; onClick: () => void; kbd?: string; checked?: boolean; disabled?: boolean; title?: string }
  | { sep: true }
  | { heading: string }
  | { custom: ReactNode };

export function Menu({
  label,
  items,
  className = '',
  align = 'left',
  title,
}: {
  label: ReactNode;
  items: () => MenuEntry[];
  className?: string;
  align?: 'left' | 'right';
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({ visibility: 'hidden' });

  // posiciona abaixo do botao; vira para o outro lado ou sobe quando faltar espaco
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const b = ref.current?.getBoundingClientRect();
      const p = popRef.current;
      if (!b || !p) return;
      const M = 6;
      const w = p.offsetWidth;
      const h = p.scrollHeight;
      let left = align === 'right' ? b.right - w : b.left;
      left = Math.max(M, Math.min(left, innerWidth - w - M));
      const below = innerHeight - b.bottom - M;
      const above = b.top - M;
      const up = h > below && above > below;
      const maxHeight = Math.max(120, (up ? above : below) - 4);
      setPos(up ? { left, bottom: innerHeight - b.top + 4, maxHeight } : { left, top: b.bottom + 4, maxHeight });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open, align]);

  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !popRef.current?.contains(t)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', down);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('mousedown', down);
      window.removeEventListener('keydown', key);
    };
  }, [open]);
  return (
    <div ref={ref} className={`menu ${open ? 'open' : ''}`}>
      <button
        className={className}
        title={title}
        onClick={() => {
          setPos({ visibility: 'hidden' });
          setOpen((v) => !v);
        }}
      >
        {label}
      </button>
      {open &&
        createPortal(
          <div ref={popRef} className="menu-pop portal" role="menu" style={pos}>
            {items().map((it, i) =>
              'sep' in it ? (
                <div key={i} className="menu-sep" />
              ) : 'heading' in it ? (
                <div key={i} className="menu-label">
                  {it.heading}
                </div>
              ) : 'custom' in it ? (
                <div key={i} className="menu-row">
                  {it.custom}
                </div>
              ) : (
                <button
                  key={i}
                  className="menu-item"
                  role="menuitem"
                  disabled={it.disabled}
                  title={it.title}
                  onClick={() => {
                    setOpen(false);
                    it.onClick();
                  }}
                >
                  <span className="check">{it.checked ? <CheckIcon size="1em" weight="bold" /> : ''}</span>
                  {it.icon && <span className="mi-ico">{it.icon}</span>}
                  {it.label}
                  {it.kbd && <span className="kbd">{it.kbd}</span>}
                </button>
              ),
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
