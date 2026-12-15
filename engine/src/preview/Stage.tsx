// Renderizador do jogo (D9). Usado pelo preview do editor e pelo modo jogador.
// Resolucao virtual 1280x720 escalada para o container.

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Blocker, EffectValue, Frame, GraphRef, Project, ScreenEffect, StageCharacter } from '../core/types';
import type { StageMotion } from '../core/interpreter';
import { configOf } from '../core/graph';
import { FULL_COMFORT, fxDef, type Comfort } from '../core/fx/registry';
import { DEFAULT_HUD_CONFIG } from '../core/systems/api';
import { dialogBoxClass, dialogBoxStyle, dialogTextStyle, hudBarStyle, hudButtonVars, HudMock } from './dialogBox';
import { stripMarkup } from '../core/text/markup';
import { TypingText } from './TypingText';
import './stage.css';

export const VW = 1280;
export const VH = 720;

export interface StageProps {
  project: Project;
  frame: Frame & { motion?: StageMotion };
  /** muda para reproduzir as animacoes de entrada/digitacao */
  animKey: number;
  /** efeitos de tela a tocar (reproduz quando effectsKey muda) */
  screenEffects: ScreenEffect[];
  effectsKey: number;
  cps: number;
  assetUrl: (assetId: string | null | undefined) => string | null;
  editable?: boolean;
  still?: boolean;
  /** conforto do jogador (etapa 6): movimento reduzido e sem flashes. Ausente = completo. */
  comfort?: Comfort;
  /** id do node selecionado no editor (destaca o personagem de origem) */
  highlight?: GraphRef | null;
  onCharacterMove?: (source: GraphRef, x: number, y: number) => void;
  onCharacterClick?: (source: GraphRef) => void;
  /** clique para avancar (fala/fim/espera) */
  onAdvance?: () => void;
  onChoose?: (optionId: string) => void;
  onScreen?: (result: string) => void;
  onTypingDone?: () => void;
  /** desenho customizado de telas de sistema (modo jogador) */
  renderScreen?: (b: Extract<Blocker, { kind: 'screen' }>) => ReactNode;
  overlay?: ReactNode;
  /** botoes do HUD (modo jogador); o Stage decide onde ficam conforme o Config: HUD */
  hud?: ReactNode;
  /** editor: mostra botoes de mentira para ver o layout */
  hudMock?: boolean;
}

const animated = (t: { kind: string; duration: number } | null | undefined) => !!t && t.kind !== 'none' && t.duration > 0;

const sameRef = (a?: GraphRef | null, b?: GraphRef | null) => !!a && !!b && a.graphId === b.graphId && a.nodeId === b.nodeId;

const fxVars = (fx: EffectValue) => ({ '--i': fx.intensity, '--s': fx.speed, '--c': fx.color ?? '#ffffff' }) as React.CSSProperties;

/**
 * Empilha um wrapper por efeito para as transformacoes se somarem (R1.3: ordem importa).
 * `still` (storyboard, movimento reduzido): estado estatico do efeito; o que so move fica em repouso.
 */
function EffectStack({ effects, still, children }: { effects: EffectValue[]; still: boolean; children: ReactNode }) {
  return effects.reduceRight<ReactNode>((inner, fx, i) => {
    const def = fxDef(fx.kind);
    if (!def || def.layer === 'mask' || (still && def.moving)) return inner;
    return (
      <div key={i} className={`fx fx-${fx.kind} ${still ? 'fx-static' : ''}`} style={fxVars(fx)}>
        {inner}
      </div>
    );
  }, children);
}

interface DragState {
  source: GraphRef;
  characterId: string;
  dx: number;
  dy: number;
  x: number;
  y: number;
  moved: boolean;
}

