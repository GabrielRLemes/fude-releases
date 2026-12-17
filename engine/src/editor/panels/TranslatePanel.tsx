// Painel Tradução (etapa 22): original e tradução lado a lado, na ordem do roteiro.
// A linha aberta leva a Prévia ao quadro dela, já no idioma que se está escrevendo.

import { memo, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { CheckIcon, DotsThreeIcon, TranslateIcon } from '@phosphor-icons/react';
import { decodeCsv, exportCsv } from '../../core/i18n/csv';
import { suggestions, unitRows, type UnitRow } from '../../core/i18n/units';
import { MAX_TEXT } from '../../core/text/markup';
import { refKey, type Language, type Project } from '../../core/types';
import { notify } from '../dialogs';
import { FudeEmpty } from '../fude';
import { Menu } from '../layout/Menu';
import { fold } from '../nodeHelp';
import { useEditor } from '../store';
import { CsvDialog } from '../translate/CsvDialog';
import { setTexts, useLang } from '../translate/lang';
import { LanguagesDialog } from '../translate/LanguagesDialog';
import { problemText, whoOf } from '../translate/words';
import { plural } from './PathPanel';

const FILTERS = [['all', 'Tudo'], ['missing', 'Falta'], ['stale', 'Revisar'], ['problem', 'Com aviso']] as const;
type Filter = (typeof FILTERS)[number][0];
const matches = (r: UnitRow, f: Filter) => f === 'all' || (f === 'problem' ? r.problems.length > 0 : r.status === f);
const PAGE = 300;
const MAX_CSV = 20_000_000;

const shownText = (r: UnitRow) => r.entry?.text ?? r.unit.builtin ?? '';
const sectionOf = (project: Project, r: UnitRow) => {
  if (r.unit.group === 'ui') return 'Interface do jogo';
  if (!r.unit.ref) return 'Nomes e descrições';
  const graph = project.graphs.find((g) => g.id === r.unit.ref!.graphId);
  return graph?.kind === 'system' ? 'Menu do jogo' : graph?.name ?? '';
};

export function TranslatePanel() {
  const project = useEditor((s) => s.project);
  const [langs, setLangs] = useState(false);
  const panel = useLang((s) => s.panel);
  const list = project?.languages?.list ?? [];
  const lang = list.find((l) => l.id === panel) ?? list[0];
  if (!project) return null;
  return (
    <div className="translate">
      {lang ? <Table key={lang.id} project={project} lang={lang} list={list} onLangs={() => setLangs(true)} /> : (
        <FudeEmpty kind="vazio-falas">
          <b>O jogo em outro idioma</b>
          <span>Escolha um idioma e traduza ao lado do original. Os menus do jogo já vêm prontos em inglês e espanhol.</span>
          <button className="primary" onClick={() => setLangs(true)}><TranslateIcon /> Adicionar idioma</button>
        </FudeEmpty>
      )}
      {langs && <LanguagesDialog onClose={() => setLangs(false)} />}
    </div>
  );
}

function Table({ project, lang, list, onLangs }: { project: Project; lang: Language; list: Language[]; onLangs: () => void }) {
  const [filter, setFilterOnly] = useState<Filter>('all');
  const [q, setQOnly] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  /** linha que o Tab alcança; as setas levam às outras */
  const [at, setAt] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [csv, setCsv] = useState<{ name: string; text: string } | null>(null);
  /** linhas resolvidas continuam na lista ate trocar o filtro: senao a lista foge debaixo do cursor */
  const kept = useRef(new Set<string>());
  const file = useRef<HTMLInputElement>(null);
  const selected = useEditor((s) => s.selected);
  const rows = useMemo(() => unitRows(project, lang.id), [project, lang.id]);
  const known = useMemo(() => suggestions(project, lang.id), [project, lang.id]);
  const count = useMemo(() => ({
    all: rows.length,
    missing: rows.filter((r) => r.status === 'missing').length,
    stale: rows.filter((r) => r.status === 'stale').length,
    problem: rows.filter((r) => r.problems.length).length,
  }), [rows]);
  const ql = fold(q.trim());
  const shown = rows.filter((r) => (matches(r, filter) && (!ql || fold(`${whoOf(project, r.unit)} ${r.unit.text} ${shownText(r)}`).includes(ql))) || kept.current.has(r.unit.id));
  const stop = shown.slice(0, limit).some((r) => r.unit.id === at) ? at : shown[0]?.unit.id;
  const again = () => { kept.current.clear(); setLimit(PAGE); setOpen(null); };
  const setFilter = (f: Filter) => { again(); setFilterOnly(f); };
  const done = rows.length - count.missing;
  const same = rows.filter((r) => r.status === 'missing' && known.has(r.unit.text));

  const go = (r: UnitRow | undefined) => {
    if (!r) return setOpen(null);
    kept.current.add(r.unit.id);
    setOpen(r.unit.id);
    useLang.setState({ preview: lang.id, panel: lang.id });
    const { selected: at, select } = useEditor.getState();
    if (r.unit.ref && !(at && refKey(at) === refKey(r.unit.ref))) select(r.unit.ref, true);
  };
  const live = useRef({ shown, go });
  live.current = { shown, go };
  const act = useMemo(() => ({
    open: (id: string) => live.current.go(live.current.shown.find((r) => r.unit.id === id)),
    close: () => setOpen(null),
    focus: (id: string) => setAt(id),
    move(id: string, dir: 1 | -1) {
      const { shown, go } = live.current;
      const at = shown.findIndex((r) => r.unit.id === id) + dir;
      if (!shown[at]) return false;
      setLimit((l) => Math.max(l, at + 20));
      go(shown[at]);
      return true;
    },
    write: (r: UnitRow, text: string) => setTexts(lang.id, { [r.unit.id]: { text, from: r.unit.text } }, 'Traduzir', `tr:${lang.id}:${r.unit.id}`),
    history: (redo: boolean) => { const ed = useEditor.getState(); if (redo) ed.redo(); else ed.undo(); },
  }), [lang.id]);

  const save = (only: 'all' | 'todo') => {
    const url = URL.createObjectURL(new Blob([exportCsv(project, lang.id, { only, sep: ';' })], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.meta.title.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'jogo'} - ${lang.id}.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  const read = async (f: File) => {
    if (f.size > MAX_CSV) return notify(`"${f.name}" é grande demais para ser uma tabela de tradução.`);
    const bytes = await f.arrayBuffer().catch(() => null);
    if (bytes) setCsv({ name: f.name, text: decodeCsv(new Uint8Array(bytes)) });
    else await notify(`Não deu para ler "${f.name}".`);
  };
  let section = '';

  return (
    <>
      <div className="tr-top">
        <select aria-label="Idioma" value={lang.id} onChange={(e) => useLang.setState({ panel: e.target.value, preview: e.target.value })}>
          {list.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <progress max={rows.length || 1} value={done} title={`${done} de ${rows.length} textos`} aria-label="Textos traduzidos" />
        <span className="tr-done" role="status">{rows.length ? Math.floor((done / rows.length) * 100) : 100}%</span>
        <input className="search" placeholder="Buscar…" aria-label="Buscar nos textos" value={q} onChange={(e) => { again(); setQOnly(e.target.value); }} />
        <Menu align="right" label={<DotsThreeIcon size={18} weight="bold" />} title="Tabela CSV e idiomas" items={() => [
          { label: 'Exportar tabela CSV', title: 'Uma planilha com todos os textos, para outra pessoa traduzir. Abre no Excel e no Google Planilhas', onClick: () => save('all') },
          { label: 'Exportar só o que falta', title: 'Só o que está sem tradução ou para revisar', disabled: !count.missing && !count.stale, onClick: () => save('todo') },
          { label: 'Importar tabela CSV…', title: 'Mostra o que vai mudar antes de gravar', onClick: () => file.current?.click() },
          { sep: true },
          { label: 'Idiomas do jogo…', onClick: onLangs },
        ]} />
        <input ref={file} type="file" hidden accept=".csv,.tsv,.txt" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void read(f); }} />
      </div>
      <div className="tr-filters" role="group" aria-label="Mostrar">
        {FILTERS.map(([id, label]) => (
          <button key={id} className={`chip ${filter === id ? 'on' : ''}`} aria-pressed={filter === id} disabled={id !== 'all' && filter !== id && !count[id]} onClick={() => setFilter(id)}>{label} {count[id]}</button>
        ))}
        {same.length > 0 && (
          <button className="link" title="O mesmo original já foi traduzido em outro lugar (cópias, frases repetidas)"
            onClick={() => setTexts(lang.id, Object.fromEntries(same.map((r) => [r.unit.id, { text: known.get(r.unit.text)!, from: r.unit.text }])), 'Repetir traduções iguais')}>
            Preencher {plural(same.length, 'igual', 'iguais')}
          </button>
        )}
      </div>
      <div className="tr-list">
        {!shown.length && (
          <FudeEmpty kind={q ? 'busca-vazia' : 'ok-problemas'} compact>
            <b>{q ? 'Nada encontrado' : filter === 'all' ? 'Nenhum texto para traduzir' : 'Nada pendente aqui'}</b>
          </FudeEmpty>
        )}
        {shown.slice(0, limit).map((r, i) => {
          const title = sectionOf(project, r);
          const head = title !== section ? (section = title) : null;
          return (
            <div key={r.unit.id}>
              {head !== null && <div className="script-scene">§ {head}</div>}
              <Row row={r} who={whoOf(project, r.unit)} on={!!selected && !!r.unit.ref && refKey(selected) === refKey(r.unit.ref)} open={open === r.unit.id} stop={stop === r.unit.id} lang={lang.id} act={act}
                known={r.status === 'missing' ? known.get(r.unit.text) : undefined}
                around={open === r.unit.id ? neighbors(project, rows, r, shown[i - 1], shown[i + 1]) : null} />
            </div>
          );
        })}
        {shown.length > limit && <button className="cmp-run" onClick={() => setLimit(limit + PAGE)}>Mostrar mais ({shown.length - limit})</button>}
      </div>
      {csv && <CsvDialog lang={lang} name={csv.name} text={csv.text} onClose={() => setCsv(null)} />}
    </>
  );
}

interface Around { before?: string; after?: string }
/** falas vizinhas que o filtro escondeu: sem elas não dá para saber do que se fala */
function neighbors(project: Project, rows: UnitRow[], row: UnitRow, up?: UnitRow, down?: UnitRow): Around {
  if (!row.unit.ref) return {};
  const at = rows.indexOf(row);
  const line = (r: UnitRow | undefined, visible: UnitRow | undefined) =>
    (r?.unit.ref && r !== visible && r.unit.ref.graphId === row.unit.ref!.graphId ? `${whoOf(project, r.unit)}: ${shownText(r) || r.unit.text}` : undefined);
  return { before: line(rows[at - 1], up), after: line(rows[at + 1], down) };
}

interface Act {
  open(id: string): void;
  close(): void;
  focus(id: string): void;
  move(id: string, dir: 1 | -1): boolean;
  write(r: UnitRow, text: string): void;
  history(redo: boolean): void;
}
interface RowProps { row: UnitRow; who: string; on: boolean; open: boolean; stop: boolean; lang: string; known?: string; around: Around | null; act: Act }

const sameRow = (a: UnitRow, b: UnitRow) => a === b || (a.unit.id === b.unit.id && a.unit.text === b.unit.text && a.unit.builtin === b.unit.builtin && a.entry === b.entry && a.status === b.status);
/** as linhas sao refeitas a cada letra; so desenha a que mudou */
const Row = memo(function Row({ row, who, on, open, stop, lang, known, around, act }: RowProps) {
  const { unit, entry, status, problems } = row;
  const text = shownText(row);
  const ta = useRef<HTMLTextAreaElement>(null);
  const line = useRef<HTMLDivElement>(null);
  /** fechou pelo teclado: o foco fica na linha, nao se perde com o campo */
  const back = useRef(false);
  /** original que o tradutor viu: some da entrada ao reescrever, mas continua a vista enquanto a linha esta aberta */
  const [old, setOld] = useState<string | null>(null);
  useLayoutEffect(() => {
    setOld(open && status === 'stale' ? entry!.from : null);
    if (!open) {
      if (back.current) line.current!.focus();
      back.current = false;
      return;
    }
    const el = ta.current!;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
    el.scrollIntoView({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (ctrl && !e.altKey && (k === 'z' || k === 'y')) {
      e.preventDefault();
      act.history(k === 'y' || e.shiftKey);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      back.current = true;
      act.close();
    } else if (e.key === 'Enter' && !e.shiftKey && !ctrl) {
      e.preventDefault();
      if (!e.repeat && !act.move(unit.id, 1)) { back.current = true; act.close(); }
    } else if (ctrl && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      act.move(unit.id, e.key === 'ArrowDown' ? 1 : -1);
    }
  };

  /** linha fechada: setas andam, Enter abre */
  const rowKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (e.key === 'Enter' || e.key === ' ') act.open(unit.id);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const all = [...e.currentTarget.closest('.tr-list')!.querySelectorAll<HTMLElement>('.tr-row')];
      all[all.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div ref={line} className={`tr-row ${status} ${on ? 'on' : ''} ${open ? 'open' : ''}`} onKeyDown={rowKey} onFocus={() => act.focus(unit.id)}
      {...(!open && { role: 'button', tabIndex: stop ? 0 : -1, 'aria-label': `${who}: ${unit.text}. Tradução: ${text || 'falta'}${status === 'stale' ? '. O original mudou' : ''}` })} onClick={(e) => {
      if (open || (e.target as Element).closest('button')) return;
      if (window.getSelection()?.isCollapsed) act.open(unit.id); // selecionou para copiar
    }}>
      {around?.before && <div className="tr-near">{around.before}</div>}
      <span className={`who ${unit.speakerId === undefined ? 'narr' : ''}`} title={who}>{who}</span>
      <span className="tr-from">{unit.text}</span>
      <div className="tr-to">
        {open ? (
          <textarea ref={ta} rows={1} maxLength={MAX_TEXT} lang={lang} spellCheck={false} value={text} aria-label={`Tradução de: ${unit.text}`} placeholder={known ?? 'Escreva a tradução…'} onKeyDown={key} onChange={(e) => act.write(row, e.target.value)} />
        ) : <span className={`raw ${text ? '' : 'empty'} ${entry ? '' : 'ready'}`}>{text || 'falta'}</span>}
        {status === 'stale' && !open && <small className="warn">O original mudou.</small>}
        {open && old !== null && old !== unit.text && (
          <div className="tr-old">
            <small>O original era: <q>{old}</q></small>
            {status === 'stale' && <button onClick={() => act.write(row, text)}><CheckIcon /> A tradução ainda vale</button>}
          </div>
        )}
        {open && known && <button className="tr-known" title="O mesmo original já foi traduzido assim em outro lugar" onClick={() => act.write(row, known)}>Usar “{known}”</button>}
        {problems.map((p, i) => <small key={i} className="warn">{problemText(p)}</small>)}
      </div>
      {around?.after && <div className="tr-near">{around.after}</div>}
    </div>
  );
}, (a, b) => sameRow(a.row, b.row) && a.who === b.who && a.on === b.on && a.open === b.open && a.stop === b.stop && a.lang === b.lang && a.known === b.known && a.act === b.act
  && a.around?.before === b.around?.before && a.around?.after === b.around?.after);
