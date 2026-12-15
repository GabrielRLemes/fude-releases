// Preview ao vivo (D9 + R1.5/R2.1). Nunca grava saves/perfil: so simula.

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { frameImages, upcomingImages } from '../core/assets';
import { getDef } from '../core/catalog';
import { findNode } from '../core/graph';
import { advance, frameOf } from '../core/interpreter';
import { stateAtNode } from '../core/replay';
import type { AdvanceInput, GameEvent, Graph, GraphRef, Project, RunState, ScreenEffect } from '../core/types';
import { refKey } from '../core/types';
import { ArrowCounterClockwiseIcon, GridNineIcon, PlayIcon, SkipBackIcon, SkipForwardIcon } from '@phosphor-icons/react';
import { FudeEmpty } from '../editor/fude';
import { useUi } from '../editor/layout/uiStore';
import { useEditor } from '../editor/store';
import { settle, Stage } from './Stage';
import { ImageGate, loadImage, urlsOf, useShownUrl } from './imageGate';
import { CLICK_GRACE } from './CardLayer';
import { LoadingNotice } from './LoadingNotice';
import { usePreviewSession } from './previewSession';
import { useEditorComfort } from '../editor/comfort';
import { usePrefs } from '../editor/prefs';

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

/** fora do componente, como a sessao: destacar a previa no meio de uma carga nao perde o quadro */
const gate = new ImageGate();
let gateProject: string | null = null;