export function Stage(props: StageProps) {
  const { frame, project, assetUrl, still } = props;
  const comfort = props.comfort ?? FULL_COMFORT;
  /** sem animacao decorativa: storyboard ou movimento reduzido (mesmo estado estatico) */
  const calm = !!still || comfort.reduceMotion;
  const noFlash = calm || comfort.noFlashes;
  const editable = !still && props.editable;
  const hud = configOf(project, 'hudConfig', DEFAULT_HUD_CONFIG);
  const boxStyle = dialogBoxStyle(hud);
  const hudButtons = still ? null : props.hud ?? (props.hudMock ? <HudMock hud={hud} /> : null);
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  const [completedKey, setCompletedKey] = useState<number | null>(null);
  const typingDone = completedKey === props.animKey;
  const [skipKey, setSkipKey] = useState(0);
  const [drag, setDrag] = useState<DragState | null>(null);
  const motion = still ? undefined : frame.motion;
  const seen = useRef(new WeakSet<StageMotion>());
  const current = useRef<StageMotion | undefined>(undefined);
  const [screen, setScreen] = useState({ effects: props.screenEffects, key: props.effectsKey });
  const [exits, setExits] = useState<StageMotion['exiting']>([]);
  const [entries, setEntries] = useState(new Map<string, number>());
  const [backdrop, setBackdrop] = useState<{ key: number; under: Frame['background'] } | null>(null);
  const content = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (still) return;
    // O historico do editor reutiliza snapshots. Voltar nao deve repetir a saida.
    const restore = !motion || (current.current !== motion && seen.current.has(motion));
    // movimento reduzido: nada transitorio entra no estado (reativar depois nao pode tocar o que foi pulado)
    const drop = restore || comfort.reduceMotion;
    current.current = motion;
    if (motion) seen.current.add(motion);
    if (drop || props.screenEffects.length) {
      setScreen(old => {
        const effects = drop ? [] : comfort.noFlashes ? props.screenEffects.filter(fx => fx.kind !== 'flash') : props.screenEffects;
        return old.key === props.effectsKey && old.effects === effects ? old : { effects, key: props.effectsKey };
      });
    }
    // Uma fala curta nao interrompe a saida. Reaparecer ou restaurar cancela a copia.
    if (drop || motion.background !== undefined) {
      setBackdrop(!drop ? { key: props.animKey, under: motion.background ?? null } : null);
    }
    setEntries(old => {
      if (drop) return new Map();
      const next = new Map(old);
      for (const id of motion?.entering ?? []) next.set(id, props.animKey);
      for (const e of motion?.exiting ?? []) next.delete(e.character.characterId);
      return next;
    });
    // Saida sem animacao (nenhuma transicao ou movimento reduzido) some na hora: nao ha animationend para esperar.
    setExits(old => !drop ? [
      ...old.filter(e => !motion.entering.includes(e.character.characterId)
        && !motion.exiting.some(n => n.character.characterId === e.character.characterId)),
      ...motion.exiting.filter(e => animated(e.transition)),
    ] : []);
  }, [still, motion, props.animKey, props.effectsKey]);

  // Trocar o conforto com o quadro montado descarta o que estava em andamento (saidas, entradas, efeitos de tela).
  // Sem isso, reativar o movimento ressuscitaria um ator que ja saiu ou repetiria um flash antigo.
  const comfortKey = `${comfort.reduceMotion}:${comfort.noFlashes}`;
  const lastComfort = useRef(comfortKey);
  useLayoutEffect(() => {
    if (lastComfort.current === comfortKey) return;
    lastComfort.current = comfortKey;
    setScreen(old => ({ effects: [], key: old.key }));
    setExits([]);
    setEntries(new Map());
    setBackdrop(null);
  }, [comfortKey]);

  // Animacoes independentes evitam que o desfoque sobrescreva o tremor.
  useLayoutEffect(() => {
    if (still) return;
    const el = content.current!;
    const animations = screen.effects.flatMap(({ kind, duration, intensity }) => {
      if (duration <= 0 || comfort.reduceMotion) return [];
      const options = { duration: duration * 1000, composite: 'add' as const };
      if (kind === 'blur') return [el.animate({ filter: ['blur(0px)', `blur(${14 * intensity}px)`, 'blur(0px)'] }, options)];
      if (kind !== 'shake') return [];
      return [el.animate([0, -1, 1, -1, 1, -1, 0].map(n => ({
        transform: `translate(${24 * intensity * n}px, ${-10 * intensity * n}px)`,
      })), options)];
    });
    return () => animations.forEach(a => a.cancel());
  }, [still, screen, comfort.reduceMotion]);

  useLayoutEffect(() => {
    const el = outer.current;
    const view = el?.ownerDocument.defaultView;
    if (!el || !view) return;
    const ro = new view.ResizeObserver(() => setScale(el.clientWidth / VW));
    ro.observe(el);
    setScale(el.clientWidth / VW);
    return () => ro.disconnect();
  }, []);

  const toPct = (clientX: number, clientY: number) => {
    const r = inner.current!.getBoundingClientRect();
    return { x: ((clientX - r.left) / r.width) * 100, y: ((clientY - r.top) / r.height) * 100 };
  };

  const onCharDown = (e: React.PointerEvent, c: StageCharacter) => {
    e.stopPropagation();
    if (!editable) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    const p = toPct(e.clientX, e.clientY);
    setDrag({ source: c.source, characterId: c.characterId, dx: c.x - p.x, dy: c.y - p.y, x: c.x, y: c.y, moved: false });
  };
  const onCharMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const p = toPct(e.clientX, e.clientY);
    const x = Math.round((p.x + drag.dx) * 10) / 10;
    const y = Math.round((p.y + drag.dy) * 10) / 10;
    setDrag({ ...drag, x, y, moved: drag.moved || Math.abs(x - drag.x) + Math.abs(y - drag.y) > 0.3 });
  };
  const onCharUp = (c: StageCharacter) => {
    if (drag?.moved) props.onCharacterMove?.(drag.source, drag.x, drag.y);
    else props.onCharacterClick?.(c.source);
    setDrag(null);
  };

  const b = frame.blocker;
  const clickAdvance = () => {
    if (!b) return;
    if (b.kind === 'dialogue' && !typingDone) {
      setSkipKey((k) => k + 1);
      setCompletedKey(props.animKey);
      return;
    }
    if (b.kind === 'dialogue' || b.kind === 'end' || b.kind === 'wait') props.onAdvance?.();
  };

  const background = frame.background;
  const change = !calm && backdrop && background && animated(background.transition);
  // tinta e piscar usam mascara; parados viram a tinta fixa (o piscar, fraca)
  const tintLayers = (effects: EffectValue[]) => effects.map((fx, index) => {
    const def = fxDef(fx.kind);
    if (def?.layer !== 'mask') return null;
    const fixed = calm || (def.flashy && noFlash);
    return (
      <div key={index} className={`fx-${fx.kind} ${fixed ? 'fx-static' : ''}`} style={fxVars(fx)}><div className="tint-layer" /></div>
    );
  });
  // destaque de quem fala: escurece os outros atores durante a fala (narrador ou falante fora de cena: ninguem)
  const speakerId = b?.kind === 'dialogue' ? b.speakerId : null;
  const focusOn = hud.speakerFocus === 'dim' && !!speakerId && frame.characters.some((c) => c.characterId === speakerId);
  const dimmed = (characterId: string) => focusOn && characterId !== speakerId;
  const dimFilter = `brightness(${1 - Math.min(1, Math.max(0, hud.speakerDim)) * 0.6})`;
  const bgLayer = (bg: NonNullable<Frame['background']>, under: boolean) => {
    const url = assetUrl(bg.assetId);
    const anim = !under && change ? { animation: `stage-${bg.transition.kind} ${bg.transition.duration}s ease both` } : undefined;
    return (
      <div className={`bg ${under ? 'bg-under' : ''}`} style={anim}>
        {url ? <img src={url} alt="" draggable={false} /> : <div className="bg-placeholder">{under ? '' : bg.name || 'Fundo'}</div>}
      </div>
    );
  };

  return (
    <div className={`stage-outer ${calm ? 'stage-calm' : ''}`} ref={outer} inert={still}>
      <div
        className="stage"
        ref={inner}
        style={{ width: VW, height: VH, transform: `scale(${scale})` }}
        onClick={still ? undefined : clickAdvance}
      >
        <div ref={content} className="stage-content">
          {!calm && screen.effects.map((fx, i) => fx.duration > 0 && fx.kind !== 'shake' && fx.kind !== 'blur'
            && !(fx.kind === 'flash' && noFlash) && (
            <div key={`${screen.key}-${i}`} className={`scr-${fx.kind}`} style={{
              [`--${fx.kind}-d`]: `${fx.duration}s`, [`--${fx.kind}-i`]: fx.intensity, [`--${fx.kind}-c`]: fx.color,
            } as React.CSSProperties} />
          ))}
          {change && backdrop?.under && bgLayer(backdrop.under, true)}
          {background && <div key={`bg${backdrop?.key}`}>{bgLayer(background, false)}</div>}

          {(still ? frame.characters : [...frame.characters, ...exits.map(e => e.character)]).map((c) => {
            const ch = project.characters.find((x) => x.id === c.characterId);
            const expr = ch?.expressions.find((e) => e.id === c.expressionId);
            const url = assetUrl(expr?.assetId);
            const isDrag = !still && drag?.characterId === c.characterId;
            const x = isDrag ? drag!.x : c.x;
            const y = isDrag ? drag!.y : c.y;
            const exit = still ? undefined : exits.find(e => e.character === c);
            const transition = calm ? null : exit?.transition ?? (entries.has(c.characterId) ? c.enter : null);
            const animation = transition && animated(transition)
              ? `stage-${transition.kind} ${transition.duration}s ease ${exit ? 'reverse' : 'normal'} both` : undefined;
            if (exit && !animation) return null;
            return (
              <div
                key={`${c.characterId}:${exit ? 'exit' : animation ? entries.get(c.characterId) : 0}`}
                onAnimationEnd={exit ? e => {
                  if (e.target === e.currentTarget) setExits(old => old.filter(item => item !== exit));
                } : undefined}
                className={`char ${editable ? 'char-editable' : ''} ${!still && sameRef(props.highlight, c.source) ? 'char-hl' : ''}`}
                style={{ left: `${x}%`, top: `${y}%`, animation, pointerEvents: exit ? 'none' : undefined }}
                onPointerDown={still ? undefined : (e) => onCharDown(e, c)}
                onPointerMove={still ? undefined : onCharMove}
                onPointerUp={still ? undefined : () => onCharUp(c)}
                onClick={editable ? e => e.stopPropagation() : undefined}
                title={editable ? 'Arraste para mover; clique para abrir o node' : undefined}
              >
                <div
                  className="char-body"
                  style={{
                    transform: `scale(${c.scale}) scaleX(${c.flip ? -1 : 1})`, transformOrigin: '50% 100%',
                    filter: !exit && dimmed(c.characterId) ? dimFilter : undefined,
                  }}
                >
                  <EffectStack effects={c.effects} still={calm}>
                    {url ? (
                      <div className="char-img" style={{ '--mask': `url("${url}")` } as React.CSSProperties}>
                        <img src={url} alt={ch?.name ?? ''} draggable={false} />
                        {tintLayers(c.effects)}
                      </div>
                    ) : (
                      <div className="char-silhouette" style={{ background: ch?.color ?? '#888' }}>
                        {tintLayers(c.effects)}
                        <span>{ch?.name ?? '?'}</span>
                        <small>{expr?.name ?? ''}</small>
                      </div>
                    )}
                  </EffectStack>
                </div>
              </div>
            );
          })}

          {b?.kind === 'dialogue' && (
            <div className={dialogBoxClass(hud)} style={boxStyle}>
              {b.speakerName && (
                <div className="speaker" style={{ background: project.characters.find((c) => c.id === b.speakerId)?.color ?? '#555' }}>
                  {b.speakerName}
                </div>
              )}
              <div className="dialogue-text" style={dialogTextStyle(hud)}>
                {still ? <span style={{ whiteSpace: 'pre-wrap' }}>{stripMarkup(b.text)}</span> : <TypingText
                  key={`${props.animKey}:${skipKey}`}
                  text={b.text}
                  cps={props.cps}
                  nodeSpeed={b.speed}
                  style={b.style}
                  playKey={props.animKey}
                  complete={typingDone}
                  onDone={() => {
                    setCompletedKey(props.animKey);
                    props.onTypingDone?.();
                  }}
                />}
                {!still && typingDone && <span className="next-arrow">▼</span>}
              </div>
              {hudButtons && hud.hudPosition === 'box' && (
                <div className="dialogue-hud" style={hudButtonVars(hud)} onClick={still ? undefined : e => e.stopPropagation()}>
                  {hudButtons}
                </div>
              )}
            </div>
          )}

          {b?.kind === 'choice' && (
            <div className="choices" onClick={still ? undefined : e => e.stopPropagation()}>
              {b.options.map((o) => (
                <button key={o.id} className="choice-btn" onClick={still ? undefined : () => props.onChoose?.(o.id)}>
                  {o.text}
                </button>
              ))}
            </div>
          )}

          {b?.kind === 'end' && (
            <div className="end-card">
              <div>FIM</div>
              <small>{b.endingName}</small>
            </div>
          )}

          {b?.kind === 'wait' && editable && <div className="wait-indicator">⏳ {b.seconds}s</div>}

          {b?.kind === 'error' && (
            <div className="error-card" onClick={still ? undefined : e => e.stopPropagation()}>
              ⚠ {b.message}
            </div>
          )}

          {b?.kind === 'screen' &&
            (!still && props.renderScreen ? (
              <div className="screen-layer" onClick={still ? undefined : e => e.stopPropagation()}>
                {props.renderScreen(b)}
              </div>
            ) : (
              <div className="screen-layer screen-default" onClick={still ? undefined : e => e.stopPropagation()}>
                <h2>{b.screen === 'mainMenu' ? String(b.data.title ?? 'Menu') : `Tela: ${b.screen}`}</h2>
                {b.screen !== 'mainMenu' && <p className="muted">Esta tela funciona de verdade no modo Jogar.</p>}
                {b.results.map((r) => (
                  <button key={r.id} className="menu-btn" onClick={still ? undefined : () => props.onScreen?.(r.id)}>
                    {r.label}
                  </button>
                ))}
              </div>
            ))}
        </div>
        {hudButtons && (hud.hudPosition !== 'box' || b?.kind !== 'dialogue') && (
          <div className={`hud hud-${hud.hudPosition === 'box' ? 'bottom-right' : hud.hudPosition}`} style={hudBarStyle(hud.hudPosition === 'box' ? { ...hud, hudPosition: 'bottom-right' } : hud)} onClick={still ? undefined : e => e.stopPropagation()}>
            {hudButtons}
          </div>
        )}
        {!still && props.overlay && (
          <div className="stage-overlay" onClick={still ? undefined : e => e.stopPropagation()}>
            {props.overlay}
          </div>
        )}
      </div>
    </div>
  );
}
