// Modo jogador (D10): roda o grafo de sistema de verdade, com saves/rewind/progresso/configuracoes
// integrados SO pela API de core/systems/api.ts (R1.11).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { frameImages, upcomingImages } from '../core/assets';
import { allDialogueKeys, configOf } from '../core/graph';
import { advance, frameOf, startGame, type AdvanceOutcome } from '../core/interpreter';
import { validateSaveAgainstProject } from '../core/saveValidation';
import {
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
} from '../core/systems/api';
import { stripMarkup } from '../core/text/markup';
import type { AdvanceInput, Blocker, Project, RunState, ScreenEffect } from '../core/types';
import { refKey } from '../core/types';
import { Stage } from '../preview/Stage';
import { ImageGate, loadImage, urlsOf, useShownUrl } from '../preview/imageGate';
import { CLICK_GRACE } from '../preview/CardLayer';
import { LoadingNotice } from '../preview/LoadingNotice';
import { useSystemReducedMotion } from '../preview/systemMotion';
import { comfortOf } from '../core/fx/registry';
import { askConfirm } from '../editor/dialogs';
import { AudioManager } from './audio';

type Overlay = null | 'save' | 'load' | 'settings' | 'log';

interface Props {
  project: Project;
  assetUrl: (assetId: string | null | undefined) => string | null;
  onClose: () => void;
  /** so quando o jogo roda dentro do editor: grava a trilha da partida num arquivo */
  onSaveTrail?: (state: RunState) => boolean;
}

const slotLabel = (s: SlotStatus) => (s.kind === 'manual' ? `Slot ${s.slotId.slice(1)}` : s.kind === 'auto' ? `Auto ${s.slotId.slice(1)}` : 'Quicksave');

