// Diálogos próprios (substituem window.prompt/confirm/alert).
// Motivos: o Electron não implementa window.prompt, e alert/confirm nativos no Windows tiram o foco dos inputs.

import { useEffect, useRef, useState } from 'react';
import { useModal } from './layout/uiStore';
import { create } from 'zustand';

type Req =
  | { kind: 'text'; title: string; initial: string; resolve: (v: string | null) => void }
  | { kind: 'confirm'; title: string; okLabel: string; cancelLabel: string; careful: boolean; resolve: (v: boolean) => void }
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

/** careful: apaga algo sem volta; o foco comeca em Cancelar. cancelLabel: o jogo pergunta no idioma do jogador */
export const askConfirm = (title: string, okLabel = 'OK', careful = false, cancelLabel = 'Cancelar'): Promise<boolean> =>
  new Promise((resolve) => push({ kind: 'confirm', title, okLabel, cancelLabel, careful, resolve }));

export const notify = (title: string): Promise<void> => new Promise((resolve) => push({ kind: 'alert', title, resolve }));

/** Monte uma vez na raiz do app. */
export function DialogHost() {
  const req = useDialogs((s) => s.queue[0]);
  useModal(!!req);
  const [text, setText] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const before = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!req) {
      // devolve o foco a quem abriu a pergunta
      if (before.current?.isConnected && (document.activeElement === document.body || !document.activeElement)) before.current.focus();
      before.current = null;
      return;
    }
    if (!boxRef.current?.contains(document.activeElement)) before.current ??= document.activeElement as HTMLElement | null;
    if (req.kind === 'text') {
      setText(req.initial);
      requestAnimationFrame(() => {
        const el = inputRef.current;
        if (!el) return;
        el.value = req.initial; // o React pode ainda nao ter posto o texto: selecionar o campo vazio colaria o digitado no nome sugerido
        el.select();
      });
    } else (req.kind === 'confirm' && req.careful ? cancelRef : okRef).current?.focus(); // ja: a tecla segurada abriria outra pergunta igual
  }, [req]);

  /** Tab e Shift+Tab dao a volta na pergunta, venha o foco de onde vier */
  const turn = (e: { shiftKey: boolean; preventDefault(): void }) => {
    const els = [...(boxRef.current?.querySelectorAll<HTMLElement>('input, button') ?? [])];
    const i = els.indexOf(document.activeElement as HTMLElement);
    const next = e.shiftKey ? els[i <= 0 ? els.length - 1 : i - 1] : els[(i + 1) % els.length];
    e.preventDefault();
    next?.focus();
  };
  useEffect(() => {
    if (!req) return;
    const lost = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || boxRef.current?.contains(document.activeElement)) return;
      e.stopPropagation();
      turn(e);
    };
    window.addEventListener('keydown', lost, true);
    return () => window.removeEventListener('keydown', lost, true);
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
      tabIndex={-1} // clicar fora dos botoes nao solta o teclado para o que esta atras
      onKeyDown={(e) => {
        e.stopPropagation();
        // a tecla que abriu a pergunta, ainda segurada, nao pode responde-la
        if (e.repeat && (e.key === 'Enter' || e.key === ' ') && (e.target as HTMLElement).closest('button')) e.preventDefault();
        else if (e.key === 'Escape') finish(false);
        else if (e.key === 'Tab') turn(e);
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
          {req.kind !== 'alert' && <button ref={cancelRef} onClick={() => finish(false)}>{req.kind === 'confirm' ? req.cancelLabel : 'Cancelar'}</button>}
          <button ref={okRef} className="primary" onClick={() => finish(true)}>
            {req.kind === 'confirm' ? req.okLabel : 'OK'}
          </button>
        </div>
      </div>
    </div>
  );
}
