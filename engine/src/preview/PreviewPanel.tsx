// Preview ao vivo (D9 + R1.5/R2.1). Nunca grava saves/perfil: so simula.

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { getDef } from '../core/catalog';
import { findNode } from '../core/graph';
import { advance, frameOf } from '../core/interpreter';
import { stateAtNode } from '../core/replay';
import type { AdvanceInput, GameEvent, Graph, GraphRef, Project, RunState, ScreenEffect } from '../core/types';
import { refKey } from '../core/types';
import { ArrowCounterClockwiseIcon, PlayIcon, SkipBackIcon, SkipForwardIcon } from '@phosphor-icons/react';
import { FudeEmpty } from '../editor/fude';
import { useUi } from '../editor/layout/uiStore';
import { useEditor } from '../editor/store';
import { Stage } from './Stage';
import { usePreviewSession } from './previewSession';
import { useEditorComfort } from '../editor/comfort';

/** Node de fluxo que o preview deve mostrar para a selecao (fx/estilo -> node que os consome). */
function previewTarget(project: Project, sel: GraphRef | null): GraphRef | null {
  if (!sel) return null;
  const found = findNode(project, sel);
  if (!found) return null;
  const def = getDef(found.node.type);
  if (!def || def.config) return null;
  if (def.pure) {
    const e = found.graph.edges.find((x) => x.source === sel.nodeId);
    return e ? { graphId: sel.graphId, nodeId: e.target } : null;
  }
  return sel;
}

/** Cena (ou Inicio) mais proxima "antes" do node, subindo pelas arestas de fluxo. */
function sceneBefore(graph: Graph, nodeId: string): string | null {
  const seen = new Set<string>();
  const queue = [nodeId];
  while (queue.length) {
    const cur = queue.shift()!;
    if (seen.has(cur)) continue;
    seen.add(cur);
    const n = graph.nodes.find((x) => x.id === cur);
    if (n && (n.type === 'scene' || n.type === 'start' || n.type === 'gameBoot')) return n.id;
    for (const e of graph.edges) if (e.target === cur && e.targetHandle === 'in') queue.push(e.source);
  }
  return null;
}

const screenEffectsOf = (events: GameEvent[]): ScreenEffect[] =>
  events.flatMap((e) => (e.type === 'screenEffect' ? [e.effect] : []));

