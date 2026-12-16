// Conferência antes de importar uma tabela CSV: nada entra no projeto sem passar por aqui.

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { importEntries, planImport, type ImportRow } from '../../core/i18n/csv';
import type { Language } from '../../core/types';
import { useModal } from '../layout/uiStore';
import { plural } from '../panels/PathPanel';
import { useEditor } from '../store';
import { setTexts } from './lang';
import { problemText } from './words';

const SHOWN = 100;
type GroupId = 'new' | 'change' | 'stale' | 'problem';
const GROUPS: { id: GroupId; label: string; hint: string }[] = [
  { id: 'new', label: 'Novas', hint: 'Textos que ainda não tinham tradução' },
  { id: 'change', label: 'Mudam', hint: 'Trocam a tradução que está no projeto' },
  { id: 'stale', label: 'De um original antigo', hint: 'O original mudou depois que a tabela saiu. Entram marcadas para revisar' },
  { id: 'problem', label: 'Com aviso', hint: 'Falta ou sobra uma {variável} ou marca. Marque só as que você conferiu' },
];
const groupOf = (r: ImportRow): GroupId | null => (r.kind === 'same' ? null : r.problems.length ? 'problem' : r.kind);

export function CsvDialog({ lang, name, text, onClose }: { lang: Language; name: string; text: string; onClose: () => void }) {
  const project = useEditor((s) => s.project)!;
  const plan = useMemo(() => planImport(project, lang.id, text), [project, lang.id, text]);
  const groups = useMemo(() => {
    const all: Record<GroupId, ImportRow[]> = { new: [], change: [], stale: [], problem: [] };
    for (const r of plan.rows) { const g = groupOf(r); if (g) all[g].push(r); }
    return all;
  }, [plan]);
  const [chosen, setChosen] = useState(() => new Set(plan.rows.filter((r) => { const g = groupOf(r); return g && g !== 'problem'; }).map((r) => r.id)));
  const [more, setMore] = useState<Partial<Record<GroupId | 'no', number>>>({});
  const until = (id: GroupId | 'no') => more[id] ?? SHOWN;
  const moreButton = (id: GroupId | 'no', total: number) => total > until(id) && (
    <button className="cmp-run" onClick={() => setMore({ ...more, [id]: until(id) + SHOWN * 3 })}>Mostrar mais ({total - until(id)})</button>
  );
  const ok = useRef<HTMLButtonElement>(null);
  useModal(true, onClose);
  useEffect(() => ok.current?.focus(), []);
  const toggle = (ids: string[], on: boolean) => setChosen((c) => {
    const next = new Set(c);
    for (const id of ids) if (on) next.add(id); else next.delete(id);
    return next;
  });
  const same = plan.rows.filter((r) => r.kind === 'same').length;
  const rest = [same && plural(same, 'igual ao projeto', 'iguais ao projeto'), plan.empty && plural(plan.empty, 'sem tradução', 'sem tradução')].filter(Boolean).join(' · ');

  const confirm = () => {
    setTexts(lang.id, importEntries(plan, chosen), `Importar ${lang.name}`);
    useEditor.getState().setStatus(`${plural(chosen.size, 'tradução importada', 'traduções importadas')}.`);
    onClose();
  };

  // no body: dentro do painel, uma janela flutuante ficaria por cima
  return createPortal(
    <div className="dialog-backdrop">
      <div className="dialog csv-dialog" role="dialog" aria-modal="true" aria-label="Importar tradução">
        <p><b>Importar em {lang.name}</b>{'\n'}{name}</p>
        {plan.error && <p className="warn">{plan.error}</p>}
        {plan.otherLang && <p className="warn">Esta tabela diz ser de “{plan.otherLang}”, e você está em “{lang.id}”. Confira antes de importar.</p>}
        <div className="csv-groups">
          {GROUPS.map(({ id, label, hint }) => {
            const rows = groups[id];
            if (!rows.length) return null;
            const on = rows.filter((r) => chosen.has(r.id)).length;
            return (
              <details key={id} open={id !== 'new'}>
                <summary>
                  <input type="checkbox" aria-label={`Importar: ${label}`} checked={on === rows.length} ref={(el) => { if (el) el.indeterminate = on > 0 && on < rows.length; }}
                    onChange={(e) => toggle(rows.map((r) => r.id), e.target.checked)} />
                  <b>{label}</b> {on === rows.length ? rows.length : `${on} de ${rows.length}`} <small className="muted">{hint}</small>
                </summary>
                {rows.slice(0, until(id)).map((r) => (
                  <label key={r.id} className="csv-row">
                    <input type="checkbox" checked={chosen.has(r.id)} onChange={(e) => toggle([r.id], e.target.checked)} />
                    <span>
                      <span className="csv-from">{r.from}</span>
                      {r.before !== undefined && r.before !== r.text && <del>{r.before}</del>}
                      <ins>{r.text}</ins>
                      {r.problems.map((p, i) => <em key={i} className="warn">{problemText(p)}</em>)}
                    </span>
                  </label>
                ))}
                {moreButton(id, rows.length)}
              </details>
            );
          })}
          {plan.rejected.length > 0 && (
            <details>
              <summary><b className="warn">Recusadas</b> {plan.rejected.length} <small className="muted">Não entram</small></summary>
              {plan.rejected.slice(0, until('no')).map((r, i) => <div key={i} className="csv-row">Linha {r.line}: {r.why} <code>{r.id}</code></div>)}
              {moreButton('no', plan.rejected.length)}
            </details>
          )}
        </div>
        {rest && <small className="muted">{rest}.</small>}
        <div className="dialog-actions">
          <button onClick={onClose}>Cancelar</button>
          <button ref={ok} className="primary" disabled={!chosen.size} onClick={confirm}>{chosen.size ? `Importar ${plural(chosen.size, 'tradução', 'traduções')}` : 'Nada a importar'}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
