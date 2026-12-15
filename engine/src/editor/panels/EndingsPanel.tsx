// Finais (etapa 16): quais finais o jogador alcanca, por qual caminho, e onde trava o que nao tem caminho.
// Tambem abre a trilha de uma partida. So simula: nao mexe em saves nem no projeto.

import { CaretDownIcon, CaretRightIcon, FolderOpenIcon, GraphIcon, MagnifyingGlassIcon, PlayIcon, StopIcon, XIcon } from '@phosphor-icons/react';
import { useRef, useState } from 'react';
import { create } from 'zustand';
import { getDef } from '../../core/catalog';
import { findNode } from '../../core/graph';
import { followRoute, gameStart, parseRouteFile, type Blocked, type EndingResult, type Exploration, type FollowResult, type Route, type RoutePick } from '../../core/routes';
import { stripMarkup } from '../../core/text/markup';
import { refKey, type GraphRef, type Project } from '../../core/types';
import { usePreviewSession } from '../../preview/previewSession';
import { summarize } from '../Canvas';
import { notify } from '../dialogs';
import { FudeEmpty } from '../fude';
import { reveal } from '../layout/reveal';
import { searchMore, startSearch, stopSearch, useRouteSearch } from '../routeSearch';
import { useEditor } from '../store';
import { OP, plural, say } from './PathPanel';

const MAX_FILE = 1_000_000;

/** trilha aberta: fica na sessao, o painel pode ser trocado de lugar */
interface Opened { name: string; route: Route; at: GraphRef | null; result: FollowResult; projectId: string; editVersion: number }
const useOpened = create<{ opened: Opened | null }>(() => ({ opened: null }));

const nodeName = (project: Project, ref: GraphRef) => {
  const node = findNode(project, ref)?.node;
  if (!node) return 'node apagado';
  const about = summarize(project, node);
  return `${getDef(node.type)?.label ?? node.type}${about ? `: ${about}` : ''}`;
};
const exitName = (project: Project, ref: GraphRef, exit: string) => {
  const node = findNode(project, ref)?.node;
  return stripMarkup(String((node && getDef(node.type)?.outputs(node.data).find((s) => s.id === exit)?.label) || exit));
};
const pickName = (project: Project, p: RoutePick) => exitName(project, p.ref, `out:${p.optionId}`);

/** leva a previa ao fim do caminho exato */
function showRoute(project: Project, route: Route, result: FollowResult, message: string) {
  const { editVersion, select } = useEditor.getState();
  // previa que nunca abriu ainda nao tem sessao deste projeto, e comecar uma apagaria o pedido
  const session = usePreviewSession.getState();
  if (session.projectId !== project.meta.projectId) session.reset(project.meta.projectId);
  reveal('preview', 'rightTop');
  if (result.at && findNode(project, result.at)) select(result.at, true);
  session.set({ travel: { result, start: route.start, message, playing: false, projectId: project.meta.projectId, editVersion } });
}

function broken(project: Project, route: Route, r: FollowResult): string {
  const n = (r.brokenAt ?? 0) + 1;
  if (r.why === 'start') return 'O começo desta trilha não existe mais no projeto.';
  const pick = route.picks[n - 1];
  if (!pick) return r.why === 'node' || r.why === 'stuck' ? 'As escolhas valem, mas a história não chega mais ao ponto onde a partida estava.' : 'As escolhas valem, mas a história deu voltas demais depois delas.';
  const which = `Escolha ${n} de ${route.picks.length}`;
  switch (r.why) {
    case 'node': return `${which}: a história não chega mais a ela. O node foi apagado ou o caminho mudou.`;
    case 'option': return `${which}: esta opção não existe mais.`;
    case 'hidden': return `${which}: a opção "${pickName(project, pick)}" agora fica escondida.`;
    case 'limit': return `${which}: a história deu voltas demais e parei de seguir.`;
    default: return `${which}: a história para antes de chegar lá.`;
  }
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
      </div>
      {open && more && (end.status === 'found'
        ? <ol className="ending-picks">{picks.map((p, i) => <li key={i}><button className="path-go" title="Ir à escolha" onClick={() => select(p.ref, true)}><span>{pickName(project, p)}</span></button></li>)}</ol>
        : <div className="ending-why">{blocked.map((b) => <Why key={refKey(b.ref) + b.exit} project={project} at={b} />)}</div>)}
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
  const opened = useOpened((s) => s.opened);
  const file = useRef<HTMLInputElement>(null);
  if (!project) return null;
  const mine = search.projectId === project.meta.projectId;
  const result = mine ? search.result : null;
  const running = mine && search.running;
  const stale = mine && search.editVersion !== editVersion;
  const trail = opened?.projectId === project.meta.projectId ? opened : null;
  const trailOld = !!trail && trail.editVersion !== editVersion;

  const follow = (name: string, route: Route, at: GraphRef | null) => {
    const now = useEditor.getState();
    const r = followRoute(now.project!, route, at ?? undefined);
    useOpened.setState({ opened: { name, route, at, result: r, projectId: now.project!.meta.projectId, editVersion: now.editVersion } });
    return r;
  };
  const openFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > MAX_FILE) return void notify('Este arquivo é grande demais para ser uma trilha.');
    const r = parseRouteFile(await f.text().catch(() => ''));
    const now = useEditor.getState().project;
    if (!now) return;
    if (!r.ok) return void notify(`Não deu para abrir a trilha: ${r.error}`);
    if (r.value.projectId !== now.meta.projectId) return void notify('Esta trilha é de outro projeto. Abra o projeto dela primeiro.');
    const res = follow(f.name, r.value.route, r.value.at);
    showRoute(now, r.value.route, res, res.ok ? 'Onde a partida estava.' : 'A trilha valeu até aqui.');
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
        <button title="Abrir um arquivo .fudetrilha salvo no jogo e ver onde a partida estava" onClick={() => file.current?.click()}><FolderOpenIcon /> Abrir trilha</button>
        <input ref={file} type="file" hidden accept=".fudetrilha" onChange={(e) => { void openFile(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      {trail && (
        <div className={`path-verdict ${trail.result.ok ? 'ok' : 'warn'} ending-file`}>
          <b>{trail.name} · {plural(trail.route.picks.length, 'escolha', 'escolhas')}</b>
          <span>{trailOld ? 'O projeto mudou depois que abri esta trilha.' : trail.result.ok ? 'Todas as escolhas ainda valem.' : broken(project, trail.route, trail.result)}</span>
          <div className="ending-file-go">
            {trailOld
              ? <button onClick={() => follow(trail.name, trail.route, trail.at)}>Conferir de novo</button>
              : <button onClick={() => showRoute(project, trail.route, trail.result, trail.result.ok ? 'Onde a partida estava.' : 'A trilha valeu até aqui.')}><PlayIcon weight="fill" /> Ver na prévia</button>}
            <button className="icon" title="Fechar a trilha" aria-label="Fechar a trilha" onClick={() => useOpened.setState({ opened: null })}><XIcon /></button>
          </div>
        </div>
      )}
      {!mine || (!result && !running) ? (
        !trail && <FudeEmpty kind="vazio-previa" compact>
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