export function PreviewPanel() {
  const project = useEditor((s) => s.project);
  const comfort = useEditorComfort();
  const projectName = useEditor((s) => s.projectName);
  const store = useEditor((s) => s.store);
  const selected = useEditor((s) => s.selected);
  const editVersion = useEditor((s) => s.editVersion);
  const select = useEditor((s) => s.select);
  const updateNodeData = useEditor((s) => s.updateNodeData);
  const guides = usePrefs((s) => s.previewGuides);
  const setPrefs = usePrefs((s) => s.set);
  /** fios do caminho que acabou de tocar animam no grafo */
  const setLivePath = useUi((s) => s.setLivePath);

  // sessao no store (sobrevive a destacar/devolver a previa); history/snapshots/prefs sao mutaveis como os refs antigos
  const { run, shown, animKey, effects, effectsKey, message, playing, cps } = usePreviewSession();
  const S = usePreviewSession.getState;
  const put = S().set;
  const setRun = (r: RunState | null) => put({ run: r, shown: null });
  const setMessage = (m: string) => put({ message: m });
  const setPlaying = (v: boolean) => put({ playing: v });

  // timers no relogio da janela onde a previa esta (a filha nao congela quando a principal vai para segundo plano)
  const root = useRef<HTMLDivElement>(null);
  const win = () => root.current?.ownerDocument.defaultView ?? window;
  const waitTimer = useRef<number | null>(null);
  /** quadro que entra no proximo desenho, depois do "antes" dele */
  const next = useRef<{ view: Window; id: number; apply: () => void } | null>(null);
  const dropNext = () => {
    next.current?.view.cancelAnimationFrame(next.current.id);
    next.current = null;
  };
  const applyNext = (apply: () => void) => {
    dropNext();
    const view = win();
    next.current = { view, apply, id: view.requestAnimationFrame(() => { next.current = null; apply(); }) };
  };
  // destacar ou devolver a previa bem nesse intervalo: o quadro entra ja na sessao, e a outra janela o mostra
  useEffect(() => () => {
    const waiting = next.current;
    dropNext();
    waiting?.apply();
  }, []);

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

  const shownUrl = useShownUrl(project, assetUrl);
  /** aplica `commit` quando as imagens dos quadros estiverem prontas; um pedido novo descarta o anterior */
  const present = useCallback(
    (states: RunState[], commit: () => void) => {
      if (project) gate.present(urlsOf([...new Set(states.flatMap((s) => frameImages(project, s)))], assetUrl), commit);
    },
    [project, assetUrl],
  );
  useEffect(() => {
    if (gateProject !== projectId) gate.cancel();
    gateProject = projectId;
  }, [projectId]);
  useEffect(() => {
    if (project && run) urlsOf(upcomingImages(project, run), assetUrl).forEach(loadImage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);

  const show = useCallback((state: RunState, events: GameEvent[], animate = true, node: GraphRef | null = null) => {
    const fx = screenEffectsOf(events);
    const cur = S();
    cur.set({
      run: state,
      shown: node && refKey(node),
      animKey: animate ? cur.animKey + 1 : cur.animKey,
      effects: fx,
      effectsKey: fx.length ? cur.effectsKey + 1 : cur.effectsKey,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** mudanca feita arrastando na previa: o quadro novo aparece parado, como o autor deixou */
  const direct = useRef<string | null>(null);
  /** o que a previa deve mostrar: node e versao do projeto */
  const keyOf = (target: GraphRef, version: number) => `${refKey(target)}@${version}`;
  const place = (source: GraphRef, patch: Record<string, unknown>) => {
    updateNodeData(source, patch);
    const now = useEditor.getState();
    const target = now.project && previewTarget(now.project, now.selected);
    const scene = target && findNode(now.project!, target)?.node.type === 'scene'; // cena toca do comeco, como sempre
    direct.current = target && !scene ? keyOf(target, now.editVersion) : null;
  };
  /** espera antes de mostrar a selecao */
  const debounce = useRef(0);

  /** mostra o estado no node: snapshot valido do historico (R2.1) ou replay */
  const previewNode = useCallback(
    (target: GraphRef, still = false) => {
      if (!project) return;
      const snap = S().snapshots.get(refKey(target));
      if (snap && snap.editVersion === editVersion) {
        present([snap.state], () => {
          show(snap.state, [], true, target);
          setMessage('Mostrando o momento salvo do play atual.');
        });
        return;
      }
      const res = stateAtNode(project, target, { preferredChoices: S().prefs });
      if (still) {
        present([res.after], () => {
          settle(frameOf(res.after));
          show(res.after, [], false, target);
        });
        return;
      }
      // desenha o "antes" e no proximo frame anima o alvo (toca uma vez e para)
      present([res.before, res.after], () => {
        setRun(res.before);
        applyNext(() => show(res.after, res.events, true, target));
        setMessage(res.message ?? (res.mode === 'replay' ? 'Estado reconstruído desde o Início.' : ''));
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project, editVersion, show, present],
  );

  const resetPlay = () => {
    gate.cancel();
    dropNext();
    put({ history: [], snapshots: new Map() });
    if (waitTimer.current) win().clearTimeout(waitTimer.current);
  };

  /** momento do node para quando ele for selecionado. Creditos guardam a primeira pagina. */
  const remember = (state: RunState) => {
    const b = state.blocker;
    if (!b || b.kind === 'error' || (b.kind === 'wait' && b.card?.page?.index)) return;
    S().snapshots.set(refKey(b.ref), { state, editVersion });
  };

  /** quando o relogio trocou o quadro; um clique colado nisso era para o quadro anterior */
  const timedAt = useRef(-Infinity);
  const tooSoon = () => performance.now() - timedAt.current < CLICK_GRACE;
  const step = useCallback(
    (input: AdvanceInput, timed = false) => {
      if (!project || !run || gate.waiting) return;
      const r = advance(project, run, input);
      if (r.state === run) return;
      present([r.state], () => {
        if (timed) timedAt.current = performance.now();
        S().history.push({ state: run, editVersion });
        remember(r.state);
        show(r.state, r.events, true);
        // o node que estava bloqueando (fala, escolha...) e a origem do primeiro fio percorrido
        const from = run.blocker?.ref;
        const first = r.path[0];
        setLivePath(from && !(first && first.graphId === from.graphId && first.nodeId === from.nodeId) ? [from, ...r.path] : r.path);
        setPlaying(true);
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project, run, editVersion, show, setLivePath, present],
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
      // a selecao que ainda esperava a vez perde para o play
      win().clearTimeout(debounce.current);
      const pending = previewTarget(project, selected);
      put({ seenSel: pending && keyOf(pending, editVersion) });
      const res = stateAtNode(project, sceneRef, { preferredChoices: S().prefs });
      const r = advance(project, res.before, { kind: 'continue' });
      present([res.before, r.state], () => {
        remember(r.state);
        setRun(res.before);
        applyNext(() => show(r.state, r.events, true));
        setLivePath(r.path);
        setPlaying(true);
        setMessage(`Tocando desde "${String(findNode(project, sceneRef)?.node.data.name ?? 'Início')}".`);
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project, selected, editVersion, show, setLivePath, present],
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
    const target = project && previewTarget(project, selected);
    // arraste na previa: o quadro fica ate o novo chegar
    if (target && direct.current === keyOf(target, editVersion)) put({ playing: false });
    else put({ playing: false, run: null, shown: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editVersion]);

  const mounted = useRef(false);
  // selecao/edicao -> preview do node (debounce ~150 ms). Cena selecionada -> toca a cena.
  useEffect(() => {
    if (!project) return;
    const target = previewTarget(project, selected);
    const key = target && keyOf(target, editVersion);
    const still = !!key && direct.current === key;
    direct.current = null;
    const remount = !mounted.current; // destacar/devolver: a carga em curso continua
    mounted.current = true;
    if (target ? S().seenSel === key : remount) return;
    if (gate.waiting) {
      // ja na troca, antes do atraso: o node antigo nao pode aparecer depois, e voltar a ele pede de novo
      gate.cancel();
      put({ seenSel: null });
    }
    if (!target) return;
    if (still) {
      put({ seenSel: key });
      previewNode(target, true);
      return;
    }
    const w = win();
    const t = debounce.current = w.setTimeout(() => {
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
      dropNext();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.graphId, selected?.nodeId, editVersion]);

  // espera automatica no play. Cartao que espera o clique nunca anda sozinho.
  // atraso antes de uma fala (resume 'self') tambem corre no preview estatico, senao a fala selecionada nunca aparece
  const ticking = run?.blocker?.kind === 'wait' && (playing ? !run.blocker.card?.manual : run.blocker.resume === 'self');
  useEffect(() => {
    if (!ticking || run?.blocker?.kind !== 'wait') return;
    const w = win();
    waitTimer.current = w.setTimeout(() => step({ kind: 'continue' }, true), run.blocker.seconds * 1000);
    return () => {
      if (waitTimer.current) w.clearTimeout(waitTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticking, run, step]);

  // Voltar pula as esperas: parar numa delas traria a previa de volta para a frente sozinha. Cartao tem o que ler: para nele e segura.
  const backTarget = () => {
    const { history } = S();
    let i = history.length - 1;
    for (; i >= 0; i--) {
      const b = history[i]!.state.blocker;
      if (b?.kind !== 'wait' || b.card) break;
    }
    return i;
  };
  const back = () => {
    const at = backTarget();
    const prev = S().history[at];
    if (prev) present([prev.state], () => {
      S().history.length = at;
      if (prev.state.blocker?.kind === 'wait') setPlaying(false);
      show(prev.state, [], false);
    });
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
  // node Camera de ponto selecionado e parado na previa: arrastar e roda mudam o enquadramento dele
  const picked = project && selected ? findNode(project, selected)?.node : null;
  const cameraNode = !playing && selected && shown === refKey(selected) && picked?.type === 'camera' && picked.data.mode === 'point' ? selected : null;

  if (!project) return null;
  return (
    <div className="preview-panel" ref={root}>
      <div className="preview-toolbar">
        <button title="Tocar a cena do node selecionado desde o começo" onClick={() => playScene()}>
          <PlayIcon weight="fill" /> Play cena
        </button>
        <button title="Voltar" aria-label="Voltar" onClick={back} disabled={S().history[backTarget()]?.editVersion !== editVersion}>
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
        <button className={guides ? 'on' : ''} aria-pressed={guides} aria-label="Guias" title="Linhas de composição. Ao arrastar, o ator gruda nelas, no chão e na altura dos outros; Alt solta"
          onClick={() => setPrefs({ previewGuides: !guides })}>
          <GridNineIcon />
        </button>
        <label className="cps">
          texto
          <input type="range" min={0} max={120} value={cps} onChange={(e) => put({ cps: Number(e.target.value) })} />
        </label>
      </div>
      <div className={`preview-fit ${comfort.reduceMotion ? 'calm' : ''}`}>
      <LoadingNotice gate={gate} />
      {frame ? (
        <Stage
          project={project}
          frame={frame}
          animKey={animKey}
          screenEffects={effects}
          effectsKey={effectsKey}
          cps={cps}
          comfort={comfort}
          assetUrl={shownUrl}
          editable
          hudMock
          highlight={selected}
          guides={guides}
          onCharacterMove={(source, pose) => {
            const n = findNode(project, source)?.node;
            if (n?.type === 'showCharacter') place(source, pose);
            else if (n?.type === 'moveCharacter') place(source, 'scale' in pose ? { ...pose, changeScale: true } : pose);
          }}
          onCamera={cameraNode ? (c) => place(cameraNode, { ...c }) : undefined}
          onCharacterClick={(source) => select(source, true)}
          onTextMove={(source, x, y) => {
            if (findNode(project, source)?.node.type === 'showText') place(source, { x, y });
          }}
          onLightMove={(source, x, y) => place(source, { x, y })}
          onMaskMove={(source, x, y) => place(source, { x, y })}
          onTextClick={(source) => select(source, true)}
          cardClock={ticking ? 'run' : 'hold'}
          onAdvance={() => tooSoon() || step({ kind: 'continue' })}
          onChoose={(optionId) => {
            if (tooSoon()) return;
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