export function PreviewPanel() {
  const project = useEditor((s) => s.project);
  const comfort = useEditorComfort();
  const projectName = useEditor((s) => s.projectName);
  const store = useEditor((s) => s.store);
  const selected = useEditor((s) => s.selected);
  const editVersion = useEditor((s) => s.editVersion);
  const select = useEditor((s) => s.select);
  const updateNodeData = useEditor((s) => s.updateNodeData);
  /** fios do caminho que acabou de tocar animam no grafo */
  const setLivePath = useUi((s) => s.setLivePath);

  // sessao no store (sobrevive a destacar/devolver a previa); history/snapshots/prefs sao mutaveis como os refs antigos
  const { run, animKey, effects, effectsKey, message, playing, cps } = usePreviewSession();
  const S = usePreviewSession.getState;
  const put = S().set;
  const setRun = (r: RunState | null) => put({ run: r });
  const setMessage = (m: string) => put({ message: m });
  const setPlaying = (v: boolean) => put({ playing: v });

  // timers no relogio da janela onde a previa esta (a filha nao congela quando a principal vai para segundo plano)
  const root = useRef<HTMLDivElement>(null);
  const win = () => root.current?.ownerDocument.defaultView ?? window;
  const waitTimer = useRef<number | null>(null);
  const pendingFrame = useRef(0);

  // projeto trocado: sessao do zero
  const projectId = project?.meta.projectId ?? null;
  if (S().projectId !== projectId) S().reset(projectId);

  const assetUrl = useCallback(
    (assetId: string | null | undefined) => {
      if (!assetId || !project || !projectName) return null;
      const a = project.assets.find((x) => x.id === assetId);
      return a ? store.assetUrl(projectName, a) : null;
    },
    [project, projectName, store],
  );

  const show = useCallback((state: RunState, events: GameEvent[], animate = true) => {
    const fx = screenEffectsOf(events);
    const cur = S();
    cur.set({
      run: state,
      animKey: animate ? cur.animKey + 1 : cur.animKey,
      effects: fx,
      effectsKey: fx.length ? cur.effectsKey + 1 : cur.effectsKey,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** mostra o estado no node: snapshot valido do historico (R2.1) ou replay */
  const previewNode = useCallback(
    (target: GraphRef) => {
      if (!project) return;
      const snap = S().snapshots.get(refKey(target));
      if (snap && snap.editVersion === editVersion) {
        show(snap.state, [], true);
        setMessage('Mostrando o momento salvo do play atual.');
        return;
      }
      const res = stateAtNode(project, target, { preferredChoices: S().prefs });
      // desenha o "antes" e no proximo frame anima o alvo (toca uma vez e para)
      setRun(res.before);
      pendingFrame.current = win().requestAnimationFrame(() => show(res.after, res.events, true));
      setMessage(res.message ?? (res.mode === 'replay' ? 'Estado reconstruído desde o Início.' : ''));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project, editVersion, show],
  );

  const resetPlay = () => {
    win().cancelAnimationFrame(pendingFrame.current);
    put({ history: [], snapshots: new Map() });
    if (waitTimer.current) win().clearTimeout(waitTimer.current);
  };

  const step = useCallback(
    (input: AdvanceInput) => {
      if (!project || !run) return;
      const r = advance(project, run, input);
      if (r.state === run) return;
      S().history.push({ state: run, editVersion });
      if (r.state.blocker && r.state.blocker.kind !== 'error') S().snapshots.set(refKey(r.state.blocker.ref), { state: r.state, editVersion });
      show(r.state, r.events, true);
      // o node que estava bloqueando (fala, escolha...) e a origem do primeiro fio percorrido
      const from = run.blocker?.ref;
      const first = r.path[0];
      setLivePath(from && !(first && first.graphId === from.graphId && first.nodeId === from.nodeId) ? [from, ...r.path] : r.path);
      setPlaying(true);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project, run, editVersion, show, setLivePath],
  );

  /** play: roda a cena do node selecionado desde o comeco */
  const playScene = useCallback(
    (from?: GraphRef) => {
      if (!project) return;
      const target = from ?? previewTarget(project, selected);
      if (!target) return;
      const found = findNode(project, target);
      if (!found) return;
      const sceneId = sceneBefore(found.graph, target.nodeId) ?? target.nodeId;
      const sceneRef = { graphId: target.graphId, nodeId: sceneId };
      resetPlay();
      const res = stateAtNode(project, sceneRef, { preferredChoices: S().prefs });
      const r = advance(project, res.before, { kind: 'continue' });
      if (r.state.blocker && r.state.blocker.kind !== 'error') S().snapshots.set(refKey(r.state.blocker.ref), { state: r.state, editVersion });
      setRun(res.before);
      pendingFrame.current = win().requestAnimationFrame(() => show(r.state, r.events, true));
      setLivePath(r.path);
      setPlaying(true);
      setMessage(`Tocando desde "${String(findNode(project, sceneRef)?.node.data.name ?? 'Início')}".`);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project, selected, editVersion, show, setLivePath],
  );

  // fora do play (node parado, edicao, painel fechado) nenhum fio anima
  useEffect(() => {
    if (!playing) setLivePath(null);
  }, [playing, setLivePath]);
  useEffect(() => () => setLivePath(null), [setLivePath]);

  // edicao -> zera o play. A sessao lembra a versao ja vista: remontar a vista (destacar/devolver) nao zera nada.
  useEffect(() => {
    if (S().seenEdit === editVersion) return;
    const first = S().seenEdit === null;
    put({ seenEdit: editVersion });
    if (first && S().run) return;
    resetPlay();
    put({ playing: false, run: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editVersion]);

  // selecao/edicao -> preview do node (debounce ~150 ms). Cena selecionada -> toca a cena.
  useEffect(() => {
    if (!project) return;
    const target = previewTarget(project, selected);
    if (!target) return;
    const key = `${refKey(target)}@${editVersion}`;
    if (S().seenSel === key) return;
    const w = win();
    const t = w.setTimeout(() => {
      put({ seenSel: key });
      const node = findNode(project, target)?.node;
      if (node?.type === 'scene') playScene(target);
      else {
        setPlaying(false);
        previewNode(target);
      }
    }, 150);
    return () => {
      w.clearTimeout(t);
      w.cancelAnimationFrame(pendingFrame.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.graphId, selected?.nodeId, editVersion]);

  // espera automatica no play
  useEffect(() => {
    // atraso antes de uma fala (resume 'self') tambem corre no preview estatico, senao a fala selecionada nunca aparece
    if (run?.blocker?.kind !== 'wait' || (!playing && run.blocker.resume !== 'self')) return;
    const w = win();
    waitTimer.current = w.setTimeout(() => step({ kind: 'continue' }), run.blocker.seconds * 1000);
    return () => {
      if (waitTimer.current) w.clearTimeout(waitTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, run, step]);

  const back = () => {
    const prev = S().history.pop();
    if (prev) show(prev.state, [], false);
    setLivePath(null);
  };
  const forward = () => {
    const b = run?.blocker;
    if (!b) {
      if (run?.cursor) step({ kind: 'continue' });
      return;
    }
    if (b.kind === 'choice') {
      const pref = S().prefs[refKey(b.ref)];
      const opt = b.options.find((o) => o.id === pref) ?? b.options[0];
      if (opt) step({ kind: 'choose', optionId: opt.id });
    } else if (b.kind === 'screen') {
      const r = b.results[0];
      if (r) step({ kind: 'screen', result: r.id });
    } else step({ kind: 'continue' });
  };

  const frame = useMemo(() => (run ? frameOf(run) : null), [run]);

  if (!project) return null;
  return (
    <div className="preview-panel" ref={root}>
      <div className="preview-toolbar">
        <button title="Tocar a cena do node selecionado desde o começo" onClick={() => playScene()}>
          <PlayIcon weight="fill" /> Play cena
        </button>
        <button title="Voltar" aria-label="Voltar" onClick={back} disabled={S().history.at(-1)?.editVersion !== editVersion}>
          <SkipBackIcon weight="fill" />
        </button>
        <button title="Avançar" aria-label="Avançar" onClick={forward} disabled={!run?.blocker && !run?.cursor}>
          <SkipForwardIcon weight="fill" />
        </button>
        <button
          title="Repetir o node selecionado"
          onClick={() => {
            const t = previewTarget(project, selected);
            if (t) {
              setPlaying(false);
              previewNode(t);
            }
          }}
        >
          <ArrowCounterClockwiseIcon /> Node
        </button>
        <label className="cps">
          texto
          <input type="range" min={0} max={120} value={cps} onChange={(e) => put({ cps: Number(e.target.value) })} />
        </label>
      </div>
      <div className="preview-fit">
      {frame ? (
        <Stage
          project={project}
          frame={frame}
          animKey={animKey}
          screenEffects={effects}
          effectsKey={effectsKey}
          cps={cps}
          comfort={comfort}
          assetUrl={assetUrl}
          editable
          hudMock
          highlight={selected}
          onCharacterMove={(source, x, y) => {
            const n = findNode(project, source)?.node;
            if (n?.type === 'showCharacter') updateNodeData(source, { x, y });
          }}
          onCharacterClick={(source) => select(source, true)}
          onAdvance={() => step({ kind: 'continue' })}
          onChoose={(optionId) => {
            const b = run?.blocker;
            if (b?.kind === 'choice') S().prefs[refKey(b.ref)] = optionId;
            step({ kind: 'choose', optionId });
          }}
          onScreen={(result) => step({ kind: 'screen', result })}
        />
      ) : (
        <FudeEmpty kind="vazio-previa">
          <b>Nenhuma cena na prévia</b>
          <span>Selecione um node de história para ver a cena aqui.</span>
        </FudeEmpty>
      )}
      </div>
      <div className="preview-msg">{message}</div>
    </div>
  );
}
