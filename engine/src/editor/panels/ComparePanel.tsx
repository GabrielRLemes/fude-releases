// Comparar (etapa 21): duas rotas lado a lado. Primeiro a resposta em frases, depois os quadros, com o que e igual recolhido.
// So simula: nada vai para o projeto, o save ou o perfil.

import { ArrowDownIcon, ArrowsLeftRightIcon, ArrowUpIcon, WarningIcon, XIcon } from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { routeUntil, type Aspect, type RouteShot, type RouteWalk, type Split } from '../../core/compare';
import { followRoute } from '../../core/routes';
import { stripMarkup } from '../../core/text/markup';
import type { TrailStep } from '../../core/trail';
import { refKey, type GraphRef, type Project } from '../../core/types';
import { useThumbUrl } from '../assetDisk';
import { itemsOf, type Item } from '../compareRows';
import { endingSource, previewSource, setSides, sides, useCompare, useOpened, type Compared, type Source } from '../compareStore';
import { notify } from '../dialogs';
import { FudeEmpty } from '../fude';
import { reveal } from '../layout/reveal';
import { useRouteSearch } from '../routeSearch';
import { broken, exitName, nodeName, showRoute } from '../routeShow';
import { useEditor } from '../store';
import { OP, plural, say } from './PathPanel';
import { KIND_ICON, KIND_LABEL, Thumb } from './StoryboardPanel';

const ASPECT: Record<Aspect, string> = {
  text: 'texto', options: 'opções', texts: 'textos na tela', background: 'fundo', actors: 'personagens', sound: 'música', mood: 'clima e luz', camera: 'câmera', vars: 'variáveis',
};
const FILTERS: { id: string; label: string; of: Aspect[] }[] = [
  { id: 'text', label: 'Texto', of: ['text', 'options', 'texts'] },
  { id: 'background', label: 'Fundo', of: ['background'] },
  { id: 'actors', label: 'Personagens', of: ['actors'] },
  { id: 'sound', label: 'Música', of: ['sound'] },
  { id: 'mood', label: 'Clima e câmera', of: ['mood', 'camera'] },
  { id: 'vars', label: 'Variáveis', of: ['vars'] },
];
const names = (list: Aspect[]) => list.map((x) => ASPECT[x]).join(', ');
/** linhas montadas de uma vez; o resto entra no "Mostrar mais" */
const PAGE = 200;
/** separacoes contadas em frase; as outras ficam na lista */
const SPLITS = 3;
/** quadros de um lado so que aparecem antes do "mais N" */
const HEAD = 4;

function caption(walk: RouteWalk, shot: RouteShot): { who: ReactNode; text: string } {
  const b = shot.frame.blocker;
  const label = <>{KIND_ICON[shot.kind]} {KIND_LABEL[shot.kind]}</>;
  if (b?.kind === 'dialogue') return { who: b.speakerName ?? 'Narrador', text: stripMarkup(b.text) };
  if (b?.kind === 'choice') {
    const chosen = walk.trail[shot.trailAt - 1]?.choice?.chosen;
    const option = b.options.find((o) => o.id === chosen);
    return { who: label, text: option ? `Toma "${stripMarkup(option.text)}"` : plural(b.options.length, 'opção', 'opções') };
  }
  if ((b?.kind === 'wait' || b?.kind === 'end') && b.card) return { who: b.kind === 'end' ? <>{KIND_ICON.end} Final</> : 'Cartão', text: stripMarkup([b.card.kicker, b.card.title, b.card.subtitle, b.card.text].filter(Boolean).join(' · ')) };
  if (b?.kind === 'wait') return { who: label, text: `${b.seconds} s` };
  if (b?.kind === 'end') return { who: <>{KIND_ICON.end} Final</>, text: b.endingName };
  return { who: label, text: b?.kind === 'error' ? b.message : '' };
}

