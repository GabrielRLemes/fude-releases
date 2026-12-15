// Lista de falas: o capitulo lido como roteiro (segue os fios de fluxo a partir do Inicio e das Cenas).
// Clique numa linha seleciona e centraliza o node no grafo.

import { useMemo, useState } from 'react';
import { getDef } from '../../core/catalog';
import { stripMarkup } from '../../core/text/markup';
import type { GNode, Graph, Project } from '../../core/types';
import { summarize } from '../Canvas';
import { FudeEmpty } from '../fude';
import { fold } from '../nodeHelp';
import { activeGraph, useEditor } from '../store';

export interface ScriptLine {
  key: string;
  kind: 'scene' | 'say' | 'branch' | 'action' | 'jump' | 'end' | 'merge' | 'loose';
  depth: number;
  who?: string;
  what: string;
  nodeId?: string;
}

const ACTION_TYPES = new Set(['background', 'showCharacter', 'hideCharacter', 'moveCharacter', 'camera', 'particles', 'light', 'sceneMask', 'characterAction', 'expression', 'screenEffect', 'colorLook', 'setVariable', 'remember', 'forget', 'wait', 'passage', 'credits', 'playAudio', 'stopAudio', 'textStyle', 'showText', 'hideText']);

/** roteiro de um grafo, na ordem dos fios; nodes soltos no fim */
export function buildScript(project: Project, graph: Graph): ScriptLine[] {
  const out: ScriptLine[] = [];
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const seen = new Set<string>();
  const hasIn = new Set(graph.edges.map((e) => e.target));
  const flowOuts = (n: GNode) => {
    const socks = getDef(n.type)?.outputs(n.data).filter((s) => s.kind === 'flow') ?? [];
    return socks.map((s) => ({ sock: s, next: graph.edges.filter((e) => e.source === n.id && e.sourceHandle === s.id).map((e) => e.target) }));
  };
  const charName = (id: unknown) => project.characters.find((c) => c.id === id)?.name ?? '?';
  let k = 0;
  const push = (l: Omit<ScriptLine, 'key'>) => out.push({ ...l, key: `${k++}` });

  const walk = (startId: string, depth: number) => {
    let id: string | undefined = startId;
    while (id) {
      const n = byId.get(id);
      if (!n) return;
      if (seen.has(id)) {
        push({ kind: 'merge', depth, what: `segue em: ${lineLabel(n)}`, nodeId: n.id });
        return;
      }
      seen.add(id);
      emit(n, depth);
      const outs = flowOuts(n).filter((o) => o.next.length);
      if (outs.length === 1 && outs[0]!.next.length === 1 && n.type !== 'choice') {
        id = outs[0]!.next[0];
        continue;
      }
      for (const o of outs) {
        push({ kind: 'branch', depth, what: o.sock.label || (o.sock.id === 'out' ? 'segue' : o.sock.id), nodeId: n.id });
        for (const t of o.next) walk(t, depth + 1);
      }
      return;
    }
  };
  const lineLabel = (n: GNode) => (n.type === 'dialogue' ? `"${short(stripMarkup(String(n.data.text ?? '')), 40)}"` : `${getDef(n.type)?.label ?? n.type} ${summarize(project, n)}`.trim());
  const emit = (n: GNode, depth: number) => {
    const t = n.type;
    if (t === 'scene') push({ kind: 'scene', depth, what: String(n.data.name || 'Cena sem nome'), nodeId: n.id });
    else if (t === 'dialogue')
      push({ kind: 'say', depth, who: n.data.speakerId ? charName(n.data.speakerId) : '', what: stripMarkup(String(n.data.text ?? '')) || '(fala vazia)', nodeId: n.id });
    else if (t === 'choice') push({ kind: 'action', depth, what: 'Escolha do jogador:', nodeId: n.id });
    else if (t === 'jump') push({ kind: 'jump', depth, what: `Ir para: ${summarize(project, n)}`, nodeId: n.id });
    else if (t === 'end') push({ kind: 'end', depth, what: `Fim${n.data.name ? `: ${String(n.data.name)}` : ''}`, nodeId: n.id });
    else if (t === 'start') push({ kind: 'scene', depth, what: 'Início', nodeId: n.id });
    else if (t === 'titleCard') push({ kind: 'scene', depth, what: `Cartão: ${summarize(project, n)}`, nodeId: n.id });
    else if (ACTION_TYPES.has(t) || t === 'condition' || t === 'switch')
      push({ kind: 'action', depth, what: `${getDef(t)?.label ?? t}: ${summarize(project, n)}`, nodeId: n.id });
  };

  const roots = [...graph.nodes.filter((n) => n.type === 'start' || n.type === 'gameBoot'), ...graph.nodes.filter((n) => n.type === 'scene' && !hasIn.has(n.id))];
  for (const r of roots) walk(r.id, 0);
  const loose = graph.nodes.filter((n) => !seen.has(n.id) && !hasIn.has(n.id) && (n.type === 'dialogue' || n.type === 'scene' || n.type === 'choice'));
  if (loose.length) {
    push({ kind: 'loose', depth: 0, what: 'Fora do caminho (sem ligação de entrada)' });
    for (const n of loose) walk(n.id, 0);
  }
  return out;
}

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function ScriptPanel() {
  const project = useEditor((s) => s.project);
  const graph = useEditor(activeGraph);
  const selected = useEditor((s) => s.selected);
  const select = useEditor((s) => s.select);
  const [actions, setActions] = useState(false);
  const [q, setQ] = useState('');
  const lines = useMemo(() => (project && graph ? buildScript(project, graph) : []), [project, graph]);
  if (!project || !graph) return null;
  const ql = fold(q.trim());
  const shown = lines.filter(
    (l) => (actions || l.kind !== 'action' || l.what === 'Escolha do jogador:') && (!ql || fold(`${l.who ?? ''} ${l.what}`).includes(ql)),
  );
  const says = lines.filter((l) => l.kind === 'say').length;

  return (
    <div className="script">
      <div className="script-tools">
        <input className="search" placeholder="Buscar no roteiro…" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="inline" title="Mostrar fundos, personagens, efeitos, variáveis…">
          <input type="checkbox" checked={actions} onChange={(e) => setActions(e.target.checked)} /> <span className="lbl">ações</span>
        </label>
        <span className="muted count">{says} falas</span>
      </div>
      {(q ? shown.length === 0 : says === 0) &&
        (q ? (
          <FudeEmpty kind="busca-vazia">
            <b>Nada encontrado</b>
            <span>Nenhuma fala com “{q}”.</span>
          </FudeEmpty>
        ) : (
          <FudeEmpty kind="vazio-falas">
            <b>Nenhuma fala ainda</b>
            <span>Ligue um node Fala ao Início e o roteiro aparece aqui.</span>
          </FudeEmpty>
        ))}
      {(q || says > 0) && shown.map((l) =>
        l.kind === 'scene' || l.kind === 'loose' ? (
          <div key={l.key} className="script-scene" style={{ marginLeft: l.depth * 14 }} onClick={() => l.nodeId && select({ graphId: graph.id, nodeId: l.nodeId }, true)}>
            {l.kind === 'loose' ? '⚠ ' : '§ '}
            {l.what}
          </div>
        ) : (
          <div
            key={l.key}
            className={`script-line ${l.kind === 'branch' ? 'choice' : l.kind === 'say' ? '' : 'action'} ${selected?.graphId === graph.id && selected.nodeId === l.nodeId && l.kind !== 'branch' ? 'on' : ''}`}
            style={{ paddingLeft: 8 + l.depth * 14 }}
            onClick={() => l.nodeId && select({ graphId: graph.id, nodeId: l.nodeId }, true)}
          >
            <span className={`who ${l.kind === 'say' && !l.who ? 'narr' : ''}`}>{l.kind === 'say' ? l.who || 'Narrador' : ''}</span>
            <span className="what">
              {l.kind === 'branch' ? `➤ ${l.what}` : l.kind === 'merge' ? `↪ ${l.what}` : l.kind === 'jump' ? `⇢ ${l.what}` : l.kind === 'end' ? `■ ${l.what}` : l.what}
            </span>
          </div>
        ),
      )}
    </div>
  );
}
