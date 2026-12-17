import type { Project, TextEntry } from '../types';
import { MAX_TEXT } from '../text/markup';
import { checkTranslation, unitRows, type TextProblem, type TransUnit } from './units';

export interface ImportRow {
  line: number;
  id: string;
  unit: TransUnit;
  before?: string;
  text: string;
  from: string;
  kind: 'new' | 'change' | 'same' | 'stale';
  problems: TextProblem[];
}
export interface ImportPlan {
  rows: ImportRow[];
  rejected: { line: number; id: string; why: string }[];
  empty: number;
  otherLang?: string;
  error?: string;
}

// Escapa também o apóstrofo de escape (inclusive quando já há vários).
const dangerous = /^'*[=+\-@\t\r\n]/;
const unescapeCell = (s: string) => s.startsWith("'") && dangerous.test(s) ? s.slice(1) : s;

export function exportCsv(project: Project, langId: string, opts: { only?: 'all' | 'todo'; sep?: ',' | ';' } = {}): string {
  const sep = opts.sep ?? ',';
  const cell = (s: string) => {
    if (dangerous.test(s)) s = "'" + s;
    return s.includes(sep) || /["\r\n\t]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
  };
  const lines = [['id', 'original', 'translation [' + langId + ']', 'chapter', 'speaker', 'field', 'current original', 'translation to review']];
  const names = new Map(project.characters.map(c => [c.id, c.name]));
  const chapters = new Map(project.graphs.map(g => [g.id, g.name]));
  for (const { unit, entry, status } of unitRows(project, langId)) {
    if (opts.only === 'todo' && status === 'ok') continue;
    lines.push([unit.id, entry?.from ?? unit.text, entry?.text ?? '',
      chapters.get(unit.ref?.graphId ?? '') ?? '', names.get(unit.speakerId ?? '') ?? '', unit.field, ...(status === 'stale' ? [unit.text, entry!.text] : ['', ''])]);
  }
  return '\ufeff' + lines.map(row => row.map(cell).join(sep)).join('\r\n') + '\r\n';
}

export function decodeCsv(bytes: Uint8Array): string {
  if (bytes[0] === 255 && bytes[1] === 254) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 254 && bytes[1] === 255) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function parse(input: string) {
  const rows: { line: number; cells: string[] }[] = [];
  let line = 1, start = 1, field = '', quoted = false, closed = false, sep = '';
  let cells: string[] = [];
  const finish = () => {
    cells.push(unescapeCell(field));
    field = '';
    closed = false;
  };
  for (let i = 0; i <= input.length; i++) {
    const ch = input[i] ?? '\n';
    const newline = ch === '\r' || ch === '\n';
    const crlf = ch === '\r' && input[i + 1] === '\n';
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') { field += '"'; i++; }
        else { quoted = false; closed = true; }
      } else {
        field += ch;
        if (newline && !crlf) line++;
      }
      continue;
    }
    if (!sep && ',;\t'.includes(ch)) sep = ch;
    if (newline) {
      finish();
      if (cells.some(Boolean)) rows.push({ line: start, cells });
      cells = [];
      if (crlf) i++;
      start = ++line;
    } else if (ch === sep) finish();
    else if (closed || (ch === '"' && field)) throw new Error('Aspas inválidas na linha ' + line + '.');
    else if (ch === '"') quoted = true;
    else field += ch;
  }
  if (quoted) throw new Error('Aspas abertas na linha ' + start + '.');
  return rows;
}

export function planImport(project: Project, langId: string, text: string): ImportPlan {
  const plan: ImportPlan = { rows: [], rejected: [], empty: 0 };
  let records;
  try {
    records = parse(text.replace(/^\ufeff/, ''));
  } catch (error) {
    return { ...plan, error: (error as Error).message };
  }
  const header = records.shift()?.cells.map(s => s.trim()) ?? [];
  const idAt = header.indexOf('id'), sourceAt = header.indexOf('original');
  const nowAt = header.indexOf('current original'), wasAt = header.indexOf('translation to review');
  const target = /^translation \[([^\]]+)\]$/i;
  const textAt = header.findIndex(h => target.test(h));
  if (idAt < 0 || sourceAt < 0 || textAt < 0)
    return { ...plan, error: 'Cabeçalho inválido. Use o CSV exportado pelo painel de tradução.' };
  const lang = target.exec(header[textAt]!)![1]!;
  if (lang !== langId) plan.otherLang = lang;
  const units = new Map(unitRows(project, langId).map(row => [row.unit.id, row]));
  const counts = new Map<string, number>();
  for (const { cells } of records) {
    const id = cells[idAt] ?? '';
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  for (const { line, cells } of records) {
    const id = cells[idAt] ?? '';
    const row = units.get(id);
    const value = cells[textAt];
    // Tradução refeita diante do original atual, que a tabela mostrava ao lado, já não está para revisar.
    // "Refeita" se compara com o que saiu na tabela: o projeto pode ter mudado depois.
    const redone = nowAt >= 0 && wasAt >= 0 && !!cells[wasAt] && cells[nowAt] === row?.unit.text && value !== cells[wasAt];
    const from = redone ? cells[nowAt] : cells[sourceAt];
    if (!row || counts.get(id)! > 1 || from === undefined || value === undefined || cells.length > header.length) {
      const why = !row ? 'ID desconhecido' : counts.get(id)! > 1 ? 'ID repetido' : 'Número de colunas inválido';
      plan.rejected.push({ line, id, why });
      continue;
    }
    if (!value.trim()) { plan.empty++; continue; }
    if (value.length > MAX_TEXT) { plan.rejected.push({ line, id, why: `Tradução passa de ${MAX_TEXT.toLocaleString('pt-BR')} letras` }); continue; }
    const { unit, entry } = row;
    const kind = entry?.text === value && entry.from === from ? 'same'
      : from !== unit.text ? 'stale' : entry ? 'change' : 'new';
    plan.rows.push({ line, id, unit, before: entry?.text, text: value, from, kind,
      problems: checkTranslation(unit.text, value, unit.rich) });
  }
  return plan;
}

export function importEntries(plan: ImportPlan, ids: ReadonlySet<string>): Record<string, TextEntry> {
  return Object.fromEntries(plan.rows.filter(row => ids.has(row.id)).map(({ id, text, from }) => [id, { text, from }]));
}
