// Finais (etapa 16): quais finais o jogador alcanca, por qual caminho, e onde trava o que nao tem caminho.
// Tambem abre a trilha de uma partida. So simula: nao mexe em saves nem no projeto.

import { CaretDownIcon, CaretRightIcon, ColumnsIcon, FolderOpenIcon, GraphIcon, MagnifyingGlassIcon, PlayIcon, StopIcon, XIcon } from '@phosphor-icons/react';
import { useRef, useState } from 'react';
import { findNode } from '../../core/graph';
import { followRoute, gameStart, parseRouteFile, type Blocked, type EndingResult, type Exploration } from '../../core/routes';
import { refKey, type Project } from '../../core/types';
import { closeTrail, compareWith, endingSource, MAX_OPENED, sides, useCompare, useOpened, type Opened, type Source } from '../compareStore';
import { notify } from '../dialogs';
import { FudeEmpty } from '../fude';
import { searchMore, startSearch, stopSearch, useRouteSearch } from '../routeSearch';
import { broken, exitName, nodeName, pickName, showRoute } from '../routeShow';
import { useEditor } from '../store';
import { OP, plural, say } from './PathPanel';

const MAX_FILE = 1_000_000;

/** primeiro clique = rota A, segundo = rota B */
function CompareButton({ source, disabled }: { source: Source; disabled: boolean }) {
  const { a, b } = sides(useCompare(), useEditor((s) => s.project));
  const side = a?.key === source.key ? 'A' : b?.key === source.key ? 'B' : null;
  const waiting = a && !b;
  return (
    <button className={side ? 'on' : ''} aria-pressed={!!side} disabled={disabled} onClick={() => compareWith(source)}
      title={waiting ? (side ? 'Desistir desta rota' : `Comparar com "${a.name}"`) : 'Comparar com outra rota: escolha esta e depois a outra'}>
      <ColumnsIcon /> {side ? `Rota ${side}` : waiting ? 'Comparar com A' : 'Comparar'}
    </button>
  );
}

function Why({ project, at }: { project: Project; at: Blocked }) {
  const select = useEditor((s) => s.select);
  const need = at.cond?.clauses.filter((c) => !c.ok) ?? [];
  return (
    <button className="path-go" title="Ir ao node" onClick={() => select(at.ref, true)}>
      <span>
        Trava em <b>{nodeName(project, at.ref)}</b>, saída "{exitName(project, at.ref, at.exit)}"
        {(need.length ? need : at.cond?.clauses ?? []).map((c, i) => {
          const seen = at.seen.find((s) => s.name === c.name);
          return <span key={i} className="path-clause no"><br />{c.name} {OP[c.op] ?? c.op} {say(c.want)}{seen && <b> ({seenText(seen)})</b>}</span>;
        })}
      </span>
    </button>
  );
}
/** o core guarda ate 8 valores distintos: a lista cheia pode estar incompleta */
const SAMPLE = 8;
function seenText(s: Blocked['seen'][number]): string {
  if (s.min !== undefined && s.max !== undefined) return s.min === s.max ? `só vi ${s.min}` : `vi de ${s.min} a ${s.max}`;
  if (s.values.length >= SAMPLE) return `vi, por exemplo, ${s.values.slice(0, 4).map(say).join(', ')}`;
  return s.values.length ? `só vi ${s.values.map(say).join(', ')}` : 'nunca chega aqui';
}

const STATUS = { found: 'ok', none: 'no', unknown: 'off' } as const;