export function Player(props: Props) {
  // O autosave do editor muda a revisão sem mudar a partida em andamento.
  const [{ project, assetUrl }] = useState(props);
  const { onClose, onSaveTrail } = props;
  const sys = useMemo(() => {
    const storage = createLocalStorage();
    const projectId = project.meta.projectId;
    const progressCfg = configOf(project, 'progressConfig', DEFAULT_PROGRESS_CONFIG);
    const progress = createProgressSystem({ storage, projectId, config: progressCfg });
    const keys = allDialogueKeys(project);
    const saves = createSaveSystem({
      config: configOf(project, 'saveConfig', DEFAULT_SAVE_CONFIG),
      storage,
      projectId,
      revision: project.meta.revision,
      validate: (rec) => validateSaveAgainstProject(rec, project),
      describe: (st) => ({ sceneName: st.sceneName, progress: progress.percent(keys), lastLine: stripMarkup(st.log.at(-1)?.text ?? '') }),
    });
    return {
      saves,
      progress,
      keys,
      progressCfg,
      rewind: createRewindSystem(configOf(project, 'rewindConfig', DEFAULT_REWIND_CONFIG)),
      settings: createSettingsSystem({ storage, projectId }),
      hud: configOf<HudConfig>(project, 'hudConfig', DEFAULT_HUD_CONFIG),
    };
  }, [project]);

  const [run, setRun] = useState<RunState | null>(null);
  const [animKey, setAnimKey] = useState(0);
  const [effects, setEffects] = useState<ScreenEffect[]>([]);
  const [effectsKey, setEffectsKey] = useState(0);
  const [overlay, setOverlay] = useState<Overlay>(null);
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
      if (!pr.ok) say(`Progresso não foi salvo: ${pr.error.message}`);
      const sv = sys.saves.onAdvance(r.events, r.state);
      if (!sv.ok) say(`Autosave falhou: ${sv.error.message}`);
      else if (sv.value) setSlotsVersion((v) => v + 1);
      sys.rewind.push(r.state, r.events);
      audio.handle(r.events);
      track(r.state);
      setRun(r.state);
      setTypingDone(false);
      setAnimKey((k) => k + 1);
      const fx = r.events.flatMap((e) => (e.type === 'screenEffect' ? [e.effect] : []));
      setEffects(fx);
      if (fx.length) setEffectsKey((k) => k + 1);
    }),
    [sys, audio, present, wasSeen],
  );

  const restore = useCallback(
    (state: RunState, before?: () => void, hold = false) => present(state, () => {
      before?.();
      lastSeenBefore.current = wasSeen(state.blocker);
      setHeld(hold);
      audio.stopTransient();
      track(state);
      setRun(state);
      setTypingDone(false);
      setAnimKey((k) => k + 1);
      setEffects([]);
      audio.syncMusic(state.music);
    }),
    [audio, present, wasSeen],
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
        say(`Não foi possível carregar: ${r.error.message}`);
        return false;
      }
      restore(r.value, () => {
        setSuspended(null);
        sys.rewind.clear(); // R1.9: load limpa a pilha de rewind
        sys.rewind.push(r.value, []);
        setOverlay(null);
        say('Jogo carregado.');
      });
      return true;
    },
    [sys, restore],
  );

  // tela "continuar" e "sair" resolvidas automaticamente
  useEffect(() => {
    const b = run?.blocker;
    if (b?.kind !== 'screen') return;
    if (b.screen === 'continue') {
      const latest = sys.saves.latest();
      if (!(latest && latest.status === 'ok' && loadSlot(latest.slotId))) {
        say('Nenhum save para continuar.');
        step({ kind: 'screen', result: 'none' });
      }
    } else if (b.screen === 'quit') onClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);

  // espera automatica
  const waitLeft = useRef(0);
  useEffect(() => {
    waitLeft.current = run?.blocker?.kind === 'wait' ? run.blocker.seconds * 1000 : 0;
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
    if (!auto || overlay || !typingDone || run?.blocker?.kind !== 'dialogue') return;
    const t = window.setTimeout(() => step({ kind: 'continue' }), settings.autoDelay * 1000);
    return () => window.clearTimeout(t);
  }, [auto, overlay, typingDone, run, step, settings.autoDelay]);

  // skip: pula falas e cartoes ja vistos, e as esperas entre eles; para em escolha ou conteudo novo
  useEffect(() => {
    if (!skip || overlay) return;
    const b = run?.blocker;
    const pause = b?.kind === 'wait' && !b.card;
    if (!pause && !lastSeenBefore.current) {
      setSkip(false);
      return;
    }
    const t = window.setTimeout(() => step({ kind: 'continue' }), 70);
    return () => window.clearTimeout(t);
  }, [skip, overlay, run, step]);

  // teclado
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (overlay) setOverlay(null);
        else onClose();
      } else if ((e.key === ' ' || e.key === 'Enter') && !overlay) {
        // controle focado (botao, caixa, campo) recebe a tecla normalmente
        if ((e.target as HTMLElement | null)?.closest?.('button, input, select, textarea, a, [contenteditable="true"]')) return;
        e.preventDefault();
        document.querySelector('.player .stage')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [overlay, onClose]);

  const updateSettings = (patch: Partial<PlayerSettings>) => {
    const r = sys.settings.update(patch);
    if (r.ok) {
      settingsRef.current = r.value;
      setSettings(r.value);
      audio.refreshVolumes();
    } else say(`Configuração não salva: ${r.error.message}`);
  };

  const inStory = run?.blocker && ['dialogue', 'choice', 'wait'].includes(run.blocker.kind);

  // ------------------------------------------------------------ telas

  const slots = useMemo(() => sys.saves.listSlots(), [sys, slotsVersion, overlay, run?.blocker?.kind]); // eslint-disable-line react-hooks/exhaustive-deps

  // o que salvar: a partida em andamento (HUD) ou a suspensa (tela de salvar no grafo de sistema)
  const saveTarget = inStory ? run : run?.blocker?.kind === 'screen' && run.blocker.screen === 'save' ? suspended : null;

  const renderSlots = (mode: 'save' | 'load', onBack: () => void) => (
    <div className="player-screen">
      <h2>{mode === 'save' ? 'Salvar' : 'Carregar'}</h2>
      {mode === 'save' && !saveTarget && <p className="muted">Nenhuma partida em andamento. Use “Menu” no jogo para voltar aqui com a partida suspensa.</p>}
      <div className="slot-grid">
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
                      say(`Salvo em ${slotLabel(s)}.`);
                      setSlotsVersion((v) => v + 1);
                    } else say(`Falha ao salvar: ${r.error.message}`);
                  }
                }}
              >
                <strong>{slotLabel(s)}</strong>
                {s.status === 'ok' && (
                  <>
                    <span>{s.meta.sceneName ?? '—'} · {s.meta.progress}%</span>
                    <small>{new Date(s.meta.savedAt).toLocaleString()}</small>
                    <em>{s.meta.lastLine.slice(0, 60)}</em>
                  </>
                )}
                {s.status === 'empty' && <span className="muted">vazio</span>}
                {s.status === 'incompatible' && <span className="warn">incompatível: {s.reason}</span>}
                {s.status === 'corrupt' && <span className="warn">corrompido: {s.reason}</span>}
              </button>
            );
          })}
      </div>
      <button className="menu-btn" onClick={onBack}>
        Voltar
      </button>
    </div>
  );

  // caixa de marcar nativa so responde a Espaco; aqui Enter tambem alterna
  const toggleOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (!e.repeat) e.currentTarget.click();
  };

  const renderSettings = (onBack: () => void, show: Record<string, unknown>) => (
    <div className="player-screen">
      <h2>Configurações</h2>
      <div className="settings-form">
        {show.showTextSpeed === true && (
          <label>
            Velocidade do texto ({settings.textSpeed === 0 ? 'instantâneo' : `${settings.textSpeed} car/s`})
            <input type="range" min={0} max={120} value={settings.textSpeed} onChange={(e) => updateSettings({ textSpeed: Number(e.target.value) })} />
          </label>
        )}
        {show.showAutoDelay === true && (
          <label>
            Tempo do modo auto ({settings.autoDelay.toFixed(1)}s)
            <input type="range" min={0} max={6} step={0.1} value={settings.autoDelay} onChange={(e) => updateSettings({ autoDelay: Number(e.target.value) })} />
          </label>
        )}
        {/* sempre disponivel, como o conforto: ler bem nao depende do que o autor mostra */}
        <label className="settings-size">
          Tamanho do texto ({Math.round(settings.textScale * 100)}%)
          <input type="range" min={0.8} max={1.6} step={0.1} value={settings.textScale} onChange={(e) => updateSettings({ textScale: Number(e.target.value) })} />
          <span className="settings-sample">Assim fica a fala.</span>
        </label>
        {show.showVolumes === true &&
          (['masterVolume', 'musicVolume', 'sfxVolume', 'voiceVolume'] as const).map((k) => (
            <label key={k}>
              {{ masterVolume: 'Volume geral', musicVolume: 'Música', sfxVolume: 'Efeitos', voiceVolume: 'Voz' }[k]} ({Math.round(settings[k] * 100)}%)
              <input type="range" min={0} max={1} step={0.05} value={settings[k]} onChange={(e) => updateSettings({ [k]: Number(e.target.value) })} />
            </label>
          ))}
        {/* conforto (etapa 6): sempre disponivel, nao depende das opcoes que o autor mostra */}
        <label className="settings-check" title="Para tremores, efeitos em loop e transições animadas">
          <input type="checkbox" checked={settings.motion === 0 || systemReduced} disabled={systemReduced} onKeyDown={toggleOnEnter}
            onChange={(e) => updateSettings({ motion: e.target.checked ? 0 : 1 })} />
          Reduzir movimento{systemReduced ? ' (ativado pelo sistema)' : ''}
        </label>
        <label className="settings-check" title="Troca clarões e piscadas por uma cor fixa">
          <input type="checkbox" checked={comfort.noFlashes} disabled={comfort.reduceMotion} onKeyDown={toggleOnEnter}
            onChange={(e) => updateSettings({ flashes: e.target.checked ? 0 : 1 })} />
          Sem flashes{comfort.reduceMotion ? ' (incluído em reduzir movimento)' : ''}
        </label>
        <button
          className="link"
          onClick={async () => {
            if (await askConfirm('Apagar o progresso (falas vistas e finais) deste jogo?', 'Apagar')) {
              const r = sys.progress.reset();
              say(r.ok ? 'Progresso apagado.' : `Falha: ${r.error.message}`);
            }
          }}
        >
          Resetar progresso
        </button>
      </div>
      <button className="menu-btn" onClick={onBack}>
        Voltar
      </button>
    </div>
  );

  const renderScreen = (b: Extract<Blocker, { kind: 'screen' }>) => {
    const back = () => step({ kind: 'screen', result: 'back' });
    switch (b.screen) {
      case 'mainMenu': {
        const bg = shownUrl(b.data.backgroundAssetId as string | null);
        return (
          <div className="player-screen main-menu" style={bg ? { backgroundImage: `url("${bg}")` } : undefined}>
            <h1>{String(b.data.title ?? '')}</h1>
            {b.results.map((r) => (
              <button key={r.id} className="menu-btn" onClick={() => step({ kind: 'screen', result: r.id })}>
                {r.label}
              </button>
            ))}
            {sys.progressCfg.showInMenu && <div className="progress">Progresso: {sys.progress.percent(sys.keys)}% · Finais: {sys.progress.profile().endings.length}</div>}
          </div>
        );
      }
      case 'load':
        return renderSlots('load', back);
      case 'save':
        return renderSlots('save', back);
      case 'settings':
        return renderSettings(back, b.data);
      default:
        return <div className="player-screen">…</div>;
    }
  };

  const overlayNode = (() => {
    if (overlay === 'save' || overlay === 'load') return renderSlots(overlay, () => setOverlay(null));
    if (overlay === 'settings')
      return renderSettings(() => setOverlay(null), { showTextSpeed: true, showAutoDelay: true, showVolumes: true });
    if (overlay === 'log')
      return (
        <div className="player-screen log">
          <h2>Histórico</h2>
          <div className="log-list">
            {run?.log.map((l, i) => (
              <p key={i}>
                {l.speakerName && <strong>{l.speakerName}: </strong>}
                {stripMarkup(l.text)}
              </p>
            ))}
          </div>
          <button className="menu-btn" onClick={() => setOverlay(null)}>
            Voltar
          </button>
        </div>
      );
    return null;
  })();

  const hud = inStory && !overlay && (
    <>
      {sys.hud.rewind && (
        <button
          disabled={!sys.rewind.canRewind()}
          onClick={() => {
            const st = sys.rewind.rewind();
            if (st) restore(st, undefined, true);
          }}
        >
          ⏪ Voltar
        </button>
      )}
      {sys.hud.auto && (
        <button className={auto ? 'on' : ''} onClick={() => setAuto((a) => !a)}>
          Auto
        </button>
      )}
      {sys.hud.skip && (
        <button className={skip ? 'on' : ''} onClick={() => setSkip((s) => !s)}>
          Skip
        </button>
      )}
      {sys.hud.log && <button onClick={() => setOverlay('log')}>Log</button>}
      {sys.hud.save && <button onClick={() => setOverlay('save')}>Salvar</button>}
      {sys.hud.load && <button onClick={() => setOverlay('load')}>Carregar</button>}
      {sys.hud.quicksave && (
        <>
          <button
            onClick={() => {
              if (!run) return;
              const r = sys.saves.quicksave(run);
              say(r.ok ? 'Quicksave feito.' : `Falha: ${r.error.message}`);
              setSlotsVersion((v) => v + 1);
            }}
          >
            Q.Save
          </button>
          <button
            onClick={() => {
              const r = sys.saves.quickload();
              if (r.ok) {
                restore(r.value, () => {
                  setSuspended(null);
                  sys.rewind.clear();
                  sys.rewind.push(r.value, []);
                  say('Quickload.');
                });
              } else say(`Sem quicksave: ${r.error.message}`);
            }}
          >
            Q.Load
          </button>
        </>
      )}
      {sys.hud.settings && <button onClick={() => setOverlay('settings')}>Config</button>}
      <button
        onClick={() => {
          // a partida fica suspensa: a tela de salvar do menu pode grava-la
          apply(startGame(project), () => {
            if (inStory && run) setSuspended(run);
            sys.rewind.clear();
            audio.dispose();
          });
        }}
      >
        Menu
      </button>
    </>
  );

  return (
    <div className="player">
      <div className="player-bar">
        <span>▶ Jogando: {project.meta.title}</span>
        {onSaveTrail && (
          <button className="push" disabled={!trailed.current} onClick={() => trailed.current && say(onSaveTrail(trailed.current) ? 'Trilha pronta: escolha onde guardar.' : 'Esta partida é longa demais para virar trilha.')}
            title={trailed.current ? 'Grava as escolhas desta partida num arquivo .fudetrilha, para abrir no painel Finais. Não leva textos nem dados seus' : 'Esta partida não tem trilha: comece um Novo jogo'}>
            Salvar trilha
          </button>
        )}
        <button onClick={onClose}>Fechar (Esc)</button>
      </div>
      <div className={`player-stage ${comfort.reduceMotion ? 'calm' : ''}`}>
        <LoadingNotice gate={gate} />
        {run && (
          <Stage
            project={project}
            frame={frameOf(run)}
            animKey={animKey}
            screenEffects={effects}
            effectsKey={effectsKey}
            cps={skip ? 0 : settings.textSpeed}
            comfort={comfort}
            textScale={settings.textScale}
            assetUrl={shownUrl}
            cardClock={overlay ? 'pause' : ticking ? 'run' : 'hold'}
            onAdvance={() => tooSoon() || step({ kind: 'continue' })}
            onChoose={(optionId) => tooSoon() || step({ kind: 'choose', optionId })}
            onScreen={(result) => step({ kind: 'screen', result })}
            onTypingDone={() => setTypingDone(true)}
            renderScreen={renderScreen}
            hud={hud || undefined}
            overlay={
              <>
                {overlayNode}
                {toast && <div className="toast">{toast}</div>}
              </>
            }
          />
        )}
      </div>
    </div>
  );
}
