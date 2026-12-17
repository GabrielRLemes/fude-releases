// Preview ao vivo (D9 + R1.5/R2.1). Nunca grava saves/perfil: so simula.

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { frameImages, upcomingImages } from '../core/assets';
import { getDef } from '../core/catalog';
import { findNode } from '../core/graph';
import { relocalize } from '../core/i18n/localize';
import { uiText } from '../core/i18n/ui';
import { advance, frameOf } from '../core/interpreter';
import { stateAtNode, type ReplayResult } from '../core/replay';
import { followRoute } from '../core/routes';
import { followOption } from '../core/trail';
import type { AdvanceInput, GameEvent, Graph, GraphRef, PoseValues, Project, RunState, ScreenEffect } from '../core/types';
import { refKey } from '../core/types';
import { ArrowCounterClockwiseIcon, GridNineIcon, PlayIcon, SkipBackIcon, SkipForwardIcon } from '@phosphor-icons/react';
import { FudeEmpty } from '../editor/fude';
import { frameAt, keysOf, useKeyCursor, withPose } from '../editor/keys/keys';
import { useUi } from '../editor/layout/uiStore';
import { useEditor } from '../editor/store';
import { shownProject, useLang, useShownProject } from '../editor/translate/lang';
import { settle, Stage } from './Stage';
import { ImageGate, loadImage, urlsOf, useShownUrl } from './imageGate';
import { CLICK_GRACE } from './CardLayer';
import { LoadingNotice } from './LoadingNotice';
import { joinTrail, openVisit, picksOf, reopen, withPick } from './playTrail';
import { usePreviewSession, type Trail } from './previewSession';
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

const trailOf = (project: Project, editVersion: number, res: ReplayResult, target: GraphRef): Trail => ({
  from: res.mode, steps: res.step ? joinTrail(res.trail, [res.step], { kind: 'continue' }) : res.trail, why: res.why, target,
  moments: [], projectId: project.meta.projectId, editVersion,
});

/** fora do componente, como a sessao: destacar a previa no meio de uma carga nao perde o quadro */
const gate = new ImageGate();
let gateProject: string | null = null;

/** o mesmo momento com os textos de agora, mesmo que o idioma seja o mesmo (traducao editada) */
const retext = (project: Project, state: RunState) => (project.languages || state.lang ? relocalize(project, { ...state, lang: '' }) : state);