function Ending({ project, end, stale, over }: { project: Project; end: EndingResult; stale: boolean; over: boolean }) {
  const select = useEditor((s) => s.select);
  const [open, setOpen] = useState(end.status === 'none');
  const { route, blocked = [] } = end;
  const picks = route?.picks ?? [];
  const more = end.status === 'found' ? picks.length > 0 : blocked.length > 0;
  return (
    <div className={`ending ${STATUS[end.status]}`}>
      <div className="ending-head">
        <button className="icon" aria-expanded={open && more} aria-label="Detalhes" disabled={!more} onClick={() => setOpen(!open)}>{open && more ? <CaretDownIcon /> : <CaretRightIcon />}</button>
        <button className="path-go" title="Ir ao node" disabled={!findNode(project, end.ref)} onClick={() => select(end.ref, true)}>
          <span><b>{end.name || 'Final sem nome'}</b> <i>{
            end.status === 'found' ? (picks.length ? plural(picks.length, 'escolha', 'escolhas') : 'sem escolhas')
            : end.status === 'none' ? (blocked.length ? 'sem caminho' : 'sem caminho: está solto da história') : over ? 'ainda não achei' : 'procurando…'}</i></span>
        </button>
        {route && (
          <button disabled={stale} title="Levar a prévia até este final por este caminho" onClick={() => {
            const result = followRoute(project, route, end.ref);
            showRoute(project, route, result, result.ok ? `Caminho até "${end.name}".` : 'O caminho não chegou ao final.');
          }}><PlayIcon weight="fill" /> Ver na prévia</button>
        )}
        {route && <CompareButton disabled={stale} source={endingSource(end)} />}
      </div>
      {open && more && (end.status === 'found'
        ? <ol className="ending-picks">{picks.map((p, i) => <li key={i}><button className="path-go" title="Ir à escolha" onClick={() => select(p.ref, true)}><span>{pickName(project, p)}</span></button></li>)}</ol>
        : <div className="ending-why">{blocked.map((b) => <Why key={refKey(b.ref) + b.exit} project={project} at={b} />)}</div>)}
    </div>
  );
}

function TrailCard({ project, trail, old }: { project: Project; trail: Opened; old: boolean }) {
  const put = (next: Opened) => useOpened.setState((s) => ({ list: s.list.map((t) => (t.key === trail.key ? next : t)) }));
  const { name, route, at, result } = trail;
  return (
    <div className={`path-verdict ${result.ok ? 'ok' : 'warn'} ending-file`}>
      <b>{name} · {plural(route.picks.length, 'escolha', 'escolhas')}</b>
      <span>{old ? 'O projeto mudou depois que abri esta trilha.' : result.ok ? 'Todas as escolhas ainda valem.' : broken(project, route, result)}</span>
      <div className="ending-file-go">
        {old
          ? <button onClick={() => put({ ...trail, result: followRoute(project, route, at ?? undefined), editVersion: useEditor.getState().editVersion })}>Conferir de novo</button>
          : <button onClick={() => showRoute(project, route, result, result.ok ? 'Onde a partida estava.' : 'A trilha valeu até aqui.')}><PlayIcon weight="fill" /> Ver na prévia</button>}
        <CompareButton disabled={false} source={trail} />
        <button className="icon" title="Fechar a trilha" aria-label="Fechar a trilha" onClick={() => closeTrail(trail.key)}><XIcon /></button>
      </div>
    </div>
  );
}

function summary(r: Exploration): string {
  const found = r.endings.filter((e) => e.status === 'found').length;
  const count = `${found} de ${plural(r.endings.length, 'final', 'finais')} com caminho`;
  const tail = {
    running: 'Procurando…',
    done: 'Busca completa.',
    limit: 'Parei no limite: ainda pode haver caminho para os outros.',
    stopped: 'Busca interrompida: ainda pode haver caminho para os outros.',
  }[r.status];
  return `${count}. ${tail}`;
}

