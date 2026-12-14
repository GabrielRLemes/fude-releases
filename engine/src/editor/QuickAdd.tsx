// Busca rapida: Espaco / Tab com o mouse no grafo abre "Adicionar node" no ponto do mouse; Ctrl+K abre a busca
// completa (adicionar + ir para um node do projeto + comandos). Fio solto no vazio abre so os nodes que ligam
// naquela ponta. Sem acento e sem caixa; setas + Enter; Esc fecha. Favoritos e recentes primeiro.
// O node entra no ponto do mouse ou no lugar livre mais perto (nao empilha).

import { LightningIcon, MagnifyingGlassIcon } from '@phosphor-icons/react';
import { useReactFlow } from '@xyflow/react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getDef, NODE_DEFS, type NodeDef } from '../core/catalog';
import type { GEdge, Project } from '../core/types';
import { summarize } from './Canvas';
import { commandList } from './commands';
import { candidateFor, type End } from './edit/compat';
import { FudeEmpty } from './fude';
import { centerWant, placeFree } from './graph/place';
import { NodeIcon } from './icons';
import { useUi, type QuickAddAt } from './layout/uiStore';
import { askConfirm } from './dialogs';
import { fold, helpOf, searchText } from './nodeHelp';
import { usePrefs } from './prefs';
import { activeGraph, useEditor } from './store';

const catClass = (d: NodeDef) => `cat-${fold(d.category).replace(/[^a-z]/g, '')}`;

/** ultimo ponto do mouse, para abrir a busca onde o usuario esta olhando */
const mouse = { x: 0, y: 0 };

export function QuickAddHost() {
  const at = useUi((s) => s.quickAdd);
  const open = useUi((s) => s.openQuickAdd);
  const playerOpen = useEditor((s) => s.playerOpen);

  useEffect(() => {
    const move = (e: MouseEvent) => {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
    };
    const key = (e: KeyboardEvent) => {
      if (useUi.getState().quickAdd || useUi.getState().modals > 0 || useEditor.getState().playerOpen || document.querySelector('.menu.open')) return;
      const t = e.target instanceof Element ? e.target : null;
      if (t && (t.closest('input, textarea, select, [contenteditable="true"]') || t.closest('.dialog-backdrop, .menu-pop'))) return;
      // Tab/Espaco num controle focado (botao, link, aba...) e navegacao pelo teclado: so Ctrl+K abre a busca
      const onControl = !!t?.closest('button, a[href], summary, [role="button"], [role="tab"], [role="menuitem"], [role="checkbox"]');
      const overCanvas = document.elementFromPoint(mouse.x, mouse.y)?.closest('.canvas');
      const ctrlK = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k';
      const plain = !onControl && !e.ctrlKey && !e.metaKey && !e.altKey && (e.code === 'Space' || e.key === 'Tab');
      if (ctrlK || (plain && overCanvas)) {
        e.preventDefault();
        e.stopPropagation(); // antes do React Flow tratar Espaco como "selecionar o focado"
        open(overCanvas ? { x: mouse.x, y: mouse.y } : null, ctrlK ? { full: true } : undefined);
      }
    };
    window.addEventListener('mousemove', move, { passive: true });
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('keydown', key, true);
    };
  }, [open]);

  if (!at || playerOpen) return null;
  return <QuickAdd at={at} />;
}

type Item = {
  key: string;
  group: 'add' | 'goto' | 'cmd';
  icon: ReactNode;
  label: string;
  /** texto miudo a direita (categoria, capitulo, atalho) */
  side?: string;
  tag?: 'fav' | 'recent' | null;
  cls?: string;
  disabled?: boolean;
  help?: string;
  run(): void;
};

const GROUP_LABEL = { add: 'Adicionar', goto: 'Ir para', cmd: 'Comandos' } as const;