/** o que decidiu, com a conta daquela hora */
function took(project: Project, split: Split, exit: string | null, step: TrailStep | undefined): string {
  if (exit === null) return 'para aqui';
  if (step?.choice) return exit === 'fallback' ? 'passa direto, sem opção visível' : `escolhe "${exitName(project, split.at, exit)}"`;
  const why = step?.cond
    ? step.cond.clauses.map((c) => `${c.name} ${OP[c.op] ?? c.op} ${say(c.want)}, valia ${say(c.have)}`).join(step.cond.mode === 'all' ? ' e ' : ' ou ')
    : step?.cases ? `${step.cases.name} valia ${say(step.cases.have)}` : '';
  return `sai por "${exitName(project, split.at, exit)}"${why ? ` (${why})` : ''}`;
}

const sameRef = (a: GraphRef, b: GraphRef) => refKey(a) === refKey(b);

function Answer({ done, a, b }: { done: Compared; a: Source; b: Source }) {
  const { project, diff } = done;
  const { rows, splits, vars } = diff;
  const none = !done.a.shots.length || !done.b.shots.length;
  /** uma das rotas nao foi ate o fim: so da para falar do trecho lido */
  const part = !done.a.ok || !done.b.ok;
  const moved = !sameRef(a.route.start, b.route.start);
  const place = (ref: GraphRef) => project.graphs.find((g) => g.id === ref.graphId)?.name ?? 'capítulo apagado';
  const alone = (r: (typeof rows)[number]) => r.a === undefined || r.b === undefined;
  const equal = !none && !splits.length && rows.every((r) => !alone(r) && !r.now.length);
  const onlyA = rows.filter((r) => r.b === undefined).length;
  const onlyB = rows.filter((r) => r.a === undefined).length;
  const tail = rows.findIndex(alone);
  /** tudo que sobra vem depois do ultimo quadro comum */
  const stops = !part && !!onlyA !== !!onlyB && rows.slice(tail).every(alone);
  const ends = [['A', done.a, a], ['B', done.b, b]] as const;
  return (
    <div className="cmp-answer" role="status">
      {ends.map(([side, walk, s]) => !walk.ok && (
        <p key={side} className="cmp-warn"><WarningIcon /> Rota {side} {walk.shots.length ? `só vale até o quadro ${walk.shots.length}` : 'não vale desde o começo'}: {walk.limited ? 'é longa demais e parei aí.' : broken(project, s.route, walk)}</p>
      ))}
      {moved && !none && <p><b>Começam em lugares diferentes</b>: {a.route.start.graphId === b.route.start.graphId ? `dois Inícios de ${place(a.route.start)}` : `A em ${place(a.route.start)}, B em ${place(b.route.start)}`}.</p>}
      {none && <p><b>Não há o que comparar:</b> {ends.filter(([, w]) => !w.shots.length).map(([side]) => `a rota ${side}`).join(' e ')} não chega a mostrar nada.</p>}
      {equal && <p><b>{part ? 'Iguais até onde deu para comparar' : moved ? 'Mas mostram os mesmos quadros' : 'As duas rotas são iguais do começo ao fim'}</b>: {plural(rows.length, 'quadro', 'quadros')}.</p>}
      {splits.length > 1 && <p><b>Separam-se {splits.length} vezes.</b></p>}
      {splits.slice(0, SPLITS).map((s, i) => {
        const back = s.joins === undefined ? undefined : rows[s.joins]!;
        const next = splits[i + 1];
        const same = back && rows.slice(s.joins, next?.row).every((r) => !alone(r) && !r.now.length);
        return (
          <p key={i}>
            <b>{splits.length > 1 ? `${i + 1}.` : 'Separam-se em'} {nodeName(project, s.at)}.</b>
            <span className="cmp-side a">A {took(project, s, s.a, s.aStep)}</span>
            <span className="cmp-side b">B {took(project, s, s.b, s.bStep)}</span>
            {back
              ? <>Voltam a se juntar em <b>{nodeName(project, done.a.shots[back.a!]!.ref)}</b>. {back.now.length ? <>Ali ainda muda: <b>{names(back.now)}</b>.</> : same && (next ? 'Tudo igual até a próxima separação.' : part ? 'Dali em diante, igual até onde deu para comparar.' : 'Dali em diante, tudo igual.')}</>
              : part ? 'Não voltam a se juntar no trecho que deu para comparar.' : 'Não voltam a se juntar.'}
          </p>
        );
      })}
      {splits.length > SPLITS && <p>As outras {splits.length - SPLITS} estão na lista abaixo.</p>}
      {!none && !splits.length && !equal && (stops
        ? <p><b>A rota {onlyA ? 'B' : 'A'} para antes.</b> A rota {onlyA ? 'A' : 'B'} segue por mais {plural(onlyA || onlyB, 'quadro', 'quadros')}.</p>
        : onlyA || onlyB
          ? <p><b>{part ? 'No trecho que deu para comparar, há' : 'Há'} quadros que só uma tem:</b> {[onlyA && `${onlyA} só da A`, onlyB && `${onlyB} só da B`].filter(Boolean).join(', ')}.</p>
          : <p><b>Passam pelos mesmos nodes</b>, mas o que aparece muda.</p>)}
      {!none && vars.length > 0 && (
        <p>{part ? 'No último quadro de cada uma' : 'No fim'}: {vars.slice(0, 6).map((v, i) => <span key={v.varId}>{i > 0 && ' · '}{v.name} <b>{say(v.a)}</b> na A, <b>{say(v.b)}</b> na B</span>)}{vars.length > 6 && ` e mais ${vars.length - 6}`}</p>
      )}
    </div>
  );
}

