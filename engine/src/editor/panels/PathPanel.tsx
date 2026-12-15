// Caminho (etapa 15): como a previa chegou ao quadro que mostra. Le a trilha da sessao da previa; nao simula nada.

import { CaretDownIcon, CaretRightIcon } from '@phosphor-icons/react';
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getDef } from '../../core/catalog';
import { findNode } from '../../core/graph';
import { stripMarkup } from '../../core/text/markup';
import type { TrailStep } from '../../core/trail';
import { refKey, type Project, type VarValue } from '../../core/types';
import { usePreviewSession, type Trail } from '../../preview/previewSession';
import { summarize } from '../Canvas';
import { FudeEmpty } from '../fude';
import { NODE_ICON } from '../icons';
import { useEditor } from '../store';

export const OP: Record<string, string> = { is: 'é', isNot: 'não é', '==': '=', '!=': '≠', '<=': '≤', '>=': '≥', contains: 'contém' };
export const say = (v: VarValue) => (typeof v === 'boolean' ? (v ? 'verdadeiro' : 'falso') : v === '' ? '(vazio)' : String(v));

/** passos que viram linha propria; os outros se juntam ("5 falas, 2 ações") */
const own = (s: TrailStep) => !!(s.choice || s.cond || s.cases || s.changes?.length || s.jumpTo);

type Row = { kind: 'scene' | 'step'; at: number; step: TrailStep } | { kind: 'group'; at: number; steps: TrailStep[] };

export function rowsOf(steps: TrailStep[]): Row[] {
  const rows: Row[] = [];
  steps.forEach((step, at) => {
    if (step.type === 'scene') return rows.push({ kind: 'scene', at, step });
    if (own(step)) return rows.push({ kind: 'step', at, step });
    const last = rows.at(-1);
    if (last?.kind === 'group') last.steps.push(step);
    else rows.push({ kind: 'group', at, steps: [step] });
  });
  return rows;
}

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
function groupLabel(steps: TrailStep[]): string {
  const lines = steps.filter((s) => s.type === 'dialogue').length;
  const other = steps.length - lines;
  return [lines && plural(lines, 'fala', 'falas'), other && plural(other, 'ação', 'ações')].filter(Boolean).join(', ');
}

/** "confiança ≥ 2 (valia 1)": a conta como aconteceu, com o valor daquela hora */
function Cond({ cond }: { cond: NonNullable<TrailStep['cond']> }) {
  if (!cond.clauses.length) return <span className="path-clause ok">sempre</span>;
  return <>{cond.clauses.map((c, i) => (
    <span key={i}>
      {i > 0 && <i>{cond.mode === 'all' ? ' e ' : ' ou '}</i>}
      <span className={`path-clause ${c.ok ? 'ok' : 'no'}`}>{c.name} {OP[c.op] ?? c.op} {say(c.want)} <b>(valia {say(c.have)})</b></span>
    </span>
  ))}</>;
}
const condText = (c: NonNullable<TrailStep['cond']>) =>
  c.clauses.map((x) => `${x.name} ${OP[x.op] ?? x.op} ${say(x.want)} (valia ${say(x.have)})`).join(c.mode === 'all' ? ' e ' : ' ou ');

function verdict(project: Project, trail: Trail): { tone: 'ok' | 'warn' | 'off'; title: string; hint?: string } {
  const node = findNode(project, trail.target)?.node;
  const about = node && summarize(project, node);
  const name = !node ? 'um node apagado' : node.type === 'dialogue' ? `"${about}"` : `"${getDef(node.type)?.label ?? node.type}${about ? `: ${about}` : ''}"`;
  const alone = {
    missing: { tone: 'warn', title: 'O node não existe mais.' },
    noStart: { tone: 'warn', title: 'Este capítulo não tem node Início.', hint: 'Sem ele, a prévia mostra o node sozinho.' },
    unreachable: { tone: 'warn', title: `Nenhum caminho chega a ${name}.`, hint: 'Procurei em todas as opções a partir do Início, com as variáveis no valor inicial. Confira os fios e as condições.' },
    budget: { tone: 'off', title: `Parei de procurar antes de chegar a ${name}.`, hint: 'A história tem passos demais para esta busca. Pode existir um caminho: toque a cena a partir de um ponto mais próximo.' },
    depth: { tone: 'off', title: `Parei de procurar antes de chegar a ${name}.`, hint: 'O caminho é longo demais para esta busca. Pode existir: toque a cena a partir de um ponto mais próximo.' },
  } as const;
  if (trail.from === 'play') {
    const start = trail.why && ({
      missing: 'Começou num node que não existe mais.',
      noStart: 'O capítulo não tem node Início.',
      unreachable: 'Começou numa cena sem caminho desde o Início.',
      budget: 'Parei de procurar o caminho até a cena onde o play começou: pode existir um.',
      depth: 'Parei de procurar o caminho até a cena onde o play começou: pode existir um.',
    } as const)[trail.why];
    return { tone: 'ok', title: 'Caminho do play na prévia', hint: start ? `${start} As variáveis partiram do valor inicial.` : 'Clique em outra opção para seguir por ela.' };
  }
  if (trail.from === 'isolated') return trail.why ? alone[trail.why] : { tone: 'warn', title: 'Mostrando o node sozinho.' };
  if (trail.from === 'route') return { tone: 'ok', title: `Caminho até ${name}, desde o começo do jogo`, ...(trail.steps.some((s) => s.choice) && { hint: 'Clique em outra opção para seguir por ela.' }) };
  return { tone: 'ok', title: `Como cheguei a ${name}`, ...(trail.steps.some((s) => s.choice) && { hint: 'Clique em outra opção para refazer o caminho dali.' }) };
}

