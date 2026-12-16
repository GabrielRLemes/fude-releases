// Storyboard (etapa 5): miniaturas de cada momento do capitulo, na ordem em que o jogo passa.
// Usa a caminhada pura (core/walk) e o Stage em modo still. So o que esta na tela renderiza (lazy).

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowBendDownRightIcon, FlagIcon, GitForkIcon, HourglassIcon, MonitorIcon, WarningIcon } from '@phosphor-icons/react';
import { stripMarkup } from '../../core/text/markup';
import type { Project } from '../../core/types';
import type { Shot } from '../../core/walk';
import { Stage } from '../../preview/Stage';
import { useThumbUrl } from '../assetDisk';
import { FudeEmpty } from '../fude';
import { STORYBOARD_SIZE, usePrefs } from '../prefs';
import { activeGraph, useEditor } from '../store';
import { shotIndexOf, useWalk, useWalkChoices } from '../walkStore';

/** um IntersectionObserver por documento (a previa pode estar noutra janela) */
const observers = new WeakMap<Document, { io: IntersectionObserver; cbs: Map<Element, (v: boolean) => void> }>();
/** `release`: sai da tela, desmonta (listas muito longas) */
function useInView<T extends Element>(release = false): [(el: T | null) => void, boolean] {
  const [seen, setSeen] = useState(false);
  const node = useRef<T | null>(null);
  const ref = useCallback((el: T | null) => {
    const prev = node.current;
    if (prev) observers.get(prev.ownerDocument)?.cbs.delete(prev);
    if (prev) observers.get(prev.ownerDocument)?.io.unobserve(prev);
    node.current = el;
    if (!el) return;
    const doc = el.ownerDocument;
    let o = observers.get(doc);
    if (!o) {
      const cbs = new Map<Element, (v: boolean) => void>();
      const View = doc.defaultView ?? window;
      const io = new View.IntersectionObserver((entries) => {
        for (const e of entries) cbs.get(e.target)?.(e.isIntersecting);
      }, { rootMargin: '300px' });
      o = { io, cbs };
      observers.set(doc, o);
    }
    // sem `release`, uma vez visto fica montado (rolar de volta nao pisca)
    o.cbs.set(el, (v) => (v || release) && setSeen(v));
    o.io.observe(el);
  }, [release]);
  return [ref, seen];
}

export const KIND_LABEL: Record<Shot['kind'], string> = {
  dialogue: '',
  choice: 'Escolha',
  wait: 'Espera',
  screen: 'Tela do jogo',
  end: 'Fim do caminho',
  jump: 'Continua em outro capítulo',
  error: 'Erro',
  stuck: 'Escolha sem opção visível',
  limit: 'Caminho longo demais',
};
export const KIND_ICON: Partial<Record<Shot['kind'], ReactNode>> = {
  choice: <GitForkIcon />,
  wait: <HourglassIcon />,
  screen: <MonitorIcon />,
  end: <FlagIcon />,
  jump: <ArrowBendDownRightIcon />,
  error: <WarningIcon />,
  stuck: <WarningIcon />,
  limit: <WarningIcon />,
};

const noFx: never[] = [];

/** sem `project`, usa o aberto */
export function Thumb({ shot, assetUrl, project: given, release }: { shot: Pick<Shot, 'frame'>; release?: boolean; assetUrl: (id: string | null | undefined) => string | null; project?: Project }) {
  const open = useEditor((s) => s.project)!;
  const project = given ?? open;
  const [ref, seen] = useInView<HTMLDivElement>(release);
  return (
    // inert: a miniatura nao recebe clique nem foco (o cartao inteiro e o botao)
    <div className="sb-thumb" ref={ref} inert>
      {seen && (
        <Stage project={project} frame={shot.frame} animKey={0} screenEffects={noFx} effectsKey={0} cps={0} assetUrl={assetUrl} still />
      )}
    </div>
  );
}