function SourcePicker({ side, source, onPick }: { side: 'A' | 'B'; source: Source | null; onPick: (s: Source | null) => void }) {
  const project = useEditor((s) => s.project)!;
  const editVersion = useEditor((s) => s.editVersion);
  const search = useRouteSearch();
  const trails = useOpened((s) => s.list).filter((t) => t.projectId === project.meta.projectId);
  const fresh = search.projectId === project.meta.projectId && search.editVersion === editVersion;
  const ends = fresh ? (search.result?.endings ?? []).filter((e) => e.route).map(endingSource) : [];
  const all = [...ends, ...trails];
  const option = (s: Source) => <option key={s.key} value={s.key}>{s.name}</option>;
  return (
    <label className={`cmp-pick ${side.toLowerCase()}`}>
      <b>{side}</b>
      <select aria-label={`Rota ${side}`} value={source?.key ?? ''} onChange={(e) => {
        const key = e.target.value;
        if (key !== 'now') return onPick(all.find((s) => s.key === key) ?? null);
        const now = previewSource(project);
        if (now) onPick(now);
        else void notify('A prévia não está num caminho que começa no Início. Selecione um node com a Prévia aberta, ou toque a cena.');
      }}>
        <option value="">Escolha uma rota</option>
        {source && !all.some((s) => s.key === source.key) && option(source)}
        <option value="now">O que está na prévia agora</option>
        {ends.length > 0 && <optgroup label="Finais">{ends.map(option)}</optgroup>}
        {trails.length > 0 && <optgroup label="Trilhas abertas">{trails.map(option)}</optgroup>}
      </select>
    </label>
  );
}

export function ComparePanel() {
  const project = useEditor((s) => s.project);
  const editVersion = useEditor((s) => s.editVersion);
  const { a, b, done } = sides(useCompare(), project);
  if (!project) return null;
  const stale = !!done && done.editVersion !== editVersion;
  return (
    <div className="compare">
      <div className="cmp-top">
        <SourcePicker side="A" source={a} onPick={(s) => setSides(s, b)} />
        <button className="icon" title="Trocar A e B" aria-label="Trocar A e B" disabled={!a && !b} onClick={() => setSides(b, a)}><ArrowsLeftRightIcon /></button>
        <SourcePicker side="B" source={b} onPick={(s) => setSides(a, s)} />
        <button className="icon" title="Limpar" aria-label="Limpar a comparação" disabled={!a && !b} onClick={() => setSides(null, null)}><XIcon /></button>
      </div>
      {done && a && b ? <Result key={refKey(done.a.shots[0]?.ref ?? a.route.start) + a.key + b.key + done.editVersion} done={done} a={a} b={b} stale={stale} /> : (
        <FudeEmpty kind="vazio-previa" compact>
          <b>{a || b ? 'Falta a outra rota' : 'Compare duas rotas'}</b>
          <span>Mostro onde elas se separam, onde voltam a se juntar e o que fica diferente. Vale um final, uma trilha aberta ou o caminho que está na prévia.</span>
          <button onClick={() => reveal('endings', 'bottomA')}>Abrir Finais</button>
        </FudeEmpty>
      )}
    </div>
  );
}