export function PathPanel() {
  const project = useEditor((s) => s.project);
  const selected = useEditor((s) => s.selected);
  const select = useEditor((s) => s.select);
  const editVersion = useEditor((s) => s.editVersion);
  const last = usePreviewSession((s) => s.trail);
  const trail = last && last.projectId === project?.meta.projectId ? last : null;
  /** o projeto mudou e a previa ainda nao refez (ou esta fechada) */
  const stale = !!trail && trail.editVersion !== editVersion;
  const rows = useMemo(() => rowsOf(trail?.steps ?? []), [trail]);
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const box = useRef<HTMLDivElement>(null);
  /** a troca saiu daqui: a lista fica onde o autor clicou */
  const keep = useRef(false);
  useLayoutEffect(() => {
    if (!keep.current) (box.current?.querySelector('.path-step.on') ?? box.current?.lastElementChild)?.scrollIntoView({ block: 'nearest' });
    keep.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trail]);
  if (!project) return null;
  if (!trail) {
    return (
      <FudeEmpty kind="vazio-previa">
        <b>Nenhum caminho para mostrar</b>
        <span>Com a Prévia aberta, selecione um node. Aqui aparece como a história chega até ele.</span>
      </FudeEmpty>
    );
  }
  const on = selected ? refKey(selected) : '';
  const labelOf = (s: TrailStep) => {
    const node = findNode(project, s.ref)?.node;
    return node?.type === 'dialogue' ? summarize(project, node) : `${getDef(s.type)?.label ?? s.type}${node && summarize(project, node) ? `: ${summarize(project, node)}` : ''}`;
  };
  const line = (s: TrailStep, key: number, body: ReactNode, extra?: ReactNode) => {
    const Icon = NODE_ICON[s.type];
    return (
      <div key={key} className={`path-step ${refKey(s.ref) === on ? 'on' : ''}`}>
        <button className="path-go" title="Ir ao node" onClick={() => select(s.ref, true)}>{Icon && <Icon />}<span>{body}</span></button>
        {extra}
      </div>
    );
  };
  const { tone, title, hint } = verdict(project, trail);
  return (
    <div className={`panel path-panel ${stale ? 'stale' : ''}`} ref={box}>
      {stale && <div className="path-stale">O projeto mudou. Com a Prévia aberta, selecione um node para atualizar.</div>}
      <div className={`path-verdict ${tone}`}><b>{title}</b>{hint && <span>{hint}</span>}</div>
      {rows.map((r) => {
        if (r.kind === 'scene') return <button key={r.at} className="path-scene" title="Ir à cena" onClick={() => select(r.step.ref, true)}>{summarize(project, findNode(project, r.step.ref)?.node ?? { id: '', type: 'scene', data: {}, position: { x: 0, y: 0 } }) || 'Cena'}</button>;
        if (r.kind === 'group') {
          if (r.steps.length === 1) return line(r.steps[0]!, r.at, labelOf(r.steps[0]!));
          const shown = open.has(r.at);
          return (
            <div key={r.at}>
              <button className="path-group" aria-expanded={shown} onClick={() => setOpen((o) => { const n = new Set(o); if (!n.delete(r.at)) n.add(r.at); return n; })}>
                {shown ? <CaretDownIcon /> : <CaretRightIcon />} {groupLabel(r.steps)}
              </button>
              {shown && r.steps.map((s, i) => line(s, i, labelOf(s)))}
            </div>
          );
        }
        const s = r.step;
        if (s.choice) {
          const c = s.choice;
          return line(s, r.at, <>Escolha{s.exit === 'fallback' ? <i> (nenhuma opção visível: passou direto)</i> : c.visit > 1 && <i> (visita {c.visit})</i>}</>, (
            <div className="sb-options" role="radiogroup" aria-label="Opção seguida">
              {c.options.map((o) => (
                <button key={o.id} role="radio" aria-checked={o.id === c.chosen} className={o.id === c.chosen ? 'on' : ''}
                  disabled={!o.visible || stale}
                  title={o.visible ? 'Seguir por esta opção na prévia (não muda o jogo)' : `Escondida. Só aparece com ${o.cond ? condText(o.cond) : 'outra condição'}`}
                  onClick={() => {
                    if (o.id === c.chosen) return;
                    keep.current = true;
                    usePreviewSession.getState().set({ redo: { trail, step: r.at, optionId: o.id } });
                  }}>
                  {stripMarkup(o.text) || 'Opção'}
                </button>
              ))}
            </div>
          ));
        }
        if (s.cond) return line(s, r.at, <>Condição: <Cond cond={s.cond} /> → <b>{s.cond.ok ? 'sim' : 'não'}</b></>);
        if (s.cases) return line(s, r.at, <>Casos: {s.cases.name} = <b>{say(s.cases.have)}</b>{s.cases.hit === null && <i> (nenhum caso: saída padrão)</i>}</>);
        if (s.changes?.length) return line(s, r.at, s.changes.map((c) => <span key={c.varId}>{c.name}: {say(c.from)} → <b>{say(c.to)}</b> </span>));
        return line(s, r.at, labelOf(s));
      })}
    </div>
  );
}
