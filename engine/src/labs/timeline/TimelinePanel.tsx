// Linha do tempo estilo Premiere (lab, so leitura nesta etapa). Clique num clipe seleciona o node.
// Ctrl+roda = zoom; roda = rolar; "Ajustar" cabe o capitulo inteiro.

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowsHorizontalIcon } from '@phosphor-icons/react';
import { FudeEmpty } from '../../editor/fude';
import { activeGraph, useEditor } from '../../editor/store';
import { shotIndexOf, useWalk } from '../../editor/walkStore';
import { buildTimeline, EST_CPS } from './model';

const PPS = { min: 6, max: 240 } as const;
const LABEL_W = 108;

const fmt = (s: number) => {
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return m ? `${m}:${String(r).padStart(2, '0')}` : `${r}s`;
};

export default function TimelinePanel() {
  const graph = useEditor(activeGraph);
  const project = useEditor((s) => s.project);
  const selected = useEditor((s) => s.selected);
  const select = useEditor((s) => s.select);
  const walk = useWalk(graph?.id);
  const tl = useMemo(() => (walk && project ? buildTimeline(walk, project) : null), [walk, project]);
  const [pps, setPps] = useState(40);
  const scroller = useRef<HTMLDivElement>(null);

  const on = shotIndexOf(walk, selected);
  const head = on >= 0 && tl ? tl.times[on]!.start : null;

  // agulha entra na tela quando a selecao muda
  useEffect(() => {
    const el = scroller.current;
    if (head === null || !el) return;
    const x = head * pps;
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - LABEL_W - 40) el.scrollLeft = Math.max(0, x - 80);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [head]);

  // Ctrl+roda: zoom em torno do mouse (listener nao-passivo para poder cancelar o zoom da pagina)
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left - LABEL_W + el.scrollLeft;
      setPps((p) => {
        const n = Math.min(PPS.max, Math.max(PPS.min, p * (e.deltaY < 0 ? 1.2 : 1 / 1.2)));
        el.scrollLeft = Math.max(0, (mx / p) * n - (e.clientX - rect.left - LABEL_W));
        return n;
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [tl]);

  if (!graph || !project) return null;
  if (!tl || !tl.duration) {
    return (
      <FudeEmpty kind="vazio-previa">
        <b>Linha do tempo vazia</b>
        <span>Ela segue o capítulo a partir do node Início.</span>
      </FudeEmpty>
    );
  }

  const width = Math.ceil(tl.duration * pps) + 40;
  const step = [1, 2, 5, 10, 15, 30, 60, 120].find((s) => s * pps >= 64) ?? 300;
  const ticks = Array.from({ length: Math.floor(tl.duration / step) + 1 }, (_, i) => i * step);
  const fit = () => {
    const el = scroller.current;
    if (el) setPps(Math.min(PPS.max, Math.max(PPS.min, (el.clientWidth - LABEL_W - 24) / tl.duration)));
  };

  return (
    <div className="timeline">
      <div className="tl-tools">
        <span>
          <b>{graph.name}</b> · {fmt(tl.duration)} estimados
          <span className="muted" title={`Falas a ${EST_CPS} letras por segundo + pausa curta; esperas pela duração do node.`}> · tempo estimado</span>
        </span>
        <em className="tag">teste</em>
        <button className="ghost" onClick={fit} title="Caber o capítulo inteiro">
          <ArrowsHorizontalIcon /> Ajustar
        </button>
      </div>
      <div className="tl-scroll" ref={scroller}>
        <div className="tl-canvas" style={{ width: width + LABEL_W, ['--lw' as string]: `${LABEL_W}px` }}>
          <div className="tl-ruler">
            <span className="tl-label" />
            <div className="tl-lane">
              {ticks.map((s) => (
                <span key={s} className="tl-tick" style={{ left: s * pps }}>
                  {fmt(s)}
                </span>
              ))}
            </div>
          </div>
          {tl.tracks.map((tr) => (
            <div key={tr.id} className={`tl-track t-${tr.id.startsWith('ch:') ? 'char' : tr.id}`}>
              <span className="tl-label" title={tr.label}>
                {tr.label}
              </span>
              <div className="tl-lane">
                {tr.clips.map((c, i) =>
                  tr.markers ? (
                    <button
                      key={i}
                      className="tl-marker"
                      style={{ left: c.start * pps }}
                      title={`${c.label} · ${fmt(c.start)}`}
                      onClick={() => c.ref && select(c.ref, true)}
                    />
                  ) : (
                    <button
                      key={i}
                      className={`tl-clip k-${c.kind} ${on >= 0 && c.shot === on ? 'on' : ''}`}
                      style={{ left: c.start * pps, width: Math.max(3, (c.end - c.start) * pps - 1), ['--c' as string]: c.color }}
                      title={`${c.label} · ${fmt(c.start)}–${fmt(c.end)}`}
                      onClick={() => c.ref && select(c.ref, true)}
                    >
                      <span>{c.label}</span>
                    </button>
                  ),
                )}
              </div>
            </div>
          ))}
          {head !== null && <div className="tl-head" style={{ left: LABEL_W + head * pps }} />}
        </div>
      </div>
    </div>
  );
}
