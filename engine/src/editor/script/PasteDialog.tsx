// Colar roteiro (etapa 17): confere as falas antes de criar os nodes. Confirmar e um passo de desfazer so.

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { newId } from '../../core/ids';
import { draftText, MAX_DRAFT, parseScript } from '../../core/script';
import { MAX_TEXT } from '../../core/text/markup';
import type { Character, GraphRef } from '../../core/types';
import { useModal } from '../layout/uiStore';
import { useEditor } from '../store';
import { plural } from '../panels/PathPanel';
import type { Spot } from './place';

const COLORS = ['#ff9fb2', '#8ecbff', '#ffd479', '#a6e3a1', '#cba6f7', '#f5a97f', '#7fdbca', '#f2a6e0'];
/** a lista mostra so o comeco; o resto entra do mesmo jeito */
const SHOWN = 200;

/** "O vento soprou: frio" tem cara de frase; nome costuma ter ate duas palavras */
const looksLikeText = (name: string) => name.trim().split(/\s+/).length > 2;

export interface PasteAt extends Spot {
  text: string;
  /** fala vazia onde o autor colou: a primeira fala entra nela */
  into?: GraphRef;
}

export function PasteDialog({ at, onClose }: { at: PasteAt; onClose: (last?: GraphRef) => void }) {
  const project = useEditor((s) => s.project)!;
  const [text, setText] = useState(at.text);
  /** o autor decidiu: este nome desconhecido e narracao (true) ou personagem novo (false) */
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const box = useRef<HTMLTextAreaElement>(null);
  const ok = useRef<HTMLButtonElement>(null);
  useModal(true, () => onClose());
  useEffect(() => (at.text ? ok : box).current?.focus(), [at.text]);
  const { lines, cut } = useMemo(() => parseScript(project, text), [project, text]);
  const names = useMemo(() => [...new Set(lines.flatMap((l) => (l.speaker.kind === 'new' ? [l.speaker.name] : [])))], [lines]);
  const narration = useMemo(() => new Set(names.filter((n) => chosen[n] ?? looksLikeText(n))), [names, chosen]);
  const created = names.filter((n) => !narration.has(n));
  const nameOf = (l: (typeof lines)[number]) =>
    l.speaker.kind === 'known' ? (project.characters.find((c) => c.id === (l.speaker as { id: string }).id)?.name ?? '?')
    : l.speaker.kind === 'new' && !narration.has(l.speaker.name) ? l.speaker.name : '';
  const draftOf = (l: (typeof lines)[number]) => draftText(l, l.speaker.kind === 'new' && narration.has(l.speaker.name));
  const textOf = (l: (typeof lines)[number]) => draftOf(l).text;
  const long = lines.filter((l) => draftOf(l).long).length;

  const confirm = () => {
    const ids = new Map<string, string>();
    const people = created.map((name, i): Character => {
      const ex = newId('expr');
      const id = newId('char');
      ids.set(name, id);
      return { id, name, color: COLORS[(project.characters.length + i) % COLORS.length]!, expressions: [{ id: ex, name: 'normal', assetId: null }], defaultExpressionId: ex };
    });
    const said = lines.map((l) => ({
      speakerId: l.speaker.kind === 'known' ? l.speaker.id : l.speaker.kind === 'new' ? (ids.get(l.speaker.name) ?? null) : null,
      text: textOf(l),
    }));
    const ed = useEditor.getState();
    const made = ed.transaction('Colar roteiro', () => {
      const [first, ...rest] = said;
      if (!at.into) return ed.insertLines(at.after, at.handle, said, people);
      // a pessoa nova precisa existir antes de alguma fala apontar para ela
      const refs = ed.insertLines(at.into, 'out', rest, people);
      if (!rest.length) people.forEach(ed.upsertCharacter);
      ed.updateNodeData(at.into, { ...first });
      return [at.into, ...refs];
    });
    ed.setStatus(`${plural(said.length, 'fala colada', 'falas coladas')}.`);
    onClose(made.at(-1));
  };

  // no body: dentro do painel, uma janela flutuante ficaria por cima
  return createPortal(
    <div className="dialog-backdrop">
      <div className="dialog paste-script" role="dialog" aria-modal="true" aria-label="Colar roteiro">
        <p><b>Colar roteiro</b>{'\n'}Uma fala por linha, no formato <code>Nome: texto</code>. Linha sem nome é narração. Linha recuada continua a fala de cima.</p>
        <textarea ref={box} value={text} spellCheck={false} rows={at.text ? 4 : 8} placeholder={'Aiko: Você veio mesmo!\nO vento levou o resto da frase.\nBia: Claro que vim.'} onChange={(e) => setText(e.target.value)} />
        {names.length > 0 && (
          <div className="paste-names">
            {names.map((n) => (
              <label key={n}>
                <b>{n}</b>
                <select value={narration.has(n) ? 'narr' : 'new'} onChange={(e) => setChosen((c) => ({ ...c, [n]: e.target.value === 'narr' }))}>
                  <option value="new">Criar personagem</option>
                  <option value="narr">É narração</option>
                </select>
              </label>
            ))}
          </div>
        )}
        {lines.length > 0 && (
          <div className="paste-lines">
            {lines.slice(0, SHOWN).map((l, i) => <div key={i} className="script-line"><span className={`who ${nameOf(l) ? '' : 'narr'}`}>{nameOf(l) || 'Narrador'}</span><span className="what raw">{textOf(l)}</span></div>)}
            {lines.length > SHOWN && <div className="muted">… e mais {plural(lines.length - SHOWN, 'fala', 'falas')}</div>}
          </div>
        )}
        {long > 0 && <p className="warn">{plural(long, 'fala passa', 'falas passam')} de {MAX_TEXT.toLocaleString('pt-BR')} letras e {long === 1 ? 'foi cortada' : 'foram cortadas'}.</p>}
        {cut > 0 && <p className="warn">Só cabem {MAX_DRAFT} falas por vez: {plural(cut, 'fica', 'ficam')} de fora.</p>}
        <div className="dialog-actions">
          <button onClick={() => onClose()}>Cancelar</button>
          <button ref={ok} className="primary" disabled={!lines.length} onClick={confirm}>
            {lines.length ? `Criar ${plural(lines.length, 'fala', 'falas')}${created.length ? ` e ${plural(created.length, 'personagem', 'personagens')}` : ''}` : 'Criar falas'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