export function StoryboardPanel() {
  const graph = useEditor(activeGraph);
  const project = useEditor((s) => s.project);
  const projectName = useEditor((s) => s.projectName);
  const store = useEditor((s) => s.store);
  const selected = useEditor((s) => s.selected);
  const select = useEditor((s) => s.select);
  const size = usePrefs((s) => s.storyboardSize);
  const setPrefs = usePrefs((s) => s.set);
  const choose = useWalkChoices((s) => s.choose);
  const walk = useWalk(graph?.id);
  const grid = useRef<HTMLDivElement>(null);

  const assetUrl = useThumbUrl(project, projectName, store);

  // node selecionado: o cartao dele entra na tela
  const on = shotIndexOf(walk, selected);
  useEffect(() => {
    if (on < 0) return;
    grid.current?.querySelector(`[data-shot="${on}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [on]);

  if (!graph || !project) return null;
  if (!walk || !walk.shots.length || (walk.shots.length === 1 && walk.shots[0]!.kind === 'end' && !walk.shots[0]!.ref)) {
    return (
      <FudeEmpty kind="vazio-previa">
        <b>Nada para mostrar</b>
        <span>O storyboard segue o capítulo a partir do node Início. Adicione um Início e algumas falas.</span>
      </FudeEmpty>
    );
  }

  const falas = walk.shots.filter((s) => s.kind === 'dialogue').length;
  let lastScene: string | null | undefined;
  return (
    <div className="storyboard">
      <div className="sb-tools">
        <span className="sb-title">
          <b>{graph.name}</b> · {falas} {falas === 1 ? 'fala' : 'falas'}
          {walk.unreached.length > 0 && (
            <span className="muted" title="Troque o caminho nos cartões de escolha para ver os outros ramos">
              {' '}· {walk.unreached.length} fora deste caminho
            </span>
          )}
        </span>
        <label className="sb-size" title="Tamanho das miniaturas">
          <input
            type="range"
            min={STORYBOARD_SIZE.min}
            max={STORYBOARD_SIZE.max}
            step={10}
            value={size}
            onChange={(e) => setPrefs({ storyboardSize: Number(e.target.value) })}
            aria-label="Tamanho das miniaturas"
          />
        </label>
      </div>
      <div className="sb-grid" ref={grid} style={{ ['--sb' as string]: `${size}px` }}>
        {walk.shots.map((shot) => {
          const scene = shot.sceneName !== lastScene && shot.sceneName ? shot.sceneName : null;
          lastScene = shot.sceneName;
          const isOn = shot.index === on;
          const go = () => shot.ref && select(shot.ref, true);
          const caption =
            shot.kind === 'dialogue'
              ? stripMarkup(shot.text)
              : shot.kind === 'end' || (shot.frame.blocker?.kind === 'wait' && shot.frame.blocker.card)
                ? shot.text
              : shot.kind === 'jump' && shot.jumpTo
                ? (project.graphs.find((g) => g.id === shot.jumpTo!.graphId)?.name ?? '')
                : shot.kind === 'wait' && shot.seconds !== undefined
                  ? `${shot.seconds} s`
                  : (shot.message ?? '');
          return [
            scene && (
              <div key={`sc${shot.index}`} className="sb-scene">
                {scene}
              </div>
            ),
            <div key={shot.index} data-shot={shot.index} className={`sb-card k-${shot.kind} ${isOn ? 'on' : ''}`}>
              <button className="sb-open" onClick={go} disabled={!shot.ref} title={shot.ref ? 'Selecionar este node no grafo' : undefined}>
                <Thumb shot={shot} assetUrl={assetUrl} />
                <span className="sb-cap">
                  <span className="sb-n">{shot.index + 1}</span>
                  {shot.kind === 'dialogue' ? (
                    <b className="sb-who">{shot.speakerName ?? 'Narrador'}</b>
                  ) : (
                    <b className="sb-who">
                      {KIND_ICON[shot.kind]} {shot.frame.blocker?.kind === 'wait' && shot.frame.blocker.card ? `Cartão · ${shot.seconds} s` : KIND_LABEL[shot.kind]}
                    </b>
                  )}
                  {caption && <span className="sb-text">{caption}</span>}
                </span>
              </button>
              {shot.kind === 'choice' && shot.options && shot.ref && (
                <div className="sb-options" role="radiogroup" aria-label="Caminho seguido no storyboard">
                  {shot.options.map((o) => (
                    <button
                      key={o.id}
                      role="radio"
                      aria-checked={o.id === shot.chosen}
                      className={o.id === shot.chosen ? 'on' : ''}
                      title="Seguir esta opção no storyboard (não muda o jogo)"
                      onClick={() => choose(walk, shot, o.id)}
                    >
                      {stripMarkup(o.text) || 'Opção'}
                    </button>
                  ))}
                </div>
              )}
              {shot.kind === 'jump' && shot.jumpTo && (
                <div className="sb-options">
                  <button onClick={() => select(shot.jumpTo!, true)}>Ir para o capítulo</button>
                </div>
              )}
            </div>,
          ];
        })}
      </div>
    </div>
  );
}
