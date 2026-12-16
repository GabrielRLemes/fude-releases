// Idiomas do jogo: em qual o autor escreve, quais existem e quais o jogador já pode escolher.

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { TrashIcon } from '@phosphor-icons/react';
import { useModal } from '../layout/uiStore';
import { plural } from '../panels/PathPanel';
import { useEditor } from '../store';
import { addLanguage, codeOf, COMMON, editBase, editLanguage, nameOf, removeLanguage } from './lang';

export function LanguagesDialog({ onClose }: { onClose: () => void }) {
  const languages = useEditor((s) => s.project?.languages);
  const [code, setCode] = useState('');
  const [other, setOther] = useState(false);
  const add = useRef<HTMLSelectElement>(null);
  useModal(true, onClose);
  useEffect(() => add.current?.focus(), []);
  const base = languages?.base ?? 'pt-BR';
  const list = languages?.list ?? [];
  const used = new Set([base, ...list.map((l) => l.id)]);
  const free = COMMON.filter(([id]) => !used.has(id));
  const typed = codeOf(code);
  const addTyped = () => {
    if (!typed || used.has(typed)) return;
    addLanguage(typed, nameOf(typed));
    setCode('');
    setOther(false);
  };

  // no body: dentro do painel, uma janela flutuante ficaria por cima
  return createPortal(
    <div className="dialog-backdrop">
      <div className="dialog languages-dialog" role="dialog" aria-modal="true" aria-label="Idiomas do jogo">
        <p><b>Idiomas do jogo</b>{'\n'}O jogador escolhe o idioma no menu e nas Configurações. Texto sem tradução aparece no original.</p>
        <div className="lang-rows">
          <div className="lang-row">
            <select aria-label="Idioma em que você escreve" value={base} onChange={(e) => editBase({ base: e.target.value, baseName: nameOf(e.target.value) })}>
              {[...new Set([base, ...COMMON.map(([id]) => id).filter((id) => !list.some((l) => l.id === id))])].map((id) => <option key={id} value={id}>{nameOf(id)}</option>)}
            </select>
            <input aria-label="Nome no jogo" value={languages?.baseName ?? nameOf(base)} onChange={(e) => editBase({ baseName: e.target.value })} />
            <small className="muted">original</small>
          </div>
          {list.map((l) => (
            <div key={l.id} className="lang-row">
              <code>{l.id}</code>
              <input aria-label={`Nome de ${l.id} no jogo`} value={l.name} onChange={(e) => editLanguage(l.id, { name: e.target.value })} />
              <label className="inline" title="Desligue enquanto a tradução não estiver pronta">
                <input type="checkbox" checked={!l.hidden} onChange={(e) => editLanguage(l.id, { hidden: e.target.checked ? undefined : true })} /> no jogo
              </label>
              <button className="icon" aria-label={`Apagar ${l.name}`} title="Apagar este idioma" onClick={() => {
                const n = Object.keys(l.texts).length;
                removeLanguage(l.id);
                useEditor.getState().setStatus(`${l.name} apagado${n ? ` com ${plural(n, 'tradução', 'traduções')}` : ''}. Ctrl+Z desfaz.`);
              }}><TrashIcon /></button>
            </div>
          ))}
        </div>
        <div className="lang-add">
          <select ref={add} aria-label="Adicionar idioma" value="" onChange={(e) => (e.target.value === '?' ? setOther(true) : addLanguage(e.target.value, nameOf(e.target.value)))}>
            <option value="" disabled>Adicionar idioma…</option>
            {free.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            <option value="?">Outro, pelo código…</option>
          </select>
          {other && <>
            <input autoFocus placeholder="ex.: sv, ca, es-MX" aria-label="Código do idioma" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addTyped()} />
            <button disabled={!typed || used.has(typed)} onClick={addTyped}>{typed && !used.has(typed) ? `Adicionar ${nameOf(typed)}` : typed ? 'Já existe' : 'Adicionar'}</button>
          </>}
        </div>
        <div className="dialog-actions"><button className="primary" onClick={onClose}>Pronto</button></div>
      </div>
    </div>,
    document.body,
  );
}