export function PreviewPanel() {
  // no idioma escolhido; ids, posicoes e tudo mais sao os do projeto
  const project = useShownProject();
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
  const { run, shown, animKey, effects, effectsKey, message, playing, cps, redo, travel } = usePreviewSession();
  const S = usePreviewSession.getState;
  const put = S().set;
  /** com os textos de agora: um quadro pedido antes da troca ou da tradução pode ficar pronto depois dela */
  const inLang = (s: RunState) => {
    const now = shownProject();
    return now ? retext(now, s) : s;
  };
  const setRun = (r: RunState | null) => put({ run: r && inLang(r), shown: null });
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
      run: inLang(state),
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
  const place = (source: GraphRef, patch: Record<string, unknown>, step?: string) => {
    // com nome, cada arraste e um passo de desfazer, mesmo um logo depois do outro
    if (step) useEditor.getState().transaction(step, () => updateNodeData(source, patch));
    else updateNodeData(source, patch);
    const now = useEditor.getState();
    const target = now.project && previewTarget(now.project, now.selected);
    const scene = target && findNode(now.project!, target)?.node.type === 'scene'; // cena toca do comeco, como sempre
    direct.current = target && !scene ? keyOf(target, now.editVersion) : null;
  };
  /** node Animar com o cursor posto: a previa fica parada nesse instante, e mudar uma chave nao repete o movimento */
  const cursor = useKeyCursor();
  const held = (target: GraphRef | null | undefined) => !!target && useKeyCursor.getState().node === refKey(target);
  const freeCursor = () => cursor.set({ node: null, picked: null, playing: false });
  const pose = (source: GraphRef, patch: PoseValues) => {
    const data = project && findNode(project, source)?.node.data;
    if (!data) return;
    const keys = keysOf(data);
    const when = held(source) ? cursor.t : keys.at(-1)?.t ?? 1;
    const next = withPose(keys, when, patch);
    if (!next) return setMessage('Não cabe mais nenhuma chave neste node.');
    if (held(source)) cursor.set({ t: next.keys.find((k) => k.id === next.id)!.t, picked: next.id, playing: false });
    place(source, { keys: next.keys }, 'Animar na prévia');
  };
  /** espera antes de mostrar a selecao */
  const debounce = useRef(0);

  /** mostra o estado no node: snapshot valido do historico (R2.1) ou replay */
  const previewNode = useCallback(
    (target: GraphRef, still = false) => {
      if (!project) return;
      const snap = S().snapshots.get(refKey(target));
      if (snap && snap.editVersion === editVersion) {
        const state = retext(project, snap.state);
        present([state], () => {
          show(state, [], true, target);
          put({ trail: snap.trail });
          setMessage('Mostrando o momento salvo do play atual.');
        });
        return;
      }
      const res = stateAtNode(project, target, { preferredChoices: S().prefs });
      if (still) {
        present([res.after], () => {
          settle(frameOf(res.after));
          show(res.after, [], false, target);
          put({ trail: trailOf(project, editVersion, res, target) });
        });
        return;
      }
      // desenha o "antes" e no proximo frame anima o alvo (toca uma vez e para)
      present([res.before, res.after], () => {
        setRun(res.before);
        applyNext(() => show(res.after, res.events, true, target));
        put({ trail: trailOf(project, editVersion, res, target) });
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
  const remember = (state: RunState, trail: Trail) => {
    const b = state.blocker;
    if (!b || b.kind === 'error' || (b.kind === 'wait' && b.card?.page?.index)) return;
    S().snapshots.set(refKey(b.ref), { state, editVersion, trail });
  };

  /** quando o relogio trocou o quadro; um clique colado nisso era para o quadro anterior */
  const timedAt = useRef(-Infinity);
  const tooSoon = () => performance.now() - timedAt.current < CLICK_GRACE;
  const current = (t: Trail | null) => !!t && t.projectId === projectId && t.editVersion === editVersion;
  const step = useCallback(
    (input: AdvanceInput, { timed = false, pick = false } = {}) => {
      if (!project || !run || gate.waiting) return;
      const r = advance(project, run, input, { trace: true });
      if (r.state === run) return;
      freeCursor();
      present([r.state], () => {
        if (timed) timedAt.current = performance.now();
        const known = S().trail;
        const here = run.blocker?.ref ?? run.cursor ?? { graphId: '', nodeId: '' };
        const old: Trail = known && current(known) ? known : { from: 'play', steps: [], target: here, moments: [], projectId: project.meta.projectId, editVersion };
        const open = input.kind === 'choose' && old.steps.at(-1)?.choice?.chosen === null;
        const trail: Trail = {
          ...old, from: 'play', steps: joinTrail(old.steps, r.trail ?? [], input, run.blocker, r.state.blocker),
          ...(open && { moments: [...old.moments.filter((m) => m.step < old.steps.length - 1), { step: old.steps.length - 1, state: run }] }),
        };
        // a preferencia so vale com o quadro: um clique durante a carga nao conta
        if (pick && input.kind === 'choose') put({ prefs: withPick(S().prefs, old.steps, refKey(here), openVisit(old.steps, here), input.optionId) });
        S().history.push({ state: run, editVersion, trail: old });
        remember(r.state, trail);
        put({ trail });
        show(r.state, r.events, true);
        // Inclui o bloqueante que acabou de escolher a saída. Na retomada da própria fala ele já está em r.trail.
        setLivePath(trail.steps.slice(Math.max(0, old.steps.length - (run.blocker ? 1 : 0))));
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
      freeCursor();
      // a selecao que ainda esperava a vez perde para o play
      win().clearTimeout(debounce.current);
      const pending = previewTarget(project, selected);
      put({ seenSel: pending && keyOf(pending, editVersion) });
      const res = stateAtNode(project, sceneRef, { preferredChoices: S().prefs });
      const r = advance(project, res.before, { kind: 'continue' }, { trace: true });
      const trail: Trail = { from: 'play', steps: joinTrail(res.trail, r.trail ?? [], { kind: 'continue' }), why: res.why, target: sceneRef, moments: [], projectId: project.meta.projectId, editVersion };
      present([res.before, r.state], () => {
        remember(r.state, trail);
        put({ trail });
        setRun(res.before);
        applyNext(() => show(r.state, r.events, true));
        setLivePath(r.trail ?? []);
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
    if (target && (direct.current === keyOf(target, editVersion) || held(target))) put({ playing: false });
    else put({ playing: false, run: null, shown: null }); // a trilha velha fica, apagada, ate a nova chegar
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editVersion]);

  // traducao escrita ou idioma trocado: o mesmo quadro, com os textos novos. Nada toca de novo
  const language = useLang((s) => s.preview);
  const texts = useEditor((s) => s.project?.languages);
  const said = useRef({ texts, language });
  useEffect(() => {
    const old = said.current;
    said.current = { texts, language };
    if ((old.texts === texts && old.language === language) || !project) return;
    // o quadro que entraria no proximo desenho entra ja, para ganhar os textos novos tambem
    const waiting = next.current;
    dropNext();
    waiting?.apply();
    const { run: now } = S();
    if (now) put({ run: retext(project, now) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [texts, language]);

  const mounted = useRef(false);
  // selecao/edicao -> preview do node (debounce ~150 ms). Cena selecionada -> toca a cena.
  useEffect(() => {
    if (!project) return;
    const target = previewTarget(project, selected);
    const key = target && keyOf(target, editVersion);
    const still = !!key && (direct.current === key || held(target));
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
    waitTimer.current = w.setTimeout(() => step({ kind: 'continue' }, { timed: true }), run.blocker.seconds * 1000);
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
    freeCursor();
    if (!prev || !project) return setLivePath(null);
    const state = retext(project, prev.state);
    present([state], () => {
      S().history.length = at;
      if (state.blocker?.kind === 'wait') setPlaying(false);
      show(state, [], false);
      put({ trail: prev.trail });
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
      const key = refKey(b.ref);
      const taken = new Set((S().trail?.steps ?? []).flatMap((s) => (s.choice?.chosen && refKey(s.ref) === key ? [s.choice.chosen] : [])));
      const optionId = followOption(S().prefs, key, openVisit(S().trail?.steps ?? [], b.ref), b.options.map((o) => o.id), taken);
      if (optionId) step({ kind: 'choose', optionId });
    } else if (b.kind === 'screen') {
      const r = b.results[0];
      if (r) step({ kind: 'screen', result: r.id });
    } else step({ kind: 'continue' });
  };

  // painel Caminho: outra opcao num passo deste caminho
  useEffect(() => {
    if (!redo) return;
    put({ redo: null });
    const trail = S().trail;
    const at = redo.trail === trail ? trail.steps[redo.step] : undefined;
    if (!project || !trail || !at?.choice || !current(trail)) return;
    freeCursor();
    const choose: AdvanceInput = { kind: 'choose', optionId: redo.optionId };
    // a escolha que esta na tela: e o mesmo que clicar nela
    if (at.choice.chosen === null) {
      if (run?.blocker?.kind === 'choice' && refKey(run.blocker.ref) === refKey(at.ref)) step(choose, { pick: true });
      return;
    }
    const picks = withPick(S().prefs, trail.steps, refKey(at.ref), at.choice.visit, redo.optionId);
    const moment = trail.moments.find((m) => m.step === redo.step);
    if (!moment) { // antes do play: refaz a busca com a opcao nova
      put({ prefs: picks });
      S().snapshots.clear();
      if (trail.start) {
        const route = { start: trail.start, picks: [...picksOf(trail.steps.slice(0, redo.step)), { ref: at.ref, optionId: redo.optionId }] };
        put({ travel: { result: followRoute(project, route), start: trail.start, message: '', playing: true, projectId: trail.projectId, editVersion } });
        return;
      }
      if (trail.from === 'play') playScene(trail.target);
      else previewNode(trail.target);
      return;
    }
    const from = relocalize(project, moment.state);
    const r = advance(project, from, choose, { trace: true });
    if (r.state === from) return;
    const before = [...trail.steps.slice(0, redo.step), reopen(at)];
    const next: Trail = {
      ...trail, from: 'play', moments: trail.moments.filter((m) => m.step <= redo.step),
      steps: joinTrail(before, r.trail ?? [], choose, moment.state.blocker, r.state.blocker),
    };
    present([r.state], () => {
      const { history } = S();
      const back = history.findIndex((h) => h.state === moment.state);
      if (back >= 0) history.length = back + 1;
      else history.push({ state: moment.state, editVersion, trail: { ...next, moments: next.moments.slice(0, -1), steps: before } });
      S().snapshots.clear();
      remember(r.state, next);
      put({ prefs: picks, trail: next });
      show(r.state, r.events, true);
      setLivePath(next.steps.slice(redo.step));
      setPlaying(true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [redo]);

  // painel Finais: o fim de um caminho exato, entre capitulos
  useEffect(() => {
    if (!travel || S().travel !== travel) return;
    put({ travel: null });
    if (!project || travel.projectId !== projectId || travel.editVersion !== editVersion) return;
    const { result: r, start } = travel;
    resetPlay();
    freeCursor();
    // a selecao que ainda esperava a vez perde para o caminho
    win().clearTimeout(debounce.current);
    const pending = previewTarget(project, selected);
    put({ seenSel: pending && keyOf(pending, editVersion) });
    const trail: Trail = {
      from: travel.playing ? 'play' : 'route', steps: r.step ? joinTrail(r.trail, [r.step], { kind: 'continue' }) : r.trail, target: r.at ?? start, start,
      moments: [], projectId: project.meta.projectId, editVersion,
    };
    present([r.before, r.after], () => {
      remember(r.after, trail);
      put({ trail });
      setRun(r.before);
      applyNext(() => show(r.after, r.events, true, travel.playing ? null : r.at));
      setLivePath(travel.playing ? trail.steps : null);
      setPlaying(travel.playing);
      setMessage(travel.message);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [travel]);

  // o cursor da faixa de chaves foi posto com a previa noutro momento (play, carregando): traz o node, uma vez.
  // Andar na historia solta o cursor, entao mover o cursor dentro do mesmo node nunca refaz a carga.
  useEffect(() => {
    if (!cursor.node || !selected || !held(selected) || (S().shown === cursor.node && !playing && !gate.waiting)) return;
    resetPlay();
    setPlaying(false);
    put({ seenSel: keyOf(selected, editVersion) });
    win().clearTimeout(debounce.current);
    previewNode(selected, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor.node]);

  // node Camera de ponto selecionado e parado na previa: arrastar e roda mudam o enquadramento dele
  const picked = project && selected ? findNode(project, selected)?.node : null;
  const ready = !playing && selected && shown === refKey(selected) ? selected : null;
  const cameraNode = picked?.type === 'camera' && picked.data.mode === 'point' ? ready : null;
  const cameraKeys = picked?.type === 'animate' && picked.data.target === 'camera' ? ready : null;
  const instant = ready && picked?.type === 'animate' && held(ready) ? cursor.t : null;
  const frame = useMemo(() => (!run ? null : instant === null ? frameOf(run) : frameAt(run, picked!.data, instant)), [run, instant, picked]);

  const t = useMemo(() => uiText(project ?? {}), [project]);
  if (!project) return null;
  const languages = project.languages;
  return (
    <div className="preview-panel" ref={root}>
      <div className="preview-toolbar" onWheel={(e) => { e.currentTarget.scrollLeft += e.deltaY || e.deltaX; }}>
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
              freeCursor();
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
        {!!languages?.list.length && (
          <select className="preview-lang" aria-label="Idioma da prévia" title="Idioma da prévia" value={languages.current ?? languages.base}
            onChange={(e) => useLang.setState({ preview: e.target.value === languages.base ? null : e.target.value })}>
            <option value={languages.base}>{languages.baseName}</option>
            {languages.list.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        )}
        <label className="cps">
          texto
          <input type="range" min={0} max={120} value={cps} onChange={(e) => put({ cps: Number(e.target.value) })} />
        </label>
      </div>
      <div className={`preview-fit ${comfort.reduceMotion ? 'calm' : ''}`}>
      <LoadingNotice gate={gate} t={t} />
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
          highlight={instant !== null && picked?.data.target === 'light' ? frame.light?.source
            : instant !== null && picked?.data.target === 'mask' ? frame.mask?.source : selected}
          guides={guides}
          onCharacterMove={(source, to) => {
            const n = findNode(project, source)?.node;
            if (n?.type === 'showCharacter') place(source, to);
            else if (n?.type === 'moveCharacter') place(source, 'scale' in to ? { ...to, changeScale: true } : to);
            else if (n?.type === 'animate') pose(source, to);
          }}
          onCamera={cameraNode ? (c) => place(cameraNode, { ...c }) : cameraKeys ? (c) => pose(cameraKeys, { ...c }) : undefined}
          onCharacterClick={(source) => select(source, true)}
          onTextMove={(source, x, y) => {
            if (findNode(project, source)?.node.type === 'showText') place(source, { x, y });
          }}
          onLightMove={(source, x, y) => instant !== null && ready ? pose(ready, { x, y }) : place(source, { x, y })}
          onMaskMove={(source, x, y) => instant !== null && ready ? pose(ready, { x, y }) : place(source, { x, y })}
          onTextClick={(source) => select(source, true)}
          cardClock={ticking ? 'run' : 'hold'}
          onAdvance={() => tooSoon() || step({ kind: 'continue' })}
          onChoose={(optionId) => {
            if (tooSoon()) return;
            step({ kind: 'choose', optionId }, { pick: true });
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
