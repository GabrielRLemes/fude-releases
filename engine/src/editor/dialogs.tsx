// Diálogos próprios (substituem window.prompt/confirm/alert).
// Motivos: o Electron não implementa window.prompt, e alert/confirm nativos no Windows tiram o foco dos inputs.

import { useEffect, useRef, useState } from 'react';
import { useModal } from './layout/uiStore';
import { create } from 'zustand';

type Req =
  | { kind: 'text'; title: string; initial: string; resolve: (v: string | null) => void }
  | { kind: 'confirm'; title: string; okLabel: string; resolve: (v: boolean) => void }
  | { kind: 'alert'; title: string; resolve: () => void };

const useDialogs = create<{ queue: Req[] }>(() => ({ queue: [] }));

function push(r: Req) {
  useDialogs.setState((s) => ({ queue: [...s.queue, r] }));
}
function pop() {
  useDialogs.setState((s) => ({ queue: s.queue.slice(1) }));
}

export const askText = (title: string, initial = ''): Promise<string | null> =>
  new Promise((resolve) => push({ kind: 'text', title, initial, resolve }));

export const askConfirm = (title: string, okLabel = 'OK'): Promise<boolean> =>
  new Promise((resolve) => push({ kind: 'confirm', title, okLabel, resolve }));

export const notify = (title: string): Promise<void> => new Promise((resolve) => push({ kind: 'alert', title, resolve }));

/** Monte uma vez na raiz do app. */
export function DialogHost() {
  const req = useDialogs((s) => s.queue[0]);
  useModal(!!req);
  const [text, setText] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!req) return;
    if (req.kind === 'text') {
      setText(req.initial);
      requestAnimationFrame(() => inputRef.current?.select());
    } else requestAnimationFrame(() => okRef.current?.focus());
  }, [req]);

  if (!req) return null;

  const finish = (ok: boolean) => {
    pop();
    if (req.kind === 'text') req.resolve(ok ? text : null);
    else if (req.kind === 'confirm') req.resolve(ok);
    else req.resolve();
  };

  return (
    <div
      className="dialog-backdrop"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') finish(false);
        else if (e.key === 'Tab') {
          // foco preso no modal
          const els = [...(boxRef.current?.querySelectorAll<HTMLElement>('input, button') ?? [])];
          const i = els.indexOf(document.activeElement as HTMLElement);
          const next = els[(i + (e.shiftKey ? -1 : 1) + els.length) % els.length];
          if (next) {
            e.preventDefault();
            next.focus();
          }
        }
        // Enter nos botoes fica com a ativacao nativa do botao focado (Cancelar nao confirma)
      }}
    >
      <div ref={boxRef} className="dialog" role="dialog" aria-modal="true" aria-label={req.title}>
        <p>{req.title}</p>
        {req.kind === 'text' && (
          <input
            ref={inputRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                finish(true);
              }
            }}
          />
        )}
        <div className="dialog-actions">
          {req.kind !== 'alert' && <button onClick={() => finish(false)}>Cancelar</button>}
          <button ref={okRef} className="primary" onClick={() => finish(true)}>
            {req.kind === 'confirm' ? req.okLabel : 'OK'}
          </button>
        </div>
      </div>
    </div>
  );
}