export function EndingsPanel() {
  const project = useEditor((s) => s.project);
  const editVersion = useEditor((s) => s.editVersion);
  const search = useRouteSearch();
  const opened = useOpened((s) => s.list);
  const file = useRef<HTMLInputElement>(null);
  if (!project) return null;
  const mine = search.projectId === project.meta.projectId;
  const result = mine ? search.result : null;
  const running = mine && search.running;
  const stale = mine && search.editVersion !== editVersion;
  const trails = opened.filter((t) => t.projectId === project.meta.projectId);

  const openFiles = async (files: File[]) => {
    for (const f of files) {
      if (f.size > MAX_FILE) { await notify(`"${f.name}" é grande demais para ser uma trilha.`); continue; }
      const r = parseRouteFile(await f.text().catch(() => ''));
      const { project: now, editVersion: version } = useEditor.getState();
      if (!now) return;
      if (!r.ok) { await notify(`Não deu para abrir "${f.name}": ${r.error}`); continue; }
      if (r.value.projectId !== now.meta.projectId) { await notify(`"${f.name}" é de outro projeto. Abra o projeto dela primeiro.`); continue; }
      const { route, at } = r.value;
      const list = useOpened.getState().list.filter((t) => t.projectId === now.meta.projectId);
      // o mesmo caminho aberto de novo nao ocupa outra vaga
      const same = JSON.stringify([f.name, route, at]);
      const old = list.find((t) => JSON.stringify([t.name, t.route, t.at]) === same);
      if (!old && list.length >= MAX_OPENED) return void notify(`Dá para deixar ${MAX_OPENED} trilhas abertas. Feche uma para abrir "${f.name}".`);
      const result = followRoute(now, route, at ?? undefined);
      const trail: Opened = { key: old?.key ?? `file:${crypto.randomUUID()}`, name: f.name, route, at, result, projectId: now.meta.projectId, editVersion: version };
      useOpened.setState({ list: old ? list.map((t) => (t === old ? trail : t)) : [...list, trail] });
      showRoute(now, route, result, result.ok ? 'Onde a partida estava.' : 'A trilha valeu até aqui.');
    }
  };

  return (
    <div className="panel endings-panel">
      <div className="endings-bar">
        {running
          ? <button onClick={stopSearch}><StopIcon weight="fill" /> Parar</button>
          : <button className={result && !stale ? '' : 'primary'} onClick={startSearch}><MagnifyingGlassIcon /> {result ? 'Procurar de novo' : 'Procurar finais'}</button>}
        {!running && !stale && result && (result.status === 'limit' || result.status === 'stopped') && <button onClick={searchMore}>Procurar mais</button>}
        <button className={search.onGraph ? 'on' : ''} aria-pressed={search.onGraph} disabled={!result}
          title="Apaga no grafo os nodes e as saídas por onde a busca não passou. Não muda o projeto"
          onClick={() => useRouteSearch.setState({ onGraph: !search.onGraph })}><GraphIcon /> Mostrar no grafo</button>
        <button title={`Abrir arquivos .fudetrilha salvos no jogo e ver onde a partida estava (até ${MAX_OPENED})`} onClick={() => file.current?.click()}><FolderOpenIcon /> Abrir trilha</button>
        <input ref={file} type="file" multiple hidden accept=".fudetrilha" onChange={(e) => { void openFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
      </div>
      {trails.map((t) => <TrailCard key={t.key} project={project} trail={t} old={t.editVersion !== editVersion} />)}
      {!mine || (!result && !running) ? (
        !trails.length && <FudeEmpty kind="vazio-previa" compact>
          <b>{gameStart(project) ? 'A quais finais dá para chegar?' : 'Não achei o começo do jogo'}</b>
          <span>{gameStart(project) ? 'Testo as escolhas desde o começo do jogo e mostro o caminho de cada final.' : 'Ligue um Novo jogo a um node Início, ou crie um capítulo com Início.'}</span>
        </FudeEmpty>
      ) : (
        <>
          {stale && <div className="endings-stale">O projeto mudou: este resultado é de antes. Procure de novo.</div>}
          {result && <div className="endings-sum" role="status">{summary(result)} <i>{result.steps.toLocaleString('pt-BR')} passos</i></div>}
          {result && !result.endings.length && <div className="endings-sum">A história não tem nenhum node Fim.</div>}
          <div className={stale ? 'endings-old' : ''}>
            {result?.endings.map((e) => <Ending key={`${refKey(e.ref)}${e.status}`} project={project} end={e} stale={stale} over={!running} />)}
          </div>
        </>
      )}
    </div>
  );
}