function Result({ done, a, b, stale }: { done: Compared; a: Source; b: Source; stale: boolean }) {
  const { project, diff } = done;
  const live = useEditor((s) => s.project)!;
  const assetUrl = useThumbUrl(project, useEditor((s) => s.projectName), useEditor((s) => s.store));
  const [filter, setFilter] = useState<string | null>(null);
  /** quantos quadros cada trecho mostra alem do normal */
  const [extra, setExtra] = useState<Readonly<Record<string, number>>>({});
  const [limit, setLimit] = useState(PAGE);
  const [cur, setCur] = useState<string | null>(null);
  const [seen, setSeen] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const used = useMemo(() => new Set(diff.rows.flatMap((r) => r.starts)), [diff]);
  const filters = FILTERS.filter((f) => f.of.some((x) => used.has(x)));
  const items = useMemo(() => itemsOf(diff, FILTERS.find((f) => f.id === filter)?.of), [diff, filter]);
  const stops = useMemo(() => items.flatMap((x, i) => (x.stop ? [i] : [])), [items]);
  const at = stops.findIndex((i) => items[i]!.key === cur);
  useEffect(() => {
    if (cur) list.current?.querySelector(`[data-key="${cur}"]`)?.scrollIntoView({ block: 'start' });
  }, [cur]);

  const go = (step: 1 | -1) => {
    const to = stops[at < 0 ? (step > 0 ? 0 : stops.length - 1) : at + step];
    if (to === undefined) return;
    if (to >= limit) setLimit(to + PAGE);
    setCur(items[to]!.key);
  };
  const more = (key: string, left: number) => {
    const on = extra[key] ?? 0;
    const set = (n: number) => setExtra({ ...extra, [key]: n });
    return (left > 0 || on > 0) && (
      <div className="cmp-more">
        {left > 0 && <button className="cmp-run" onClick={() => set(on + PAGE)}>Mostrar mais {Math.min(PAGE, left)} de {left}</button>}
        {on > 0 && <button className="cmp-run" onClick={() => set(0)}>Recolher</button>}
      </div>
    );
  };

  const visit = (side: 'a' | 'b', i: number) => {
    const walk = done[side];
    const until = routeUntil(walk, side === 'a' ? a.route : b.route, i);
    const r = followRoute(live, until.route, until.target);
    setSeen(side + i);
    showRoute(live, until.route, r, r.ok ? `Rota ${side.toUpperCase()}, quadro ${i + 1}.` : 'A rota não chegou a este quadro.');
  };
  const cell = (side: 'a' | 'b', i: number | undefined, key?: number) => {
    if (i === undefined) return <div key={key} className="cmp-none" />;
    const shot = done[side].shots[i]!;
    const { who, text } = caption(done[side], shot);
    return (
      <button key={key} className={`cmp-cell ${side} ${seen === side + i ? 'on' : ''}`} disabled={stale} title={`Ver este quadro na prévia, pela rota ${side.toUpperCase()}`} onClick={() => visit(side, i)}>
        <Thumb release shot={shot} project={project} assetUrl={assetUrl} />
        <span className="cmp-cap"><span className="sb-who"><i>{i + 1}</i> <b>{who}</b></span>{text && <span className="sb-text">{text}</span>}</span>
      </button>
    );
  };
  const pair = (row: number) => <div key={row} className="cmp-pair">{cell('a', diff.rows[row]!.a)}{cell('b', diff.rows[row]!.b)}</div>;
  /** os valores de cada lado; sem isto "variaveis" nao diz nada */
  const varsAt = (row: number) => {
    const r = diff.rows[row]!;
    const [x, y] = [done.a.shots[r.a!]!.vars, done.b.shots[r.b!]!.vars];
    const list = project.variables.filter((v) => x[v.id] !== y[v.id]);
    return list.slice(0, 3).map((v) => `${v.name} ${say(x[v.id]!)} / ${say(y[v.id]!)}`).join(', ') + (list.length > 3 ? ` e mais ${list.length - 3}` : '');
  };

  const body = (x: Item) => {
    switch (x.kind) {
      case 'split': return (
        <div className="cmp-mark split">
          <b>Separam-se em {nodeName(project, x.split.at)}</b>
          <div className="cmp-pair"><span className="cmp-side a">A {took(project, x.split, x.split.a, x.split.aStep)}</span><span className="cmp-side b">B {took(project, x.split, x.split.b, x.split.bStep)}</span></div>
        </div>
      );
      case 'join': return <div className="cmp-mark"><b>Voltam a se juntar</b></div>;
      case 'row': return (
        <>
          {x.starts.length > 0 && <div className="cmp-mark change">Começa a mudar: <b>{names(x.starts)}</b>{x.starts.includes('vars') && ` (${varsAt(x.row)})`}</div>}
          {x.ends.length > 0 && <div className="cmp-mark">Volta a ser igual: <b>{names(x.ends)}</b></div>}
          {pair(x.row)}
        </>
      );
      case 'run': {
        const n = x.to - x.from + 1;
        const shown = Math.min(n, extra[x.key] ?? 0);
        const what = x.still.length ? `sem novidade (ainda muda: ${names(x.still)})` : x.hidden ? 'sem mudança neste filtro' : 'iguais';
        return (
          <>
            {shown
              ? <div className="cmp-mark">{n} quadros {what}</div>
              : <button className="cmp-run" aria-expanded={false} onClick={() => setExtra({ ...extra, [x.key]: PAGE })}>{n} quadros {what}</button>}
            {Array.from({ length: shown }, (_, i) => pair(x.from + i))}
            {shown > 0 && more(x.key, n - shown)}
          </>
        );
      }
      case 'apart': {
        const show = HEAD + (extra[x.key] ?? 0);
        return (
          <>
            <div className="cmp-pair apart">{(['a', 'b'] as const).map((side) => (
              <div key={side} className="cmp-col">
                {x[side].slice(0, show).map((i) => cell(side, i, i))}
                {!x[side].length && <div className="cmp-none">Nada só da rota {side.toUpperCase()} aqui</div>}
              </div>
            ))}</div>
            {more(x.key, Math.max(x.a.length, x.b.length) - show)}
          </>
        );
      }
    }
  };

  return (
    <>
      <div className="cmp-scroll" ref={list}>
        {stale && <div className="endings-stale cmp-stale">O projeto mudou: esta comparação é de antes. <button onClick={() => setSides(a, b)}>Comparar de novo</button></div>}
        <Answer done={done} a={a} b={b} />
        <div className="cmp-tools">
          <button className="icon" title="Diferença anterior" aria-label="Diferença anterior" disabled={!stops.length || at === 0} onClick={() => go(-1)}><ArrowUpIcon /></button>
          <button className="icon" title="Próxima diferença" aria-label="Próxima diferença" disabled={!stops.length || at === stops.length - 1} onClick={() => go(1)}><ArrowDownIcon /></button>
          <span className="cmp-count">{stops.length ? (at < 0 ? plural(stops.length, 'diferença', 'diferenças') : `${at + 1} de ${stops.length}`) : 'Nenhuma diferença'}</span>
          {filters.length > 1 && filters.map((f) => (
            <button key={f.id} className={`chip ${filter === f.id ? 'on' : ''}`} aria-pressed={filter === f.id} title="Mostrar só as mudanças deste tipo" onClick={() => { setFilter(filter === f.id ? null : f.id); setCur(null); setLimit(PAGE); }}>{f.label}</button>
          ))}
        </div>
        <div className={`cmp-list ${stale ? 'endings-old' : ''}`}>
          {items.slice(0, limit).map((x) => <div key={x.key} data-key={x.key} className={`cmp-item ${x.key === cur ? 'on' : ''}`}>{body(x)}</div>)}
          {items.length > limit && <button className="cmp-run" onClick={() => setLimit(limit + PAGE)}>Mostrar mais {Math.min(PAGE, items.length - limit)}</button>}
        </div>
      </div>
    </>
  );
}
