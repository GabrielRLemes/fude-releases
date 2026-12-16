// Faixa de chaves do node Animar (etapa 18): losangos no tempo, cursor ligado a Previa e os valores da chave escolhida.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { PauseIcon, PlayIcon, PlusIcon } from '@phosphor-icons/react';
import { KEY_LIMITS } from '../../core/fx/keys';
import { stateAtNode } from '../../core/replay';
import { refKey, type GraphRef, type KeyEase, type MotionKey, type PoseValues, type Project } from '../../core/types';
import { usePreviewSession } from '../../preview/previewSession';
import { NumberInput } from '../NumberInput';
import { useEditor } from '../store';
import { freeTime, insertKey, keyAt, keysOf, keyTime, LANES, moveKey, poseAt, targetOf, trackIn, useKeyCursor, withPose } from './keys';

const EASES: Record<KeyEase, string> = { smooth: 'Suave', linear: 'Constante', in: 'Acelera', out: 'Desacelera', back: 'Passa e volta', hold: 'Pula na hora' };
const FIELD: Record<keyof PoseValues, { label: string; step: number; times?: number }> = {
  x: { label: 'X', step: 1 }, y: { label: 'Y', step: 1 }, scale: { label: 'Tamanho', step: 0.05 }, zoom: { label: 'Zoom', step: 0.1 },
  opacity: { label: 'Opacidade (%)', step: 5, times: 100 }, angle: { label: 'Giro (graus)', step: 5 },
};
const sec = (t: number) => `${String(Math.round(t * 100) / 100).replace('.', ',')} s`;
const FULL = `Cabem ${KEY_LIMITS.count} chaves por node.`;

