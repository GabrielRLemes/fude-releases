// Modo jogador (D10): roda o grafo de sistema de verdade, com saves/rewind/progresso/configuracoes
// integrados SO pela API de core/systems/api.ts (R1.11).

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { frameImages, upcomingImages } from '../core/assets';
import { allDialogueKeys, bootRef, configOf } from '../core/graph';
import { advance, frameOf, startGame, type AdvanceOutcome } from '../core/interpreter';
import { localize, pickLanguage, relocalize } from '../core/i18n/localize';
import { uiText } from '../core/i18n/ui';
import { validateSaveAgainstProject } from '../core/saveValidation';
import {
  createLanguageChoice,
  createLocalStorage,
  createProgressSystem,
  createRewindSystem,
  createSaveSystem,
  createSettingsSystem,
} from '../core/systems';
import {
  DEFAULT_HUD_CONFIG,
  DEFAULT_PROGRESS_CONFIG,
  DEFAULT_REWIND_CONFIG,
  DEFAULT_SAVE_CONFIG,
  type HudConfig,
  type PlayerSettings,
  type SlotStatus,
  type StorageError,
} from '../core/systems/api';
import { stripMarkup } from '../core/text/markup';
import type { AdvanceInput, Blocker, Frame, Project, RunState, ScreenEffect } from '../core/types';
import { refKey } from '../core/types';
import { Stage } from '../preview/Stage';
import { ImageGate, loadImage, urlsOf, useShownUrl } from '../preview/imageGate';
import { CLICK_GRACE } from '../preview/CardLayer';
import { LoadingNotice } from '../preview/LoadingNotice';
import { useSystemReducedMotion } from '../preview/systemMotion';
import { comfortOf } from '../core/fx/registry';
import { askConfirm } from '../editor/dialogs';
import { sceneAlt, spokenOf } from '../core/a11y';
import { AudioManager, censorSound } from './audio';
import { canClosePlayer, gameKeyOf } from './keys';
import { focusMark, GameScreen, KeysHelp, LanguagePicker, MainMenu, markFocus, moveFocus, type FocusMark } from './screens';

/** o Historico abre na ultima fala */
const toEnd = (el: HTMLElement | null) => { if (el) el.scrollTop = el.scrollHeight; };

type Overlay = 'pause' | 'save' | 'load' | 'settings' | 'log' | 'keys';

interface Props {
  project: Project;
  assetUrl: (assetId: string | null | undefined) => string | null;
  onClose: () => void;
  /** so quando o jogo roda dentro do editor: grava a trilha da partida num arquivo */
  onSaveTrail?: (state: RunState) => boolean;
}

/** motivo no idioma do jogador; em portugues, com o detalhe */
const WHY = { unavailable: 'whyUnavailable', quota: 'whyQuota', corrupt: 'whyCorrupt', incompatible: 'whyIncompatible', notFound: 'whyNotFound' } as const;
const dateIn = (iso: string, lang: string) => {
  try {
    return new Date(iso).toLocaleString(lang);
  } catch { // codigo de idioma escrito a mao no arquivo do projeto
    return new Date(iso).toLocaleString();
  }
};