/** fio que a nova ligacao substituiria nessa ponta (saida de fluxo; entrada de dados simples) */
function busyAt(project: Project, graphId: string, end: End): GEdge | null {
  const g = project.graphs.find((x) => x.id === graphId);
  const n = g?.nodes.find((x) => x.id === end.nodeId);
  const def = n && getDef(n.type);
  if (!g || !n || !def) return null;
  if (end.side === 'source') {
    const sock = def.outputs(n.data).find((x) => x.id === end.handleId);
    return sock?.kind === 'flow' ? (g.edges.find((e) => e.source === n.id && e.sourceHandle === end.handleId) ?? null) : null;
  }
  const sock = def.inputs(n.data).find((x) => x.id === end.handleId);
  return sock?.kind === 'data' && !sock.multi ? (g.edges.find((e) => e.target === n.id && e.targetHandle === end.handleId) ?? null) : null;
}

function nodeTitle(project: Project, graphId: string, nodeId: string) {
  const n = project.graphs.find((g) => g.id === graphId)?.nodes.find((x) => x.id === nodeId);
  if (!n) return '?';
  const s = summarize(project, n);
  return s ? `${getDef(n.type)?.label ?? n.type}: ${s}` : (getDef(n.type)?.label ?? n.type);
}

function QuickAdd({ at }: { at: QuickAddAt }) {
  const { x, y } = at;
  const place = at.place ?? null;
  const wire = at.wire ?? null;
  const onEdge = at.onEdge ?? null;
  const full = !!at.full && !wire && !onEdge;
  const graph = useEditor(activeGraph);
  const project = useEditor((s) => s.project);
  const close = useUi((s) => s.closeQuickAdd);
  const rf = useReactFlow();
  const favNodes = usePrefs((s) => s.favNodes);
  const recentNodes = usePrefs((s) => s.recentNodes);
  const pushRecent = usePrefs((s) => s.pushRecent);
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  const results = useMemo<Item[]>(() => {
    if (!graph || !project) return [];
    const ed = useEditor.getState();
    const ql = fold(q.trim());
    const terms = ql.split(/\s+/).filter(Boolean);
    const edge = onEdge ? graph.edges.find((e) => e.id === onEdge) : undefined;

    // ---- nodes que podem entrar aqui
    const taken = (d: NodeDef) =>
      d.singleton === 'graph'
        ? graph.nodes.some((n) => n.type === d.type)
        : d.singleton === 'project' && project.graphs.some((g) => g.nodes.some((n) => n.type === d.type));
    let defs = NODE_DEFS.filter((d) => d.graphKinds.includes(graph.kind) && !taken(d));
    if (wire) defs = defs.filter((d) => candidateFor(project, graph.id, wire, d.type, d.defaults()) !== null);
    if (edge)
      defs = defs.filter(
        (d) =>
          candidateFor(project, graph.id, { nodeId: edge.source, handleId: edge.sourceHandle, side: 'source' }, d.type, d.defaults()) !== null &&
          candidateFor(project, graph.id, { nodeId: edge.target, handleId: edge.targetHandle, side: 'target' }, d.type, d.defaults()) !== null,
      );
    // mais usados no projeto (vale para o fio solto: "os que mais combinam")
    const used = new Map<string, number>();
    for (const g of project.graphs) for (const n of g.nodes) used.set(n.type, (used.get(n.type) ?? 0) + 1);

    const pos = (d: NodeDef) => {
      if (place) return rf.screenToFlowPosition(place);
      return centerWant(rf);
    };
    const addItem = (d: NodeDef, tag: Item['tag']): Item => ({
      key: `add:${d.type}`,
      group: 'add',
      icon: <NodeIcon type={d.type} />,
      label: d.label,
      side: d.category,
      tag,
      cls: catClass(d),
      help: helpOf(d.type)?.line,
      run: () => {
        const ok = wire ? addWired(d, pos(d)) : edge ? addOnEdge(d, pos(d), edge) : !!ed.addNode(d.type, placeFree(rf, pos(d), d.type));
        if (ok) pushRecent(d.type);
      },
    });
    const addWired = (d: NodeDef, p: { x: number; y: number }) => {
      // da saida: node novo a direita do ponto; da entrada: a esquerda (a porta fica perto do mouse)
      const at = wire!.side === 'source' ? { x: p.x + 10, y: p.y - 40 } : { x: p.x - 210, y: p.y - 40 };
      const busy = busyAt(project, graph.id, wire!);
      const go = () => !!ed.connectNew(d.type, { x: Math.round(at.x), y: Math.round(at.y) }, wire!);
      if (!busy) return go();
      const other = wire!.side === 'source' ? busy.target : busy.source;
      void askConfirm(`Esta porta já liga em «${nodeTitle(project, graph.id, other)}». Trocar pelo novo node?`, 'Trocar').then((yes) => {
        if (yes && go()) pushRecent(d.type);
      });
      return false;
    };
    const addOnEdge = (d: NodeDef, p: { x: number; y: number }, e: GEdge) => {
      let ok = false;
      try {
        // transaction desfaz tudo se lancar: node que nao encaixa nao fica sobrando
        ed.transaction(`Inserir ${d.label} no fio`, () => {
          const id = ed.addNode(d.type, { x: Math.round(p.x - 100), y: Math.round(p.y - 40) });
          ok = !!id && ed.insertOnEdge(graph.id, id, e.id);
          if (!ok) throw new Error('incompativel');
        });
      } catch {
        ok = false;
      }
      if (!ok) ed.setStatus(`"${d.label}" não encaixa nesse fio.`);
      return ok;
    };

    const out: Item[] = [];
    if (!ql) {
      const pick = (types: string[]) => types.map((t) => defs.find((d) => d.type === t)).filter((d): d is NodeDef => !!d);
      const fav = pick(favNodes);
      const recent = pick(recentNodes).filter((d) => !fav.includes(d));
      let rest = defs.filter((d) => !fav.includes(d) && !recent.includes(d));
      if (wire) rest = [...rest].sort((a, b) => (used.get(b.type) ?? 0) - (used.get(a.type) ?? 0));
      out.push(...fav.map((d) => addItem(d, 'fav')), ...recent.map((d) => addItem(d, 'recent')));
      out.push(...rest.map((d) => addItem(d, null)));
    } else {
      const score = (d: NodeDef) => {
        const label = fold(d.label);
        const h = helpOf(d.type);
        if (label.startsWith(ql)) return 0;
        if (label.split(/\W+/).some((w) => w.startsWith(ql))) return 1;
        if (label.includes(ql)) return 2;
        if (fold(`${h?.keys ?? ''} ${d.category} ${d.type}`).includes(ql)) return 3;
        if (fold(`${h?.line ?? ''} ${h?.example ?? ''}`).includes(ql)) return 4;
        if (terms.length > 1 && terms.every((t) => searchText(d.type, d.label).includes(t))) return 5;
        return 9;
      };
      out.push(
        ...defs
          .map((d) => ({ d, s: score(d) }))
          .filter((r) => r.s < 9)
          .sort((a, b) => a.s - b.s)
          .map(({ d }) => addItem(d, null)),
      );
    }
    if (!full) return out;

    // ---- Ir para: nodes de todos os capitulos (so com texto)
    if (ql) {
      const hits: Item[] = [];
      for (const g of project.graphs) {
        for (const n of g.nodes) {
          const def = getDef(n.type);
          if (!def) continue;
          const sum = summarize(project, n);
          const hay = fold(`${def.label} ${sum}`);
          if (!terms.every((t) => hay.includes(t))) continue;
          hits.push({
            key: `goto:${g.id}:${n.id}`,
            group: 'goto',
            icon: <NodeIcon type={n.type} />,
            label: sum ? `${def.label}: ${sum}` : def.label,
            side: g.name,
            cls: catClass(def),
            run: () => ed.select({ graphId: g.id, nodeId: n.id }, true),
          });
          if (hits.length >= 12) break;
        }
        if (hits.length >= 12) break;
      }
      out.push(...hits);
    }
    // ---- Comandos
    for (const c of commandList()) {
      const hay = fold(`${c.label} ${c.keys ?? ''}`);
      if (ql && !terms.every((t) => hay.includes(t))) continue;
      const enabled = c.enabled ? c.enabled() : true;
      out.push({ key: `cmd:${c.id}`, group: 'cmd', icon: <LightningIcon />, label: c.label, side: c.kbd, disabled: !enabled, run: c.run });
    }
    return out;
  }, [graph, project, q, favNodes, recentNodes, wire, onEdge, full, place, rf, pushRecent]);

  useEffect(() => setI(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector('li.on')?.scrollIntoView({ block: 'nearest' });
  }, [i]);

  const choose = (it: Item | undefined) => {
    if (!it || it.disabled) return;
    close();
    it.run();
  };

  // mantem a caixa dentro da janela
  const W = full ? 420 : 340;
  const H = full ? 460 : 380;
  const left = Math.max(8, Math.min(x - 20, innerWidth - W - 8));
  const top = Math.max(8, Math.min(y - 20, innerHeight - H - 8));
  const cur = results[i];
  const title = wire ? 'Ligar a um node novo' : onEdge ? 'Inserir node no fio' : full ? 'Buscar' : 'Adicionar node';
  const placeholder = !graph
    ? 'Abra um capítulo primeiro'
    : full
      ? 'Buscar node, fala, cena ou comando…'
      : wire
        ? 'Nodes que ligam aqui…'
        : 'Buscar node… (ex.: fala, fundo, tremer)';

  return (
    <div className="quickadd-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className={`quickadd ${full ? 'full' : ''}`} style={{ left, top, width: W }} role="dialog" aria-label={title}>
        <div className="quickadd-in">
          <MagnifyingGlassIcon aria-hidden />
          <input
            autoFocus
            placeholder={placeholder}
            aria-label={title}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setI((v) => Math.min(results.length - 1, v + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setI((v) => Math.max(0, v - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                choose(cur);
              } else if (e.key === 'Escape' || (e.key === 'Tab' && !q)) {
                e.preventDefault();
                close();
              }
            }}
          />
        </div>
        {(wire || onEdge) && <p className="quickadd-ctx">{wire ? 'Só aparecem nodes que encaixam nessa porta.' : 'Só aparecem nodes com entrada e saída para esse fio.'}</p>}
        <ul ref={listRef} style={{ maxHeight: H - 90 }}>
          {results.map((r, k) => (
            <QuickItem key={r.key} r={r} on={k === i} head={full && (k === 0 || results[k - 1]!.group !== r.group) ? GROUP_LABEL[r.group] : null} hover={() => setI(k)} pick={() => choose(r)} />
          ))}
          {results.length === 0 && (
            <li className="empty">
              <FudeEmpty kind="busca-vazia" compact>
                <span>{wire || onEdge ? 'Nenhum node encaixa aqui.' : 'Nada com esse nome.'}</span>
              </FudeEmpty>
            </li>
          )}
        </ul>
        {cur?.help && <p className="hint quickadd-help">{cur.help}</p>}
      </div>
    </div>
  );
}

function QuickItem({ r, on, head, hover, pick }: { r: Item; on: boolean; head: string | null; hover(): void; pick(): void }) {
  return (
    <>
      {head && (
        <li className="qa-group" aria-hidden>
          {head}
        </li>
      )}
      <li className={`${r.cls ?? 'qa-cmd'} ${on ? 'on' : ''} ${r.disabled ? 'disabled' : ''}`} onMouseEnter={hover} onMouseDown={(e) => (e.preventDefault(), pick())}>
        {r.icon}
        <span className="lbl">{r.label}</span>
        {r.tag && <span className={`tag ${r.tag}`}>{r.tag === 'fav' ? 'favorito' : 'recente'}</span>}
        {r.side && <span className="cat">{r.side}</span>}
      </li>
    </>
  );
}
