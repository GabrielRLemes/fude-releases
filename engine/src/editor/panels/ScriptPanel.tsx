// Lista de falas: o capitulo lido como roteiro (segue os fios de fluxo a partir do Inicio e das Cenas).
// Clique numa linha seleciona e centraliza o node no grafo.

import { ClipboardTextIcon, CopyIcon, PencilSimpleIcon } from '@phosphor-icons/react';
import { memo, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { create } from 'zustand';
import { getDef } from '../../core/catalog';
import { findNode } from '../../core/graph';
import { scriptText, speakerPrefix, textUnits } from '../../core/script';
import { stripMarkup } from '../../core/text/markup';
import { refKey, type Character, type GNode, type Graph, type GraphRef, type Project } from '../../core/types';
import { summarize } from '../Canvas';
import { FudeEmpty } from '../fude';
import { writeClipboard } from '../commands';
import { fold } from '../nodeHelp';
import { PasteDialog, type PasteAt } from '../script/PasteDialog';
import { before, tailOf, type Spot } from '../script/place';
import { activeGraph, useEditor } from '../store';

export interface ScriptLine {
  key: string;
  kind: 'scene' | 'say' | 'branch' | 'action' | 'jump' | 'end' | 'merge' | 'loose';
  depth: number;
  who?: string;
  what: string;
  nodeId?: string;
  /** fala: quem fala e o texto com a marcacao */
  whoId?: string | null;
  raw?: string;
  /** desvio: a opcao da escolha, e a saida que ainda nao leva a lugar nenhum */
  optionId?: string;
  open?: string;
}

const ACTION_TYPES = new Set(['background', 'showCharacter', 'hideCharacter', 'moveCharacter', 'camera', 'particles', 'light', 'sceneMask', 'characterAction', 'expression', 'screenEffect', 'colorLook', 'setVariable', 'remember', 'forget', 'wait', 'passage', 'credits', 'playAudio', 'stopAudio', 'textStyle', 'showText', 'hideText']);

/** roteiro de um grafo, na ordem dos fios; nodes soltos no fim. `open`: tambem as saidas sem fio, para escrever nelas */
export function buildScript(project: Project, graph: Graph, open = false): ScriptLine[] {
  const out: ScriptLine[] = [];
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const seen = new Set<string>();
  const hasIn = new Set(graph.edges.filter((e) => e.targetHandle === 'in').map((e) => e.target)); // so fluxo: fio de estilo nao liga a fala a historia
  // indice: num capitulo longo, filtrar todos os fios a cada node pesa em cada tecla
  const wires = new Map<string, string[]>();
  for (const e of graph.edges) {
    const k = `${e.source}|${e.sourceHandle}`;
    const list = wires.get(k);
    if (list) list.push(e.target);
    else wires.set(k, [e.target]);
  }
  const flowOuts = (n: GNode) => {
    const socks = getDef(n.type)?.outputs(n.data).filter((s) => s.kind === 'flow') ?? [];
    return socks.map((s) => ({ sock: s, next: wires.get(`${n.id}|${s.id}`) ?? [] }));
  };
  const charName = (id: unknown) => project.characters.find((c) => c.id === id)?.name ?? '?';
  // a chave sai do node: escrever no meio nao remonta as linhas de baixo
  const keys = new Map<string, number>();
  const push = (l: Omit<ScriptLine, 'key'>) => {
    const base = `${l.kind}:${l.nodeId ?? ''}:${l.optionId ?? ''}`;
    const n = keys.get(base) ?? 0;
    keys.set(base, n + 1);
    out.push({ ...l, key: n ? `${base}:${n}` : base });
  };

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
      const all = flowOuts(n);
      // saida de seguranca da escolha so aparece ligada
      const outs = all.filter((o) => o.next.length || (open && all.length > 1 && o.sock.id !== 'fallback'));
      if (outs.length === 1 && outs[0]!.next.length === 1 && n.type !== 'choice') {
        id = outs[0]!.next[0];
        continue;
      }
      for (const o of outs) {
        const option = n.type === 'choice' && o.sock.id.startsWith('out:') ? (n.data.options as { id: string; text?: string }[]).find((x) => `out:${x.id}` === o.sock.id) : undefined;
        push({ kind: 'branch', depth, what: o.sock.label || (o.sock.id === 'out' ? 'segue' : o.sock.id), nodeId: n.id, ...(option && { optionId: option.id, raw: String(option.text ?? '') }), ...(!o.next.length && { open: o.sock.id }) });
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
      push({ kind: 'say', depth, who: n.data.speakerId ? charName(n.data.speakerId) : '', what: stripMarkup(String(n.data.text ?? '')) || '(fala vazia)', nodeId: n.id, whoId: (n.data.speakerId as string | null) ?? null, raw: String(n.data.text ?? '') });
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
  // fora do caminho: primeiro onde cada trecho comeca, depois o que sobrou (trecho que da a volta nao tem comeco)
  const told = (n: GNode) => n.type === 'dialogue' || n.type === 'scene' || n.type === 'choice';
  const loose: ScriptLine[] = [];
  for (const n of [...graph.nodes.filter((n) => !hasIn.has(n.id)), ...graph.nodes.filter(told)]) {
    if (seen.has(n.id)) continue;
    const at = out.length;
    walk(n.id, 0);
    const part = out.splice(at);
    if (part.some((l) => l.kind === 'say' || l.kind === 'scene' || l.optionId)) loose.push(...part);
  }
  if (loose.length) {
    push({ kind: 'loose', depth: 0, what: 'Fora do caminho (sem ligação de entrada)' });
    out.push(...loose);
  }
  return out;
}

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** modo da lista: fica enquanto o app estiver aberto, o painel pode ser trocado de lugar */
const useMode = create<{ write: boolean }>(() => ({ write: false }));

/** linha aberta para escrever: uma fala ou uma opcao de escolha */
interface Editing { nodeId: string; optionId?: string; caret: number }

const MAX_FOUND = 300;

export function ScriptPanel() {
  const project = useEditor((s) => s.project);
  const graph = useEditor(activeGraph);
  const selected = useEditor((s) => s.selected);
  const select = useEditor((s) => s.select);
  const write = useMode((s) => s.write);
  const [actions, setActions] = useState(false);
  const [everywhere, setEverywhere] = useState(false);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<Editing | null>(null);
  const [pasting, setPasting] = useState<PasteAt | null>(null);
  const lines = useMemo(() => (project && graph ? buildScript(project, graph, write) : []), [project, graph, write]);
  const ql = fold(q.trim());
  const found = useMemo(() => (project && everywhere && ql ? textUnits(project).filter((u) => fold(`${speakerOf(project, u.speakerId)} ${stripMarkup(u.text)}`).includes(ql)) : null), [project, everywhere, ql]);

  // as linhas guardam `act`: o que ela faz le sempre o estado de agora
  const live = useRef({ lines, graph });
  live.current = { lines, graph };
  const act = useMemo(() => actionsOf(() => live.current, setEditing, setPasting), []);
  if (!project || !graph) return null;
  const shown = lines.filter(
    (l) => (actions || l.kind !== 'action' || l.what === 'Escolha do jogador:') && (!ql || fold(`${l.who ?? ''} ${l.what}`).includes(ql)
      // a linha aberta fica, mesmo que o texto novo ja nao bata com a busca: tira-la levaria o cursor junto
      || (write && !!editing && editing.nodeId === l.nodeId && editing.optionId === l.optionId && (l.kind === 'say' || !!l.optionId))),
  );
  const says = lines.filter((l) => l.kind === 'say').length;
  const story = graph.kind === 'story';
  const writing = write && story;
  const go = (nodeId?: string) => nodeId && select({ graphId: graph.id, nodeId }, true);

  return (
    <div className={`script ${writing ? 'writing' : ''}`}>
      <div className="script-tools">
        {story && (
          <button className={write ? 'on' : ''} aria-pressed={write} title="Escrever direto na lista. Enter: fala nova. Shift+Enter: quebra de linha. Backspace numa fala vazia: apaga. Digitar “Nome: ” troca quem fala"
            onClick={() => { setEditing(null); useMode.setState({ write: !write }); }}><PencilSimpleIcon /> <span className="lbl">Escrever</span></button>
        )}
        <input className="search" placeholder="Buscar no roteiro…" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="inline" title="Buscar em todos os textos do jogo: falas, opções, cartões e textos na tela de todos os capítulos">
          <input type="checkbox" checked={everywhere} onChange={(e) => setEverywhere(e.target.checked)} /> <span className="lbl">tudo</span>
        </label>
        <label className="inline" title="Mostrar fundos, personagens, efeitos, variáveis…">
          <input type="checkbox" checked={actions} onChange={(e) => setActions(e.target.checked)} /> <span className="lbl">ações</span>
        </label>
        {writing && <button className="icon" title="Colar roteiro: várias falas de uma vez, com conferência antes" aria-label="Colar roteiro" onClick={() => act.paste(selected?.graphId === graph.id ? selected.nodeId : undefined)}><ClipboardTextIcon /></button>}
        {story && <button className="icon" title="Copiar o roteiro deste capítulo como texto" aria-label="Copiar roteiro" disabled={!says} onClick={() => useEditor.getState().setStatus(writeClipboard(scriptText(project, graph.id)) ? 'Roteiro copiado.' : 'Não deu para copiar o roteiro.')}><CopyIcon /></button>}
        <span className="muted count">{says} falas</span>
      </div>
      {found ? (
        <>
          {!found.length && <FudeEmpty kind="busca-vazia"><b>Nada encontrado</b><span>Nenhum texto do jogo com “{q}”.</span></FudeEmpty>}
          {found.slice(0, MAX_FOUND).map((u, i) => {
            const g = project.graphs.find((x) => x.id === u.ref.graphId);
            return (
              <div key={u.id}>
                {found[i - 1]?.ref.graphId !== u.ref.graphId && <div className="script-scene">§ {g?.name}</div>}
                <div className={`script-line ${selected && refKey(selected) === refKey(u.ref) ? 'on' : ''}`} onClick={() => select(u.ref, true)}>
                  <span className={`who ${u.speakerId ? '' : 'narr'}`}>{u.speakerId !== undefined ? speakerOf(project, u.speakerId) || 'Narrador' : getDef(findNode(project, u.ref)?.node.type ?? '')?.label}</span>
                  <span className="what">{stripMarkup(u.text)}</span>
                </div>
              </div>
            );
          })}
          {found.length > MAX_FOUND && <div className="muted">… e mais {found.length - MAX_FOUND}. Escreva mais um pouco para achar.</div>}
        </>
      ) : (
        <>
          {(q ? shown.length === 0 : says === 0) &&
            (q ? (
              <FudeEmpty kind="busca-vazia">
                <b>Nada encontrado</b>
                <span>Nenhuma fala com “{q}”.</span>
              </FudeEmpty>
            ) : (
              <FudeEmpty kind="vazio-falas">
                <b>Nenhuma fala ainda</b>
                <span>{story ? 'Escreva aqui mesmo, ou ligue um node Fala ao Início.' : 'O roteiro aparece nos capítulos da história.'}</span>
                {story && tailOf(graph) && <button className="primary" onClick={() => { useMode.setState({ write: true }); act.add(tailOf(graph)!, null); }}>Escrever a primeira fala</button>}
              </FudeEmpty>
            ))}
          {(q || says > 0 || (writing && lines.some((l) => l.optionId))) && shown.map((l) =>
            l.kind === 'scene' || l.kind === 'loose' ? (
              <div key={l.key} className="script-scene" style={{ marginLeft: l.depth * 14 }} onClick={() => go(l.nodeId)}>
                {l.kind === 'loose' ? '⚠ ' : '§ '}
                {l.what}
              </div>
            ) : writing && (l.kind === 'say' || l.kind === 'branch') ? (
              <WriteRow key={l.key} people={project.characters} nodeId={l.nodeId!} text={l.raw ?? l.what} who={l.who ?? ''} whoId={l.whoId ?? null} depth={l.depth} act={act}
                optionId={l.optionId} open={l.open} branch={l.kind === 'branch'}
                on={selected?.graphId === graph.id && selected.nodeId === l.nodeId && l.kind === 'say'}
                edit={editing && editing.nodeId === l.nodeId && editing.optionId === l.optionId && (l.kind === 'say' || !!l.optionId) ? editing : null} />
            ) : (
              <div
                key={l.key}
                className={`script-line ${l.kind === 'branch' ? 'choice' : l.kind === 'say' ? '' : 'action'} ${selected?.graphId === graph.id && selected.nodeId === l.nodeId && l.kind !== 'branch' ? 'on' : ''}`}
                style={{ paddingLeft: 8 + l.depth * 14 }}
                onClick={() => go(l.nodeId)}
              >
                <span className={`who ${l.kind === 'say' && !l.who ? 'narr' : ''}`}>{l.kind === 'say' ? l.who || 'Narrador' : ''}</span>
                <span className="what">
                  {l.kind === 'branch' ? `➤ ${l.what}` : l.kind === 'merge' ? `↪ ${l.what}` : l.kind === 'jump' ? `⇢ ${l.what}` : l.kind === 'end' ? `■ ${l.what}` : l.what}
                </span>
              </div>
            ),
          )}
        </>
      )}
      {pasting && <PasteDialog at={pasting} onClose={(last) => {
        setPasting(null);
        if (last) act.open(last.nodeId);
        else setEditing((e) => e && { ...e }); // desistiu: o cursor volta para a linha aberta
      }} />}
    </div>
  );
}

const speakerOf = (project: Project, id: string | null | undefined) => project.characters.find((c) => c.id === id)?.name ?? '';

type Act = ReturnType<typeof actionsOf>;
/** tudo que o modo Escrever faz no projeto */
function actionsOf(now: () => { lines: ScriptLine[]; graph: Graph | null | undefined }, setEditing: (e: Editing | null) => void, setPasting: (p: PasteAt) => void) {
  const ed = useEditor.getState;
  const ref = (nodeId: string): GraphRef => ({ graphId: now().graph!.id, nodeId });
  const node = (nodeId: string) => ed().project?.graphs.find((g) => g.id === now().graph?.id)?.nodes.find((n) => n.id === nodeId);
  const textOf = (nodeId: string) => String(node(nodeId)?.data.text ?? '');
  const open = (nodeId: string, caret = Infinity, optionId?: string) => {
    if (!node(nodeId)) return setEditing(null);
    setEditing({ nodeId, optionId, caret });
    const at = ed().selected;
    if (at?.nodeId !== nodeId) ed().select(ref(nodeId), true);
  };
  const above = (nodeId: string) => {
    const says = now().lines.filter((l) => l.kind === 'say');
    return says[says.findIndex((l) => l.nodeId === nodeId) - 1]?.nodeId;
  };
  const add = (spot: Spot, speakerId: string | null) => {
    const [made] = ed().insertLines(spot.after, spot.handle, [{ speakerId, text: '' }]);
    if (made) open(made.nodeId, 0);
  };
  return {
    open, add,
    close: () => setEditing(null),
    write: (nodeId: string, text: string) => ed().updateNodeData(ref(nodeId), { text }),
    speaker: (nodeId: string, speakerId: string | null) => ed().updateNodeData(ref(nodeId), { speakerId }),
    /** "Bia: " recem-digitado no comeco troca quem fala */
    prefix(nodeId: string, text: string): boolean {
      const p = speakerPrefix(ed().project!, text);
      if (!p) return false;
      ed().updateNodeData(ref(nodeId), { speakerId: p.speakerId, text: p.rest });
      setEditing({ nodeId, caret: 0 });
      return true;
    },
    option(nodeId: string, optionId: string, text: string) {
      const options = (node(nodeId)?.data.options as { id: string }[] | undefined) ?? [];
      ed().updateNodeData(ref(nodeId), { options: options.map((o) => (o.id === optionId ? { ...o, text } : o)) });
    },
    enter(nodeId: string, from: number, to: number) {
      const text = textOf(nodeId);
      const speakerId = (node(nodeId)?.data.speakerId as string | null) ?? null;
      if (!text) return;
      if (from === to && from === 0) {
        const spot = before(now().graph!, nodeId);
        if (spot) add(spot, speakerId);
      } else if (to >= text.length && from === to) add({ after: ref(nodeId), handle: 'out' }, speakerId);
      else {
        const made = ed().transaction('Dividir fala', () => {
          if (from !== to) ed().updateNodeData(ref(nodeId), { text: text.slice(0, from) + text.slice(to) });
          return ed().splitDialogue(ref(nodeId), from);
        });
        if (made) open(made.nodeId, 0);
      }
    },
    /** fala vazia: apaga e volta para a de cima */
    remove(nodeId: string) {
      const up = above(nodeId);
      const prev = ed().removeLine(ref(nodeId));
      const to = prev && node(prev.nodeId)?.type === 'dialogue' ? prev.nodeId : up;
      if (to) open(to);
      else setEditing(null);
    },
    move(nodeId: string, optionId: string | undefined, dir: 1 | -1): boolean {
      const rows = now().lines.filter((l) => l.kind === 'say' || (l.kind === 'branch' && l.optionId));
      const next = rows[rows.findIndex((l) => l.nodeId === nodeId && l.optionId === optionId) + dir];
      if (!next?.nodeId) return false;
      open(next.nodeId, dir > 0 ? 0 : Infinity, next.optionId);
      return true;
    },
    history(redo: boolean, nodeId: string) {
      const says = now().lines.filter((l) => l.kind === 'say');
      const up = says.slice(0, says.findIndex((l) => l.nodeId === nodeId)).reverse();
      if (redo) ed().redo();
      else ed().undo();
      if (node(nodeId)) return;
      const left = up.find((l) => node(l.nodeId!))?.nodeId; // um passo pode tirar varias falas
      if (left) open(left);
      else setEditing(null);
    },
    /** sem fala apontada: no fim do trecho do node escolhido, ou no fim do comeco do capitulo */
    paste(nodeId: string | undefined, text = '') {
      const graph = now().graph!;
      const here = nodeId && node(nodeId);
      if (here && here.type === 'dialogue') return setPasting({ after: ref(here.id), handle: 'out', text, ...(!textOf(here.id) && { into: ref(here.id) }) });
      const spot = (here && tailOf(graph, here.id)) || tailOf(graph);
      if (spot) setPasting({ ...spot, text });
      else ed().setStatus('Escolha a fala depois da qual o roteiro entra.');
    },
  };
}

interface RowProps {
  people: Character[]; nodeId: string; text: string; who: string; whoId: string | null; depth: number; on: boolean; act: Act;
  branch: boolean; optionId?: string; open?: string;
  /** null = so leitura. Objeto novo = por o cursor de novo em `caret` */
  edit: Editing | null;
}

/** linha do modo Escrever. So a linha aberta tem campo de texto: capitulo longo continua leve */
const WriteRow = memo(function WriteRow({ people, nodeId, text, who, whoId, depth, on, act, branch, optionId, open, edit }: RowProps) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const editable = !branch || !!optionId;
  useLayoutEffect(() => {
    if (!edit) return;
    const el = ta.current!;
    el.focus({ preventScroll: true });
    const at = Math.min(edit.caret, el.value.length);
    el.setSelectionRange(at, at);
    el.scrollIntoView({ block: 'nearest' });
  }, [edit]);

  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    const { selectionStart: from, selectionEnd: to, value } = el;
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.nativeEvent.isComposing) return;
    const k = e.key.toLowerCase();
    if (ctrl && !e.altKey && (k === 'z' || k === 'y')) {
      // o desfazer do navegador nao conhece falas criadas e apagadas: usa o do projeto
      e.preventDefault();
      act.history(k === 'y' || e.shiftKey, nodeId);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      act.close();
    } else if (e.key === 'Enter' && !e.shiftKey && !ctrl) {
      e.preventDefault();
      if (e.repeat) return;
      if (!optionId) act.enter(nodeId, from, to);
      else if (open) act.add({ after: { graphId: useEditor.getState().activeGraphId!, nodeId }, handle: open }, null);
      else act.move(nodeId, optionId, 1);
    } else if (e.key === 'Backspace' && !value && !optionId) {
      e.preventDefault();
      if (!e.repeat) act.remove(nodeId);
    } else if (e.key === 'ArrowUp' && from === to && (from === 0 || oneLine(el))) {
      if (act.move(nodeId, optionId, -1)) e.preventDefault();
    } else if (e.key === 'ArrowDown' && from === to && (to === value.length || oneLine(el))) {
      if (act.move(nodeId, optionId, 1)) e.preventDefault();
    }
  };

  return (
    <div className={`script-line write ${branch ? 'choice' : ''} ${on ? 'on' : ''}`} style={{ paddingLeft: 8 + depth * 14 }}
      onClick={(e) => {
        if (edit || (e.target as Element).closest('button, select, textarea')) return;
        if (!editable) return;
        // clique no texto poe o cursor na letra clicada
        const hit = e.currentTarget.ownerDocument.caretPositionFromPoint?.(e.clientX, e.clientY);
        const inText = hit && (e.target as Element).closest('.raw') && hit.offsetNode.nodeType === 3;
        if (!window.getSelection()?.isCollapsed) return; // selecionou para copiar
        act.open(nodeId, inText ? hit.offset : Infinity, optionId);
      }}>
      {branch ? <span className="who" /> : !edit ? <span className={`who ${who ? '' : 'narr'}`}>{who || 'Narrador'}</span> : (
        <select className="who" aria-label="Quem fala" value={whoId ?? ''} onChange={(e) => act.speaker(nodeId, e.target.value || null)}>
          <option value="">Narrador</option>
          {people.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      )}
      <span className="what">
        {branch && '➤ '}
        {!edit ? <span className={`raw ${text ? '' : 'empty'}`}>{text || (branch ? 'opção sem texto' : 'fala vazia')}</span> : (
          <textarea ref={ta} rows={1} value={text} aria-label={branch ? 'Texto da opção' : 'Texto da fala'} placeholder={branch ? 'Texto da opção' : 'Escreva a fala…'} onKeyDown={key}
            onChange={(e) => {
              const { value, selectionStart } = e.target;
              if (optionId) return act.option(nodeId, optionId, value);
              const typed = (e.nativeEvent as InputEvent).data === ' ' && value.length === text.length + 1;
              if (typed && value.slice(0, selectionStart).trimEnd().endsWith(':') && act.prefix(nodeId, value)) return;
              act.write(nodeId, value);
            }}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData('text/plain');
              if (optionId || pasted.split(/\r?\n/).filter((l) => l.trim()).length < 2) return;
              e.preventDefault();
              act.paste(nodeId, pasted);
            }} />
        )}
        {branch && open && <button className="link" onClick={() => act.add({ after: { graphId: useEditor.getState().activeGraphId!, nodeId }, handle: open }, null)}>escrever aqui</button>}
      </span>
    </div>
  );
});

/** o campo tem uma linha so na tela: seta para cima ou para baixo ja sai dele */
const oneLine = (el: HTMLTextAreaElement) => el.clientHeight < parseFloat(getComputedStyle(el).lineHeight) * 1.9;