export function Player(props: Props) {
  // O autosave do editor muda a revisão sem mudar a partida em andamento.
  const [{ project: source, assetUrl }] = useState(props);
  const { onClose, onSaveTrail } = props;
  const sys = useMemo(() => {
    const storage = createLocalStorage();
    const projectId = source.meta.projectId;
    const progressCfg = configOf(source, 'progressConfig', DEFAULT_PROGRESS_CONFIG);
    const progress = createProgressSystem({ storage, projectId, config: progressCfg });
    const keys = allDialogueKeys(source);
    const config = configOf(source, 'saveConfig', DEFAULT_SAVE_CONFIG);
    const saves = createSaveSystem({
      config,
      storage,
      projectId,
      revision: source.meta.revision,
      validate: (rec) => validateSaveAgainstProject(rec, source),
      describe: (st) => ({ sceneName: st.sceneName, progress: progress.percent(keys), lastLine: stripMarkup(st.log.at(-1)?.text ?? '') }),
    });
    return {
      saves,
      progress,
      keys,
      progressCfg,
      rewind: createRewindSystem(configOf(source, 'rewindConfig', DEFAULT_REWIND_CONFIG)),
      settings: createSettingsSystem({ storage, projectId }),
      language: createLanguageChoice({ storage, projectId }),
      hud: configOf<HudConfig>(source, 'hudConfig', DEFAULT_HUD_CONFIG),
      quicksave: config.quicksave,
    };
  }, [source]);

  // Idioma: o mesmo jogo com os textos trocados. Saves, vistos e finais valem em todos.
  const [lang, setLang] = useState(() => pickLanguage(source, sys.language.get(), navigator.languages));
  const project = useMemo(() => localize(source, lang), [source, lang]);
  /** idioma de agora, para o quadro pedido antes da troca e pronto depois dela */
  const live = useRef(project);
  live.current = project;
  const t = useMemo(() => uiText(project), [project]);
  const languages = useMemo(() => {
    const all = source.languages;
    return all ? [{ id: all.base, name: all.baseName }, ...all.list.filter((l) => !l.hidden)] : [];
  }, [source]);
  const shownLang = project.languages?.current ?? source.languages?.base;
  const inPortuguese = (shownLang ?? 'pt').toLowerCase().startsWith('pt');
  const why = (e: Pick<StorageError, 'code' | 'message'>) => (inPortuguese ? e.message : t(WHY[e.code]));
  const slotLabel = (s: SlotStatus) => (s.kind === 'quick' ? t('slotQuick') : t(s.kind === 'manual' ? 'slot' : 'slotAuto', { n: s.slotId.slice(1) }));

  const [run, setRun] = useState<RunState | null>(null);
  const [animKey, setAnimKey] = useState(0);
  const [effects, setEffects] = useState<ScreenEffect[]>([]);
  const [effectsKey, setEffectsKey] = useState(0);
  /** telas abertas por cima do jogo; a de cima e a que se ve, e fechar volta a de baixo */
  const [overlays, setOverlays] = useState<Overlay[]>([]);
  const overlay = overlays.at(-1) ?? null;
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  /** a tela de cima: a sobreposta ou a do grafo de sistema */
  const topScreen = () => stageRef.current?.querySelector('.stage-overlay .player-screen') ?? stageRef.current?.querySelector('.screen-layer .player-screen') ?? null;
  /** onde estava o foco em cada nivel: as telas e o HUD sao desmontados ao abrir outra */
  const marks = useRef<(FocusMark | null)[]>([]);
  const closing = useRef(false);
  const open = (o: Overlay) => {
    if (overlay === o) return;
    marks.current[overlays.length] = markFocus(topScreen() ?? rootRef.current!);
    setOverlays([...overlays, o]);
  };
  const closeTop = () => {
    closing.current = true;
    setOverlays(overlays.slice(0, -1));
  };
  useLayoutEffect(() => {
    if (!closing.current) return;
    closing.current = false;
    const mark = marks.current[overlays.length];
    if (mark) focusMark(topScreen() ?? rootRef.current!, mark);
    else if (!topScreen()) rootRef.current!.focus();
  }, [overlays]);
  /** tecla H: so a cena; qualquer tecla ou clique devolve a interface */
  const [hidden, setHidden] = useState(false);
  const [settings, setSettings] = useState<PlayerSettings>(() => sys.settings.get());
  const [auto, setAuto] = useState(false);
  const [skip, setSkip] = useState(false);
  const [toast, setToast] = useState('');
  const [slotsVersion, setSlotsVersion] = useState(0);
  const [typingDone, setTypingDone] = useState(false);
  /** partida deixada pelo botao Menu do HUD; e o que a tela de salvar (node saveScreen) grava */
  const [suspended, setSuspended] = useState<RunState | null>(null);
  const lastSeenBefore = useRef(false);
  /** Voltar parou num cartao: fica ate o clique, senao o relogio levaria o jogador para a frente de novo */
  const [held, setHeld] = useState(false);
  const systemReduced = useSystemReducedMotion();
  const comfort = useMemo(() => comfortOf(settings, systemReduced), [settings, systemReduced]);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const audio = useMemo(() => new AudioManager((id) => assetUrl(id), () => settingsRef.current), [assetUrl]);
  useEffect(() => () => audio.dispose(), [audio]);

  // Leitor de tela: a fala inteira uma vez por quadro, sem esperar as letras.
  const [spoken, setSpoken] = useState({ n: 0, text: '' });
  const lastFrame = useRef<Frame | undefined>(undefined);
  const tell = (state: RunState) => {
    const frame = frameOf(state);
    const text = [sceneAlt(project, frame, lastFrame.current), spokenOf(project, state)].filter(Boolean).join(' ');
    lastFrame.current = frame;
    setSpoken((s) => ({ n: s.n + 1, text }));
  };

  const say = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? '' : t)), 2500);
  };

  // Quadro so entra com as imagens prontas. Ate la vale o anterior inteiro: progresso, autosave, audio e relogios.
  const [gate] = useState(() => new ImageGate());
  const shownUrl = useShownUrl(project, assetUrl);
  useEffect(() => gate.cancel, [gate]);
  const present = useCallback(
    (state: RunState, commit: () => void) => gate.present(urlsOf(frameImages(project, state), assetUrl), commit),
    [gate, project, assetUrl],
  );
  // adianta as imagens dos proximos trechos
  useEffect(() => {
    if (run) urlsOf(upcomingImages(project, run), assetUrl).forEach(loadImage);
  }, [run, project, assetUrl]);

  /** fala ou cartao ja visto em alguma partida (o skip so passa por esses) */
  const wasSeen = useCallback((b: Blocker | null) =>
    !!b?.ref && (b.kind === 'dialogue' || (b.kind === 'wait' && !!b.card)) && sys.progress.profile().seenDialogues.includes(refKey(b.ref)), [sys]);

  /** aplica um resultado de advance em modo run: sistemas, audio, efeitos. `before` roda junto, na hora de apresentar */
  /** ultima partida com trilha: o menu do fim do jogo nao a apaga */
  const trailed = useRef<RunState | null>(null);
  const track = (state: RunState) => {
    if (state.blocker?.kind !== 'screen') trailed.current = state.route ? state : null;
  };
  const apply = useCallback(
    (r: AdvanceOutcome, before?: () => void) => present(r.state, () => {
      before?.();
      lastSeenBefore.current = wasSeen(r.state.blocker);
      setHeld(false);
      if (r.events.some((e) => e.type === 'newGame')) {
        setSuspended(null);
        sys.rewind.clear();
        audio.dispose();
      }
      const pr = sys.progress.onAdvance(r.events);
      if (!pr.ok) say(t('progressFailed', { why: why(pr.error) }));
      const sv = sys.saves.onAdvance(r.events, r.state);
      if (!sv.ok) say(t('autosaveFailed', { why: why(sv.error) }));
      else if (sv.value) setSlotsVersion((v) => v + 1);
      sys.rewind.push(r.state, r.events);
      audio.handle(r.events);
      const shown = relocalize(live.current, r.state);
      track(shown);
      setRun(shown);
      tell(shown);
      setTypingDone(false);
      setAnimKey((k) => k + 1);
      const fx = r.events.flatMap((e) => (e.type === 'screenEffect' ? [e.effect] : []));
      setEffects(fx);
      if (fx.length) setEffectsKey((k) => k + 1);
    }),
    [sys, audio, present, wasSeen],
  );

  const restore = useCallback(
    (saved: RunState, before?: () => void, hold = false) => {
      const ready = relocalize(project, saved); // gravado noutro idioma
      present(ready, () => {
        const state = relocalize(live.current, ready);
        before?.();
        lastSeenBefore.current = wasSeen(state.blocker);
        setHeld(hold);
        audio.stopTransient();
        track(state);
        setRun(state);
        tell(state);
        setTypingDone(false);
        setAnimKey((k) => k + 1);
        setEffects([]);
        audio.syncMusic(state.music);
      });
    },
    [audio, present, wasSeen, project],
  );

  /** quando o relogio trocou o quadro; um clique colado nisso era para o quadro anterior */
  const timedAt = useRef(-Infinity);
  const tooSoon = () => performance.now() - timedAt.current < CLICK_GRACE;
  const step = useCallback(
    (input: AdvanceInput, timed = false) => {
      if (!run || gate.waiting) return;
      apply(advance(project, run, input), timed ? () => { timedAt.current = performance.now(); } : undefined);
    },
    [run, project, apply, gate],
  );

  // inicio
  useEffect(() => {
    sys.rewind.clear();
    apply(startGame(project));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sys]);

  const loadSlot = useCallback(
    (slotId: string): boolean => {
      const r = sys.saves.load(slotId);
      if (!r.ok) {
        say(t('loadFailed', { why: why(r.error) }));
        return false;
      }
      restore(r.value, () => {
        setSuspended(null);
        sys.rewind.clear(); // R1.9: load limpa a pilha de rewind
        sys.rewind.push(r.value, []);
        setOverlays([]);
        say(t('loaded'));
      });
      return true;
    },
    [sys, restore],
  );

  // tela "continuar" e "sair" resolvidas automaticamente
  const triedContinue = useRef(new Set<string>());
  const [continuePrompt, setContinuePrompt] = useState<'back' | 'close' | null>(null);
  useEffect(() => {
    const b = run?.blocker;
    if (b?.kind !== 'screen' || b.screen !== 'continue') {
      if (b?.kind !== 'wait' || b.card?.manual) triedContinue.current.clear();
      setContinuePrompt(null);
      if (b?.kind === 'screen' && b.screen === 'quit') onClose();
      return;
    }
    // Mais de um Continuar ligado em círculo também precisa parar quando não há save.
    const key = refKey(b.ref);
    if (triedContinue.current.has(key)) return setContinuePrompt('close');
    triedContinue.current.add(key);
    const latest = sys.saves.latest();
    if (latest && latest.status === 'ok' && loadSlot(latest.slotId)) return;
    if (b.buttonId !== undefined) return setContinuePrompt('back');
    say(t('nothingToContinue'));
    step({ kind: 'screen', result: 'none' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);

  // espera automatica
  const waitLeft = useRef(0);
  /** trocar de idioma nao devolve o tempo ja esperado */
  const keepWait = useRef<number | null>(null);
  useEffect(() => {
    waitLeft.current = keepWait.current ?? (run?.blocker?.kind === 'wait' ? run.blocker.seconds * 1000 : 0);
    keepWait.current = null;
  }, [run]);
  const card = run?.blocker?.kind === 'wait' ? run.blocker.card : undefined;
  // cartao que espera o clique: o relogio so corre com o Auto ligado
  const ticking = !overlay && run?.blocker?.kind === 'wait' && (!card || auto || !(card.manual || held));
  useEffect(() => {
    if (!ticking) return;
    const started = performance.now();
    const t = window.setTimeout(() => step({ kind: 'continue' }, true), waitLeft.current);
    return () => {
      window.clearTimeout(t);
      waitLeft.current = Math.max(0, waitLeft.current - (performance.now() - started));
    };
  }, [run, step, ticking]);

  // auto: avanca apos terminar de digitar
  useEffect(() => {
    if (!auto || overlay || hidden || !typingDone || run?.blocker?.kind !== 'dialogue') return;
    const t = window.setTimeout(() => step({ kind: 'continue' }), settings.autoDelay * 1000);
    return () => window.clearTimeout(t);
  }, [auto, overlay, hidden, typingDone, run, step, settings.autoDelay]);

  // skip: pula falas e cartoes ja vistos, e as esperas entre eles; para em escolha ou conteudo novo
  useEffect(() => {
    if (!skip || overlay || hidden) return;
    const b = run?.blocker;
    const pause = b?.kind === 'wait' && !b.card;
    if (!pause && !lastSeenBefore.current) {
      setSkip(false);
      return;
    }
    const t = window.setTimeout(() => step({ kind: 'continue' }), 70);
    return () => window.clearTimeout(t);
  }, [skip, overlay, hidden, run, step]);

  const updateSettings = (patch: Partial<PlayerSettings>) => {
    const r = sys.settings.update(patch);
    if (r.ok) {
      settingsRef.current = r.value;
      setSettings(r.value);
      audio.refreshVolumes();
    } else say(t('settingsFailed', { why: why(r.error) }));
  };

  /** troca os textos do quadro que esta na tela, sem avancar nem repetir entrada */
  const pickLang = (id: string) => {
    const next = localize(source, id);
    if (next === project) return;
    const r = sys.language.set(id);
    if (!r.ok) say(t('settingsFailed', { why: why(r.error) }));
    const left = waitLeft.current;
    setLang(id);
    const now = run && relocalize(next, run);
    setRun(now);
    if (now) setSpoken((s) => ({ n: s.n + 1, text: spokenOf(next, now) ?? '' }));
    keepWait.current = left;
  };

  const inStory = !!run?.blocker && ['dialogue', 'choice', 'wait'].includes(run.blocker.kind);
  const playing = inStory || run?.blocker?.kind === 'end';

  const rewind = () => {
    const st = sys.rewind.rewind();
    if (st) restore(st, undefined, true);
  };

  // teclado do jogo inteiro. So um ouvinte, sempre com o estado do momento
  // o foco mora no jogo enquanto ele esta aberto: o editor continua montado por baixo
  useLayoutEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    if (!rootRef.current!.contains(before)) rootRef.current!.focus();
    return () => before?.focus?.();
  }, []);
  const onKey = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    const control = target?.closest?.<HTMLElement>('button, input, select, textarea, a, [contenteditable="true"]');
    const enter = e.key === 'Enter' || e.key === ' ';
    // tecla segurada nao aciona nada: ao avancar, ela escolheria sozinha na escolha seguinte
    if (e.repeat && enter) return e.preventDefault();
    if (document.querySelector('.dialog-backdrop')) return; // pergunta do editor por cima
    if (hidden) {
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
      e.preventDefault();
      return setHidden(false);
    }
    const slider = control instanceof HTMLInputElement && control.type === 'range';
    // o Historico rola com as setas; na ponta, a seta segue para o botao
    if (target?.matches?.('.log-list') && (e.key === 'ArrowUp' ? target.scrollTop > 0 : e.key === 'ArrowDown' && target.scrollTop + target.clientHeight < target.scrollHeight - 1)) return;
    if (slider && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return; // muda o valor
    const typing = !!control && !slider && !control.matches('button, a, input[type=checkbox]');
    if (e.key === 'Tab' && !e.defaultPrevented) { // tela aberta ja prendeu o dela
      e.preventDefault();
      moveFocus(topScreen() ?? rootRef.current, e.shiftKey ? -1 : 1);
      return;
    }
    const key = gameKeyOf(e, typing);
    if (key === null) return;
    const screen = run?.blocker?.kind === 'screen' ? run.blocker : null;
    const free = playing && !overlay;
    const done = () => e.preventDefault();
    if (key === 'advance') {
      if (control || !free) return; // o controle em foco recebe a tecla
      done();
      stageRef.current?.querySelector('.stage')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    } else if (key === 'prev' || key === 'next') {
      const root = stageRef.current;
      const scope = topScreen() ?? root?.querySelector('.choices') ?? root?.querySelector('.hud, .dialogue-hud');
      if (moveFocus(scope ?? null, key === 'next' ? 1 : -1)) done();
    } else if (key === 'escape') {
      done();
      if (overlay) closeTop();
      else if (control?.closest('.hud, .dialogue-hud, .player-bar')) control.blur();
      else if (playing) open('pause');
      else if (screen?.screen === 'continue' && continuePrompt === 'back') step({ kind: 'screen', result: 'none' });
      else if (screen && screen.results.some((r) => r.id === 'back')) step({ kind: 'screen', result: 'back' });
      else onClose();
    } else if (key === 'help') {
      done();
      open('keys');
    } else if (free) {
      done();
      if (key === 'back') sys.hud.rewind && sys.rewind.canRewind() && rewind();
      else if (key === 'auto') sys.hud.auto && setAuto((a) => !a);
      else if (key === 'skip') sys.hud.skip && setSkip((s) => !s);
      else if (key === 'log') sys.hud.log && open('log');
      else if (key === 'hide') setHidden(true);
      else if (typeof key === 'object') stageRef.current?.querySelectorAll<HTMLButtonElement>('.choice-btn')[key.option]?.click();
    }
  };
  const onKeyRef = useRef(onKey);
  onKeyRef.current = onKey;
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onKeyRef.current(e);
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, []);

  // ------------------------------------------------------------ telas

  const slots = useMemo(() => sys.saves.listSlots(), [sys, slotsVersion, overlay, run?.blocker?.kind]); // eslint-disable-line react-hooks/exhaustive-deps

  // o que salvar: a partida em andamento (HUD) ou a suspensa (tela de salvar no grafo de sistema)
  const saveTarget = inStory ? run : run?.blocker?.kind === 'screen' && run.blocker.screen === 'save' ? suspended : null;

  const renderSlots = (mode: 'save' | 'load', onBack: () => void) => (
    <GameScreen key={mode} label={t(mode)}>
      <h2>{t(mode)}</h2>
      {mode === 'save' && !saveTarget && <p className="muted">{t('noRun')}</p>}
      <div className={`slot-grid slots-${sys.hud.slotLayout}`}>
        {slots
          .filter((s) => mode === 'load' || s.kind !== 'auto')
          .map((s) => {
            const disabled = mode === 'load' ? s.status !== 'ok' : !saveTarget;
            return (
              <button
                key={s.slotId}
                className={`slot slot-${s.status}`}
                disabled={disabled}
                onClick={() => {
                  if (mode === 'load') loadSlot(s.slotId);
                  else if (saveTarget) {
                    const r = sys.saves.save(s.slotId, saveTarget);
                    if (r.ok) {
                      say(t('saved', { slot: slotLabel(s) }));
                      setSlotsVersion((v) => v + 1);
                    } else say(t('saveFailed', { why: why(r.error) }));
                  }
                }}
              >
                <strong>{slotLabel(s)}</strong>
                {s.status === 'ok' && (
                  <>
                    <span>{s.meta.sceneName ?? '—'} · {s.meta.progress}%</span>
                    <small>{dateIn(s.meta.savedAt, shownLang ?? 'pt-BR')}</small>
                    <em>{s.meta.lastLine.slice(0, 60)}</em>
                  </>
                )}
                {s.status === 'empty' && <span className="muted">{t('slotEmpty')}</span>}
                {s.status === 'incompatible' && <span className="warn">{t('slotIncompatible', { why: why({ code: 'incompatible', message: s.reason }) })}</span>}
                {s.status === 'corrupt' && <span className="warn">{t('slotCorrupt', { why: why({ code: 'corrupt', message: s.reason }) })}</span>}
              </button>
            );
          })}
      </div>
      <button className="menu-btn" onClick={onBack}>
        {t('back')}
      </button>
    </GameScreen>
  );

  // caixa de marcar nativa so responde a Espaco; aqui Enter tambem alterna
  const toggleOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (!e.repeat) e.currentTarget.click();
  };

  const renderSettings = (onBack: () => void, show: Record<string, unknown>) => (
    <GameScreen key="settings" label={t('settings')}>
      <h2>{t('settings')}</h2>
      <div className="settings-form">
        {languages.length > 1 && (
          <div className="settings-language">
            {t('language')}
            <LanguagePicker options={languages} current={shownLang!} label={t('language')} onPick={pickLang} />
          </div>
        )}
        {show.showTextSpeed === true && (
          <label>
            {t('textSpeed')} ({settings.textSpeed === 0 ? t('textInstant') : t('textPerSecond', { n: settings.textSpeed })})
            <input type="range" min={0} max={120} value={settings.textSpeed} onChange={(e) => updateSettings({ textSpeed: Number(e.target.value) })} />
          </label>
        )}
        {show.showAutoDelay === true && (
          <label>
            {t('autoDelay')} ({settings.autoDelay.toFixed(1)}s)
            <input type="range" min={0} max={6} step={0.1} value={settings.autoDelay} onChange={(e) => updateSettings({ autoDelay: Number(e.target.value) })} />
          </label>
        )}
        {/* sempre disponivel, como o conforto: ler bem nao depende do que o autor mostra */}
        <label className="settings-size">
          {t('textSize')} ({Math.round(settings.textScale * 100)}%)
          <input type="range" min={0.8} max={1.6} step={0.1} value={settings.textScale} onChange={(e) => updateSettings({ textScale: Number(e.target.value) })} />
          <span className="settings-sample">{t('textSample')}</span>
        </label>
        {show.showVolumes === true &&
          (['masterVolume', 'musicVolume', 'sfxVolume', 'voiceVolume'] as const).map((k) => (
            <label key={k}>
              {t(({ masterVolume: 'volumeMaster', musicVolume: 'volumeMusic', sfxVolume: 'volumeSfx', voiceVolume: 'volumeVoice' } as const)[k])} ({Math.round(settings[k] * 100)}%)
              <input type="range" min={0} max={1} step={0.05} value={settings[k]} onChange={(e) => updateSettings({ [k]: Number(e.target.value) })} />
            </label>
          ))}
        {/* conforto (etapa 6): sempre disponivel, nao depende das opcoes que o autor mostra */}
        <label className="settings-check" title={t('reduceMotionTip')}>
          <input type="checkbox" checked={settings.motion === 0 || systemReduced} disabled={systemReduced} onKeyDown={toggleOnEnter}
            onChange={(e) => updateSettings({ motion: e.target.checked ? 0 : 1 })} />
          {t('reduceMotion')}{systemReduced ? ` (${t('bySystem')})` : ''}
        </label>
        <label className="settings-check" title={t('noFlashesTip')}>
          <input type="checkbox" checked={comfort.noFlashes} disabled={comfort.reduceMotion} onKeyDown={toggleOnEnter}
            onChange={(e) => updateSettings({ flashes: e.target.checked ? 0 : 1 })} />
          {t('noFlashes')}{comfort.reduceMotion ? ` (${t('inReduceMotion')})` : ''}
        </label>
        <label className="settings-check" title={t('solidBoxTip')}>
          <input type="checkbox" checked={settings.solidBox === 1} onKeyDown={toggleOnEnter} onChange={(e) => updateSettings({ solidBox: e.target.checked ? 1 : 0 })} />
          {t('solidBox')}
        </label>
        <label className="settings-check" title={t('plainFontTip')}>
          <input type="checkbox" checked={settings.plainFont === 1} onKeyDown={toggleOnEnter} onChange={(e) => updateSettings({ plainFont: e.target.checked ? 1 : 0 })} />
          {t('plainFont')}
        </label>
        <button className="link" onClick={() => open('keys')}>{t('gameKeys')} (F1)</button>
        <button
          className="link"
          onClick={async () => {
            if (await askConfirm(t('resetAsk'), t('erase'), true, t('cancel'))) {
              const r = sys.progress.reset();
              say(r.ok ? t('erased') : t('failed', { why: why(r.error) }));
            }
          }}
        >
          {t('resetProgress')}
        </button>
      </div>
      <button className="menu-btn" onClick={onBack}>
        {t('back')}
      </button>
    </GameScreen>
  );

  const renderScreen = (b: Extract<Blocker, { kind: 'screen' }>) => {
    const back = () => step({ kind: 'screen', result: 'back' });
    switch (b.screen) {
      case 'mainMenu': {
        return (
          <MainMenu key="mainMenu" title={String(b.data.title ?? '')} label={t('mainMenu')} buttons={b.results} hud={sys.hud} background={shownUrl(b.data.backgroundAssetId as string | null)}
            onPick={(result) => step({ kind: 'screen', result })}>
            {sys.progressCfg.showInMenu && <div className="progress">{t('progress', { percent: sys.progress.percent(sys.keys), endings: sys.progress.profile().endings.length })}</div>}
            {languages.length > 1 && <LanguagePicker options={languages} current={shownLang!} label={t('language')} onPick={pickLang} />}
          </MainMenu>
        );
      }
      case 'load':
        return renderSlots('load', back);
      case 'save':
        return renderSlots('save', back);
      case 'settings':
        return renderSettings(back, b.data);
      case 'continue':
        if (!continuePrompt) return <div className="player-screen">…</div>;
        return (
          <GameScreen label={t('continue')}>
            <h2>{t('nothingToContinue')}</h2>
            {continuePrompt === 'back'
              ? <button className="menu-btn" onClick={() => step({ kind: 'screen', result: 'none' })}>{t('back')}</button>
              : <button className="menu-btn" onClick={onClose}>{t('closeGame')}</button>}
          </GameScreen>
        );
      default:
        return <div className="player-screen">…</div>;
    }
  };

  const toMenu = () => {
    // a partida fica suspensa: a tela de salvar do menu pode grava-la
    apply(startGame(project), () => {
      if (inStory && run) setSuspended(run);
      setOverlays([]);
      sys.rewind.clear();
      audio.dispose();
    });
  };
  const overlayNode = (() => {
    if (overlay === 'keys') return <KeysHelp t={t} onBack={closeTop} />;
    if (overlay === 'pause')
      return (
        <GameScreen key="pause" label={t('pause')}>
          <h2>{t('pause')}</h2>
          <button className="menu-btn" onClick={closeTop}>{t('continue')}</button>
          {sys.hud.save && inStory && <button className="menu-btn" onClick={() => open('save')}>{t('save')}</button>}
          {sys.hud.load && <button className="menu-btn" onClick={() => open('load')}>{t('load')}</button>}
          {sys.hud.log && <button className="menu-btn" onClick={() => open('log')}>{t('history')}</button>}
          {/* sempre aqui: o conforto de leitura nao depende dos botoes que o autor mostra */}
          <button className="menu-btn" onClick={() => open('settings')}>{t('settings')}</button>
          <button className="menu-btn" onClick={toMenu}>{t('mainMenu')}</button>
        </GameScreen>
      );
    if (overlay === 'save' || overlay === 'load') return renderSlots(overlay, closeTop);
    if (overlay === 'settings')
      return renderSettings(closeTop, { showTextSpeed: true, showAutoDelay: true, showVolumes: true });
    if (overlay === 'log')
      return (
        <GameScreen key="log" label={t('history')} className="log">
          <h2>{t('history')}</h2>
          <div className="log-list" tabIndex={0} role="log" aria-live="off" aria-label={t('logLabel')} ref={toEnd}>
            {run?.log.map((l, i) => (
              <p key={i}>
                {l.speakerName && sys.hud.speakerStyle !== 'hidden' && <strong>{l.speakerName}: </strong>}
                {stripMarkup(l.text)}
              </p>
            ))}
          </div>
          <button className="menu-btn" onClick={closeTop}>
            {t('back')}
          </button>
        </GameScreen>
      );
    return null;
  })();

  const hud = inStory && !overlay && (
    <>
      {sys.hud.rewind && (
        <button
          aria-label={t('rewindLabel')}
          disabled={!sys.rewind.canRewind()}
          onClick={rewind}
        >
          {t('hudRewind')}
        </button>
      )}
      {sys.hud.auto && (
        <button className={auto ? 'on' : ''} aria-pressed={auto} onClick={() => setAuto((a) => !a)}>
          {t('hudAuto')}
        </button>
      )}
      {sys.hud.skip && (
        <button className={skip ? 'on' : ''} aria-pressed={skip} aria-label={t('skipLabel')} onClick={() => setSkip((s) => !s)}>
          {t('hudSkip')}
        </button>
      )}
      {sys.hud.log && <button aria-label={t('history')} onClick={() => open('log')}>{t('hudLog')}</button>}
      {sys.hud.save && <button onClick={() => open('save')}>{t('save')}</button>}
      {sys.hud.load && <button onClick={() => open('load')}>{t('load')}</button>}
      {sys.hud.quicksave && sys.quicksave && (
        <>
          <button
            aria-label={t('quickSaveLabel')}
            onClick={() => {
              if (!run) return;
              const r = sys.saves.quicksave(run);
              say(r.ok ? t('quickSaved') : t('failed', { why: why(r.error) }));
              setSlotsVersion((v) => v + 1);
            }}
          >
            {t('hudQuickSave')}
          </button>
          <button
            aria-label={t('quickLoadLabel')}
            onClick={() => {
              const r = sys.saves.quickload();
              if (r.ok) {
                restore(r.value, () => {
                  setSuspended(null);
                  sys.rewind.clear();
                  sys.rewind.push(r.value, []);
                  say(t('quickLoaded'));
                });
              } else say(t('quickLoadFailed', { why: why(r.error) }));
            }}
          >
            {t('hudQuickLoad')}
          </button>
        </>
      )}
      {sys.hud.settings && <button aria-label={t('settings')} onClick={() => open('settings')}>{t('hudSettings')}</button>}
      <button onClick={toMenu}>{t('hudMenu')}</button>
    </>
  );

  return (
    <div ref={rootRef} tabIndex={-1} className="player">
      <div className="player-bar">
        <span>▶ Jogando: {source.meta.title}</span>
        {onSaveTrail && (
          <button className="push" disabled={!trailed.current} onClick={() => trailed.current && say(onSaveTrail(trailed.current) ? 'Trilha pronta: escolha onde guardar.' : 'Esta partida é longa demais para virar trilha.')}
            title={trailed.current ? 'Grava as escolhas desta partida num arquivo .fudetrilha, para abrir no painel Finais. Não leva textos nem dados seus' : 'Esta partida não tem trilha: comece um Novo jogo'}>
            Salvar trilha
          </button>
        )}
        <button onClick={(e) => { if (canClosePlayer(e.detail)) onClose(); }}>Fechar o jogo</button>
      </div>
      <div className="sr-only" role="status">{toast}</div>
      {/* so texto: fica fora do palco, que sai da leitura enquanto uma tela esta aberta */}
      <div className="sr-only" aria-live="polite" aria-atomic="true"><span key={spoken.n}>{spoken.text}</span></div>
      <div ref={stageRef} lang={shownLang} className={`player-stage ${comfort.reduceMotion ? 'calm' : ''} ${settings.solidBox ? 'read-solid' : ''} ${settings.plainFont ? 'read-plain' : ''} ${hidden ? 'ui-hidden' : ''}`}
        onClickCapture={(e) => {
          if (hidden) {
            e.stopPropagation();
            setHidden(false);
          } else if (e.detail > 0) (e.target as Element).closest<HTMLElement>('.hud button, .dialogue-hud button')?.blur(); // Espaco volta a avancar, em vez de repetir o botao
        }}>
        <LoadingNotice gate={gate} t={t} />
        {run && (
          <Stage
            project={project}
            frame={frameOf(run)}
            animKey={animKey}
            screenEffects={effects}
            effectsKey={effectsKey}
            skip={skip}
            onCensor={censorSound(audio, run.blocker, sys.hud.censorAssetId, skip)}
            cps={skip ? 0 : settings.textSpeed}
            comfort={comfort}
            textScale={settings.textScale}
            reading={`${settings.solidBox}${settings.plainFont}`}
            assetUrl={shownUrl}
            cardClock={overlay ? 'pause' : ticking ? 'run' : 'hold'}
            onAdvance={() => tooSoon() || step({ kind: 'continue' })}
            onMenu={bootRef(project) ? toMenu : undefined}
            onChoose={(optionId) => tooSoon() || step({ kind: 'choose', optionId })}
            onScreen={(result) => step({ kind: 'screen', result })}
            onTypingDone={() => setTypingDone(true)}
            renderScreen={renderScreen}
            spokenAside
            modal={!!overlay}
            hud={hud || undefined}
            overlay={
              <>
                {overlayNode}
                {toast && <div className="toast" aria-hidden="true">{toast}</div>}
              </>
            }
          />
        )}
      </div>
    </div>
  );
}