export function KeysEditor({ project, source, data, set }: { project: Project; source: GraphRef; data: Record<string, unknown>; set: (patch: Record<string, unknown>) => void }) {
  const key = refKey(source);
  const target = targetOf(data);
  const keys = useMemo(() => keysOf(data), [data]);
  const cursor = useKeyCursor();
  const here = cursor.node === key;
  const duration = keys.at(-1)?.t ?? 0;
  const t = here ? cursor.t : duration;
  const picked = here ? keyAt(keys, t) : undefined;

  // de onde o alvo parte: o que a previa mostra; com ela fechada, refaz o caminho ate o node
  const run = usePreviewSession((s) => (s.shown === key ? s.run : null));
  const from = useMemo(() => {
    const state = run ?? stateAtNode(project, source, { preferredChoices: usePreviewSession.getState().prefs }).after;
    return trackIn(state, data)?.from;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run, project, key, data]);

  const go = (at: number, id: string | null = null) => cursor.set({ node: key, t: at, picked: id, playing: false });
  /** acao inteira = um passo de desfazer; numeros e setas seguidas se juntam, como nos outros campos */
  const act = (label: string, next: MotionKey[]) => useEditor.getState().transaction(label, () => set({ keys: next }));
  const write = (next: { keys: MotionKey[]; id: string } | null) => {
    if (!next) return useEditor.getState().setStatus(FULL);
    act('Nova chave', next.keys);
    const k = next.keys.find((x) => x.id === next.id);
    if (k) go(k.t, k.id);
  };
  const remove = (id: string) => {
    if (keys.length < 2) return;
    act('Apagar chave', keys.filter((k) => k.id !== id));
    go(t);
  };

  // sair do node devolve a previa ao normal
  useEffect(() => () => {
    if (useKeyCursor.getState().node === key) useKeyCursor.getState().set({ node: null, picked: null, playing: false });
  }, [key]);

  // tocar: o cursor anda, e a previa desenha cada instante
  const root = useRef<HTMLDivElement>(null);
  const playing = here && cursor.playing;
  useEffect(() => {
    if (!playing) return;
    const view = root.current!.ownerDocument.defaultView!;
    const start = performance.now() - useKeyCursor.getState().t * 1000;
    let id = view.requestAnimationFrame(function tick() {
      const at = (performance.now() - start) / 1000;
      useKeyCursor.getState().set(at >= duration ? { t: duration, playing: false } : { t: at });
      if (at < duration) id = view.requestAnimationFrame(tick);
    });
    return () => view.cancelAnimationFrame(id);
  }, [playing, duration]);

  // ---------------- arrastar: o losango anda junto e so grava ao soltar (um passo de desfazer)
  const [drag, setDrag] = useState<{ id: string; t: number; span: number } | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const span = drag?.span ?? Math.min(KEY_LIMITS.time[1], Math.max(2, Math.ceil(duration * 2.4) / 2));
  const shown = drag ? moveKey(keys, drag.id, drag.t) : keys;
  const timeOf = (e: PointerEvent) => {
    const r = strip.current!.getBoundingClientRect();
    const free = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * span;
    return keyTime(e.altKey ? free : Math.round(free * 20) / 20); // de 0,05 em 0,05; Alt solta
  };
  const at = (time: number) => `${(Math.min(span, time) / span) * 100}%`;
  const commit = () => {
    if (!drag) return;
    setDrag(null);
    const next = moveKey(keys, drag.id, drag.t);
    const k = next.find((x) => x.id === drag.id);
    if (!k) return; // desfeita no meio do arraste
    if (k.t !== keys.find((x) => x.id === drag.id)?.t) act('Mover chave', next);
    go(k.t, k.id);
  };
  const onKey = (e: KeyboardEvent, k: MotionKey) => {
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (step) {
      const next = moveKey(keys, k.id, k.t + step * (e.shiftKey ? 0.5 : 0.05));
      set({ keys: next });
      go(next.find((x) => x.id === k.id)!.t, k.id);
    } else if (e.key === 'Delete' || e.key === 'Backspace') remove(k.id);
    else return;
    e.preventDefault();
    e.stopPropagation(); // Delete tambem apaga o node
  };

  const change = (id: string, patch: Partial<MotionKey>) => set({ keys: keys.map((k) => (k.id === id ? { ...k, ...patch } : k)) });
  const ticks = Array.from({ length: Math.floor(span / (span > 20 ? 10 : span > 8 ? 2 : span > 4 ? 1 : 0.5)) + 1 }, (_, i) => i * (span > 20 ? 10 : span > 8 ? 2 : span > 4 ? 1 : 0.5));

  return (
    <div className="keys" ref={root}>
      <div className="keys-bar">
        <button className="icon" aria-label={playing ? 'Parar' : 'Tocar a animação'} title={playing ? 'Parar' : 'Tocar a animação na prévia'}
          onClick={() => cursor.set(playing ? { playing: false } : { node: key, picked: null, playing: true, t: here && t < duration ? t : 0 })}>
          {playing ? <PauseIcon weight="fill" /> : <PlayIcon weight="fill" />}
        </button>
        <NumberInput label="Instante do cursor, em segundos" value={Math.round(t * 100) / 100} f={{ min: 0, max: KEY_LIMITS.time[1], step: 0.05 }} onChange={(v) => go(keyTime(v))} />
        <span className="muted">de {sec(duration)}</span>
        <button title="Chave nova no cursor, com a pose deste instante" onClick={() => {
          const when = here ? keyTime(t) : keyTime(duration + 0.5);
          const old = keyAt(keys, when);
          if (old) go(old.t, old.id);
          else write(insertKey(keys, target, from, when));
        }}><PlusIcon /> Chave</button>
      </div>
      <div className="keys-grid">
        <div className="keys-names" aria-hidden="true"><span />{LANES[target].map((l) => <span key={l.id}>{l.label}</span>)}</div>
        <div className="keys-strip" ref={strip}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            const id = (e.target as Element).closest<HTMLElement>('[data-key]')?.dataset.key;
            e.currentTarget.setPointerCapture(e.pointerId);
            if (id) {
              const k = keys.find((x) => x.id === id)!;
              setDrag({ id, t: k.t, span });
              go(k.t, id);
            } else go(timeOf(e));
          }}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            const now = timeOf(e);
            if (!drag) return go(now);
            if (now !== drag.t) setDrag({ ...drag, t: now });
          }}
          onPointerUp={commit} onPointerCancel={() => setDrag(null)}>
          <div className="keys-lane">{ticks.map((s) => <span key={s} className="keys-tick" style={{ left: at(s) }}>{String(s).replace('.', ',')}</span>)}</div>
          {LANES[target].map((lane, row) => {
            const on = shown.filter((k) => lane.fields.some((f) => k[f] !== undefined));
            return (
              <div key={lane.id} className="keys-lane">
                {on.length > 0 && <span className="keys-bar-fill" style={{ width: at(on.at(-1)!.t) }} />}
                {shown.map((k) => on.includes(k) && (
                  <span key={k.id} data-key={k.id} className={`keys-dot ${k.ease === 'hold' ? 'hold' : ''} ${picked?.id === k.id ? 'on' : ''}`} style={{ left: at(k.t) }}
                    title={`${lane.label} · ${sec(k.t)}`}
                    // uma parada de tabulacao por chave: a primeira faixa em que ela aparece
                    {...(LANES[target].findIndex((l) => l.fields.some((f) => k[f] !== undefined)) === row && {
                      role: 'button', tabIndex: 0, 'aria-label': `Chave em ${sec(k.t)}`, 'aria-pressed': picked?.id === k.id,
                      onFocus: () => picked?.id !== k.id && !drag && go(k.t, k.id), onKeyDown: (e: KeyboardEvent) => onKey(e, k),
                    })} />
                ))}
              </div>
            );
          })}
          <span className={`keys-cursor ${here ? '' : 'off'}`} style={{ left: at(drag ? drag.t : t) }} />
        </div>
      </div>
      {picked ? (
        <div className="keys-props">
          <div className="keys-row">
            <span>Instante (s)</span>
            <NumberInput label="Instante da chave" value={picked.t} f={{ min: 0, max: KEY_LIMITS.time[1], step: 0.05 }} onChange={(v) => {
              const next = moveKey(keys, picked.id, v);
              set({ keys: next });
              go(next.find((x) => x.id === picked.id)!.t, picked.id);
            }} />
          </div>
          <div className="keys-row">
            <span>Chegada</span>
            <select aria-label="Como chega nesta chave" value={picked.ease} onChange={(e) => change(picked.id, { ease: e.target.value as KeyEase })}>
              {Object.entries(EASES).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
          </div>
          {LANES[target].map((lane) => {
            const has = lane.fields.some((f) => picked[f] !== undefined);
            const now = poseAt(keys, target, from, picked.t);
            const only = has && LANES[target].every((l) => l === lane || l.fields.every((f) => picked[f] === undefined));
            return (
              <div key={lane.id} className="keys-row">
                <label title={only ? 'A chave precisa de pelo menos um valor. Para tirá-la, use Apagar chave.' : undefined}>
                  <input type="checkbox" checked={has} disabled={only} onChange={() => {
                    if (!has) return write(withPose(keys, picked.t, Object.fromEntries(lane.fields.map((f) => [f, now[f]]))));
                    const rest = { ...picked };
                    for (const f of lane.fields) delete rest[f];
                    act('Mudar chave', keys.map((k) => (k.id === picked.id ? rest : k)));
                  }} />
                  {lane.label}
                </label>
                {lane.fields.map((f) => {
                  const { label, step, times = 1 } = FIELD[f];
                  const [min, max] = KEY_LIMITS[target === 'camera' && f === 'x' ? 'cameraX' : target === 'camera' && f === 'y' ? 'cameraY' : f];
                  return <NumberInput key={f} label={label} disabled={!has} value={Math.round((picked[f] ?? now[f] ?? 0) * times * 100) / 100} f={{ min: min * times, max: max * times, step }}
                    onChange={(v) => change(picked.id, { [f]: v / times })} />;
                })}
              </div>
            );
          })}
          <div className="row">
            <button onClick={() => {
              const { id: _, t: __, ease: ___, ...pose } = picked;
              write(withPose(keys, freeTime(keys, '', picked.t + 0.5), pose));
            }} title="Mesma pose meio segundo depois">Duplicar chave</button>
            <button className="danger" disabled={keys.length < 2} onClick={() => remove(picked.id)}>Apagar chave</button>
          </div>
        </div>
      ) : <small className="hint">Clique na faixa para pôr o cursor. Com ele posto, arraste na prévia: a chave do instante é gravada.</small>}
    </div>
  );
}
