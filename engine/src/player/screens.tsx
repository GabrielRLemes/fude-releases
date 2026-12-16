// Telas do jogo (menu, pausa, saves, ajustes, historico, teclas): moldura com foco preso e navegacao por setas.
// O menu principal tambem serve a amostra do painel Interface e a conferencia de textos.

import { useLayoutEffect, useRef, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import type { UiKey, UiText } from '../core/i18n/ui';
import type { HudConfig } from '../core/systems/api';

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex="0"]';
const controlsOf = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0 && !el.closest('[inert]'));

/** controle que estava em foco: a tela e montada de novo ao voltar, e a lista pode ter mudado no caminho */
export interface FocusMark { index: number; name: string }
/** nome do controle sem o valor do momento: "Tamanho do texto (100%)" e "(120%)" sao o mesmo */
const nameOf = (el: HTMLElement) => `${el.tagName}:${(el.getAttribute('aria-label') ?? el.closest('label')?.textContent ?? el.textContent ?? '').replace(/\([^)]*\)/g, '').trim()}`;
export function markFocus(root: ParentNode): FocusMark | null {
  const all = controlsOf(root);
  const index = all.indexOf(document.activeElement as HTMLElement);
  return index < 0 ? null : { index, name: nameOf(all[index]!) };
}
/** volta ao mesmo controle; se ele sumiu, fica no primeiro (nunca num vizinho qualquer) */
export function focusMark(root: ParentNode, mark: FocusMark): void {
  const all = controlsOf(root);
  const same = all.filter((el) => nameOf(el) === mark.name);
  (same.find((el) => el === all[mark.index]) ?? same[0] ?? all[0])?.focus();
}

/** leva o foco ao controle seguinte (1) ou anterior (-1), dando a volta. Sem foco ali dentro, entra pela ponta */
export function moveFocus(root: ParentNode | null, dir: 1 | -1): boolean {
  const all = root ? controlsOf(root) : [];
  if (!all.length) return false;
  const at = all.indexOf(document.activeElement as HTMLElement);
  const next = all[at < 0 ? (dir > 0 ? 0 : all.length - 1) : (at + dir + all.length) % all.length]!;
  next.focus();
  next.scrollIntoView({ block: 'nearest' });
  return true;
}

/** tela por cima do jogo: abre com o foco dentro e prende o Tab. Quem devolve o foco ao fechar e o Player */
export function GameScreen({ label, className = '', style, children }: { label: string; className?: string; style?: CSSProperties; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const first = controlsOf(root.current!)[0];
    (first ?? root.current!).focus();
  }, []);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Tab') return;
    e.preventDefault();
    moveFocus(root.current, e.shiftKey ? -1 : 1);
  };
  return (
    <div ref={root} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} className={`player-screen ${className}`} style={style} onKeyDown={onKeyDown}>
      {children}
    </div>
  );
}

export function MainMenu({ title, buttons, hud, background, onPick, label, children }: {
  title: string; label?: string; buttons: { id: string; label: string }[]; hud: HudConfig; background?: string | null; onPick?: (id: string) => void; children?: ReactNode;
}) {
  const inside = (
    <>
      <h1>{title}</h1>
      {buttons.map((b) => (
        <button key={b.id} className="menu-btn" tabIndex={onPick ? undefined : -1} onClick={onPick && (() => onPick(b.id))}>{b.label}</button>
      ))}
      {children}
    </>
  );
  const className = `main-menu menu-${hud.menuLayout}`;
  const style = background ? { backgroundImage: `url("${background}")` } : undefined;
  return onPick ? <GameScreen label={title || label || ''} className={className} style={style}>{inside}</GameScreen>
    : <div className={`player-screen ${className}`} style={style}>{inside}</div>;
}

const KEYS: [key: UiKey | { plain: string }, what: UiKey][] = [
  ['keysAdvance', 'keysAdvanceWhat'],
  ['keysMove', 'keysMoveWhat'],
  ['keysPick', 'keysPickWhat'],
  ['keysBack', 'rewindLabel'],
  [{ plain: 'A' }, 'keysAutoWhat'],
  [{ plain: 'S' }, 'skipLabel'],
  [{ plain: 'L' }, 'history'],
  [{ plain: 'H' }, 'keysHideWhat'],
  [{ plain: 'Tab' }, 'keysTabWhat'],
  [{ plain: 'Esc' }, 'keysEscWhat'],
  [{ plain: 'F1' }, 'keysHelpWhat'],
];
export function KeysHelp({ t, onBack }: { t: UiText; onBack: () => void }) {
  return (
    <GameScreen label={t('gameKeys')} className="game-keys">
      <h2>{t('gameKeys')}</h2>
      <dl>{KEYS.map(([k, what]) => <div key={what}><dt><kbd>{typeof k === 'string' ? t(k) : k.plain}</kbd></dt><dd>{t(what)}</dd></div>)}</dl>
      <button className="menu-btn" onClick={onBack}>{t('back')}</button>
    </GameScreen>
  );
}

/** botoes de idioma: no menu principal e nas configuracoes. Cada idioma aparece com o proprio nome */
export function LanguagePicker({ options, current, label, onPick }: { options: { id: string; name: string }[]; current: string; label: string; onPick: (id: string) => void }) {
  if (options.length < 2) return null;
  return (
    <div className="language-picker" role="group" aria-label={label}>
      {options.map((l) => (
        <button key={l.id} lang={l.id} aria-pressed={l.id === current} className={l.id === current ? 'on' : ''} onClick={() => onPick(l.id)}>{l.name}</button>
      ))}
    </div>
  );
}
