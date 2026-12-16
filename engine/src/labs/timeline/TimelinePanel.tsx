// Linha do tempo estilo Premiere (lab). Cada clipe e um node: clicar seleciona, a borda direita muda a duracao,
// o corpo leva o node para antes de outra fala, os losangos sao as chaves do Animar.
// Ctrl+roda = zoom; roda = rolar; "Ajustar" cabe o capitulo inteiro.

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { ArrowsHorizontalIcon } from '@phosphor-icons/react';
import { findNode } from '../../core/graph';
import { otherPaths, retime } from '../../core/timing';
import { refKey } from '../../core/types';
import { FudeEmpty } from '../../editor/fude';
import { keyTime, keysOf, moveKey, useKeyCursor } from '../../editor/keys/keys';
import { moveLinks } from '../../editor/edit/moveStep';
import { activeGraph, useEditor } from '../../editor/store';
import { shotIndexOf, useWalk, useWalkChoices } from '../../editor/walkStore';
import { buildTimeline, dotsAt, EST_CPS, rowsOf, slotsOf, type Clip, type Track } from './model';

const PPS = { min: 6, max: 240 } as const;
const LABEL_W = 108;
const ROW = 26;
const EDGE = 9;
const STUCK = 'O clipe ficou onde estava: para mudar de lugar, o node precisa de um fio de entrada e um de saída, e não atravessa escolha.';

const fmt = (s: number) => {
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return m ? `${m}:${String(r).padStart(2, '0')}` : `${r}s`;
};
const sec = (s: number) => `${s.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} s`;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round2 = (v: number) => Math.round(v * 100) / 100;

type Slot = ReturnType<typeof slotsOf>[number];
interface Drag {
  part: 'body' | 'edge' | 'key';
  track: string;
  clip: Clip;
  /** instante do mouse ao apertar e agora */
  from: number;
  now: number;
  moved: boolean;
  /** borda: duracao nova */
  seconds?: number;
  key?: { id: string; t: number };
  /** corpo: onde pode cair e onde cairia agora (null = fica onde esta) */
  slots?: Slot[];
  slot?: Slot | null;
  /** lugares ja conferidos: religar ali e possivel? */
  fits?: Map<Slot, boolean>;
  blocked?: boolean;
}

const clipKey = (c: Clip) => `${c.shot}:${c.ref ? refKey(c.ref) : ''}:${c.kind}:${c.visit}`;

/** memo por clipe e por faixa: arrastar num capitulo grande redesenha so o clipe preso */
const Item = memo(function Item({ clip: c, track, i, row, space, pps, marker, pick, drag }: { clip: Clip; track: string; i: number; row: number; space: number; pps: number; marker?: boolean; pick: '' | 'on' | 'same'; drag: Drag | null }) {
  const seconds = drag?.seconds;
  const left = c.start * pps + (drag?.part === 'body' && drag.moved && drag.slots?.length ? (drag.now - drag.from) * pps : 0);
  const tab = pick === 'on' ? 0 : -1;
  // toda acao tem corpo que se agarra, mesmo a que outra corta na hora
  const width = Math.max(track.startsWith('act:') ? Math.min(8, Math.max(3, space - 1)) : 3, (seconds ?? c.end - c.start) * pps - 1);
  // com lugar, a borda de um clipe curto fica do lado de fora; colado no vizinho, usa no maximo metade do proprio clipe
  const loose = space - width >= EDGE + 4;
  const out = loose && (!!c.keys?.length || width < 20);
  // chave depois do corte nao aparece, a nao ser a que esta na mao
  const keys = c.keys?.filter((k) => k.t <= c.end - c.start + 0.01 || drag?.key?.id === k.id) ?? [];
  const dots = keys.length ? dotsAt(keys.map((k) => k.t), pps, width, loose) : null;
  const edge = loose ? EDGE : Math.min(EDGE, Math.floor(width / 2));
  return (
    <div data-track={track} data-i={i} className={`tl-item ${drag?.moved ? 'drag' : ''}`} style={{ left, top: row * ROW + 3, width: marker ? undefined : width }}>
      <button data-part="body" title={`${c.label} · ${fmt(c.start)}${c.edit ? ` · ${sec(c.edit.seconds)}` : ''}${c.open ? ' · segue depois daqui' : ''}`}
        className={`${marker ? 'tl-marker' : 'tl-clip'} k-${c.kind} ${pick} ${c.open ? 'open' : ''}`} style={{ ['--c' as string]: c.color }}>
        {!marker && <span>{c.label}</span>}
      </button>
      {dots && keys.map((k, n) => {
        const held = !!drag?.moved && drag.key?.id === k.id;
        const t = held ? drag!.key!.t : k.t;
        return (
          <span key={k.id} data-part="key" data-key={k.id} className="keys-dot" style={{ left: held ? t * pps : dots[n] }} title={`Chave em ${sec(t)}`} role="button" tabIndex={tab} aria-label={`Chave em ${sec(t)}`} />
        );
      })}
      {c.edit && edge > 2 && (
        <span data-part="edge" className="tl-edge" style={{ width: edge, right: out ? -EDGE - 4 : loose ? -4 : 0 }} role="slider" tabIndex={tab} title={`Duração: ${sec(seconds ?? c.edit.seconds)}. Arraste para mudar; Alt solta`}
          aria-label={`Duração de ${c.label}`} aria-valuemin={c.edit.min} aria-valuemax={c.edit.max} aria-valuenow={seconds ?? c.edit.seconds} aria-valuetext={sec(seconds ?? c.edit.seconds)} />
      )}
    </div>
  );
});
const Lane = memo(function Lane({ track, rows, pps, sel, visit, drag }: { track: Track; rows: number[]; pps: number; sel: string | null; visit: number; drag: Drag | null }) {
  const held = drag && clipKey(drag.clip);
  const next: number[] = []; // inicio do proximo clipe da mesma linha
  const space = track.clips.map(() => Infinity);
  for (let i = track.clips.length - 1; i >= 0; i--) {
    const { start } = track.clips[i]!;
    space[i] = ((next[rows[i]!] ?? Infinity) - start) * pps;
    next[rows[i]!] = start;
  }
  return (
    <div className="tl-lane">
      {track.clips.map((c, i) => {
        const key = clipKey(c);
        return <Item key={key} clip={c} track={track.id} i={i} row={rows[i]!} space={space[i]!} pps={pps} marker={track.markers} drag={held === key ? drag : null}
          pick={!sel || !c.ref || refKey(c.ref) !== sel ? '' : c.visit === visit ? 'on' : 'same'} />;
      })}
    </div>
  );
});

export default function TimelinePanel() {
  const graph = useEditor(activeGraph);
  const project = useEditor((s) => s.project);
  const selected = useEditor((s) => s.selected);
  const editVersion = useEditor((s) => s.editVersion);
  const walk = useWalk(graph?.id);
  const tl = useMemo(() => (walk && project ? buildTimeline(walk, project) : null), [walk, project]);
  const [pps, setPps] = useState(40);
  const scroller = useRef<HTMLDivElement>(null);
  /** qual das passagens pelo node foi clicada */
  const [picked, setPicked] = useState<{ key: string; visit: number } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragging = useRef(drag);
  dragging.current = drag;
  /** larga o gesto sem gravar; o cursor da Previa volta para a chave */
  const cancel = () => {
    const d = dragging.current;
    if (!d) return;
    setDrag(null);
    const k = d.part === 'key' && d.clip.keys!.find((x) => x.id === d.key!.id);
    if (k && useKeyCursor.getState().node === refKey(d.clip.ref!)) useKeyCursor.getState().set({ t: k.t });
  };
  const choices = useWalkChoices((s) => s.choices);
  const rows = useMemo(() => new Map((tl?.tracks ?? []).map((tr) => [tr.id, rowsOf(tr)])), [tl]);
  /** o clipe muda de lugar e o foco vai junto */
  const refocus = useRef<{ key: string; visit: number } | null>(null);

  const sel = selected && refKey(selected);
  const times = useMemo(() => {
    const n = new Map<string, number>();
    for (const shot of walk?.shots ?? []) for (const s of shot.steps) n.set(refKey(s.ref), Math.max(n.get(refKey(s.ref)) ?? 0, s.visit));
    return n;
  }, [walk]);
  const total = (sel && times.get(sel)) || 0;
  const visit = picked && picked.key === sel && picked.visit <= total ? picked.visit : 1;
  const clips = useMemo(() => new Map((tl?.tracks ?? []).map((tr) => [tr.id, new Set(tr.clips.flatMap((c) => (c.ref ? [refKey(c.ref)] : [])))])), [tl]);
  const shared = useMemo(() => !!project && !!walk && !!selected && total > 0 && otherPaths(project, walk, selected), [project, walk, selected, total]);

  const head = useMemo(() => {
    if (!tl || !walk || !sel) return null;
    const i = walk.shots.findIndex((s) => s.steps.some((x) => refKey(x.ref) === sel && x.visit === visit));
    return tl.times[i >= 0 ? i : shotIndexOf(walk, selected)]?.start ?? null;
  }, [tl, walk, sel, visit, selected]);

  // agulha entra na tela quando a selecao muda
  useEffect(() => {
    const el = scroller.current;
    if (head === null || !el || drag) return;
    const x = head * pps;
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - LABEL_W - 40) el.scrollLeft = Math.max(0, x - 80);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [head]);

  // a historia mudou no meio do arraste (desfazer, outro painel): o clipe preso ja nao e o mesmo.
  // Salvar troca o projeto sem mudar a historia: por isso vale a versao da edicao, nao o objeto.
  useLayoutEffect(() => {
    cancel();
    const to = refocus.current;
    refocus.current = null;
    if (!to || !tl) return;
    for (const tr of tl.tracks) {
      const i = tr.clips.findIndex((c) => c.ref && refKey(c.ref) === to.key && c.visit === to.visit);
      if (i >= 0) return scroller.current?.querySelector<HTMLElement>(`[data-track="${CSS.escape(tr.id)}"][data-i="${i}"] [data-part=body]`)?.focus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editVersion, graph?.id, choices]);

  // Ctrl+roda: zoom em torno do mouse (listener nao-passivo para poder cancelar o zoom da pagina)
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      if (dragging.current) return; // o zoom mudaria a referencia do gesto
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
  if (!tl || !walk || !tl.duration) {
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

  const pick = (c: Clip) => {
    if (!c.ref) return;
    setPicked({ key: refKey(c.ref), visit: c.visit });
    useEditor.getState().select(c.ref, true);
  };
  /** clipe e parte debaixo do evento */
  const hit = (target: EventTarget) => {
    const el = target as Element;
    const item = el.closest<HTMLElement>('[data-i]');
    const part = el.closest<HTMLElement>('[data-part]');
    const track = item && tl.tracks.find((tr) => tr.id === item.dataset.track);
    const clip = track?.clips[Number(item!.dataset.i)];
    return clip && part ? { track: track!, clip, part: part.dataset.part as Drag['part'], key: part.dataset.key } : null;
  };
  const timeOf = (e: PointerEvent) => {
    const el = scroller.current!;
    return (e.clientX - el.getBoundingClientRect().left - LABEL_W + el.scrollLeft) / pps;
  };
  const dataOf = (c: Clip) => (c.ref && findNode(project, c.ref)?.node) || null;

  /** gestos; com nome, cada um e um passo de desfazer */
  const setSeconds = (c: Clip, seconds: number, name?: string) => {
    const node = dataOf(c);
    if (!node) return;
    const write = () => useEditor.getState().updateNodeData(c.ref!, retime(node, seconds));
    if (name) useEditor.getState().transaction(name, write);
    else write();
  };
  const setKey = (c: Clip, id: string, t: number, name?: string) => {
    const node = dataOf(c);
    if (!node) return;
    const keys = keysOf(node.data);
    const next = moveKey(keys, id, t);
    const k = next.find((x) => x.id === id);
    if (!k) return;
    const write = () => useEditor.getState().updateNodeData(c.ref!, { keys: next });
    if (k.t !== keys.find((x) => x.id === id)?.t) {
      if (name) useEditor.getState().transaction(name, write);
      else write();
    }
    useKeyCursor.getState().set({ node: refKey(c.ref!), t: k.t, picked: id, playing: false });
  };
  const moveTo = (c: Clip, slot: Slot) => {
    refocus.current = { key: refKey(c.ref!), visit: c.visit };
    if (useEditor.getState().moveStep(c.ref!, slot.after, slot.handle)) return;
    refocus.current = null;
    useEditor.getState().setStatus(STUCK);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const at = e.button === 0 ? hit(e.target) : null;
    if (!at) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const now = timeOf(e);
    const key = at.part === 'key' ? at.clip.keys!.find((k) => k.id === at.key) : undefined;
    if (at.part !== 'body') pick(at.clip);
    if (key) useKeyCursor.getState().set({ node: refKey(at.clip.ref!), t: key.t, picked: key.id, playing: false });
    setDrag({ part: at.part, track: at.track.id, clip: at.clip, from: now, now, moved: false, key });
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const el = scroller.current!;
    const box = el.getBoundingClientRect();
    const now = timeOf(e);
    if (!drag.moved && Math.abs(now - drag.from) * pps < 4) return;
    // perto da borda do painel, a faixa anda junto
    if (e.clientX > box.right - 24) el.scrollLeft += 16;
    else if (e.clientX < box.left + LABEL_W + 24) el.scrollLeft -= 16;
    const snap = (v: number) => (e.altKey ? round2(v) : round2(Math.round(v * 20) / 20)); // de 0,05 em 0,05; Alt solta
    const { clip } = drag;
    const next: Drag = { ...drag, now, moved: true };
    if (drag.part === 'edge') next.seconds = clamp(snap(clip.edit!.seconds + now - drag.from), clip.edit!.min, clip.edit!.max);
    else if (drag.part === 'key') {
      next.key = { id: drag.key!.id, t: keyTime(snap(clip.keys!.find((k) => k.id === drag.key!.id)!.t + now - drag.from)) };
      if (next.key.t !== drag.key!.t) useKeyCursor.getState().set({ node: refKey(clip.ref!), t: next.key.t });
    }
    else {
      const slots = next.slots ??= clip.ref ? slotsOf(tl, walk, clip) : [];
      const want = clip.start + now - drag.from;
      const near = slots.reduce<Slot | null>((best, s) => (Math.abs(s.t - want) < Math.abs((best?.t ?? clip.start) - want) ? s : best), null);
      const fits = next.fits ??= new Map();
      if (near && !fits.has(near)) fits.set(near, !!moveLinks(project, clip.ref!, near.after, near.handle));
      next.blocked = !!near && !fits.get(near);
      next.slot = next.blocked ? null : near;
    }
    setDrag(next);
  };
  const onPointerUp = () => {
    if (!drag) return;
    setDrag(null);
    const { clip, part } = drag;
    if (!drag.moved) return part === 'body' ? pick(clip) : undefined;
    if (part === 'edge' && drag.seconds !== undefined) {
      if (drag.seconds !== clip.edit!.seconds) setSeconds(clip, drag.seconds, 'Duração na linha do tempo');
    } else if (part === 'key') setKey(clip, drag.key!.id, drag.key!.t, 'Mover chave');
    else if (part === 'body') {
      pick(clip);
      if (drag.slot) moveTo(clip, drag.slot);
      else if (drag.blocked || !drag.slots?.length) useEditor.getState().setStatus(STUCK);
    }
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && drag) return cancel();
    const dir = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    const at = dir ? hit(e.target) : null;
    if (!at) return;
    const { clip } = at;
    const by = dir * (e.shiftKey ? 0.5 : 0.05);
    if (at.part === 'edge') setSeconds(clip, clamp(round2(clip.edit!.seconds + by), clip.edit!.min, clip.edit!.max));
    else if (at.part === 'key') setKey(clip, at.key!, clip.keys!.find((k) => k.id === at.key)!.t + by);
    else if (e.altKey && clip.ref) {
      const slots = slotsOf(tl, walk, clip).filter((s) => (s.t - clip.start) * dir > 0.001).sort((a, b) => (a.t - b.t) * dir);
      if (slots[0]) {
        pick(clip);
        moveTo(clip, slots[0]);
      }
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  // Enter/Espaco no botao; o clique do mouse ja foi tratado ao soltar
  const onClick = (e: MouseEvent) => {
    const at = e.detail === 0 ? hit(e.target) : null;
    if (at) pick(at.clip);
  };

  const before = (t: number) => tl.tracks.find((tr) => tr.id === 'lines')?.clips.find((c) => c.start >= t - 0.001)?.label;
  const note = drag?.moved
    ? drag.part === 'edge' ? `Duração: ${sec(drag.seconds!)}`
      : drag.part === 'key' ? `Chave em ${sec(drag.key!.t)}`
        : drag.blocked || !drag.slots?.length ? 'Não dá para levar o clipe até aí'
          : drag.slot ? `Soltar antes de “${before(drag.slot.t) ?? 'fim'}”` : 'Fica onde está'
    : [total > 1 && `${visit} de ${total} passagens: mudar aqui muda todas`, shared && 'muda em outros caminhos também'].filter(Boolean).join(' · ');

  return (
    <div className="timeline">
      <div className="tl-tools">
        <span>
          <b>{graph.name}</b> · {fmt(tl.duration)} estimados
          <span className="muted" title={`Falas a ${EST_CPS} letras por segundo + pausa curta; esperas pela duração do node.`}> · tempo estimado</span>
        </span>
        <span className="tl-note" role="status">{note}</span>
        <em className="tag">teste</em>
        <button className="ghost" onClick={fit} title="Caber o capítulo inteiro">
          <ArrowsHorizontalIcon /> Ajustar
        </button>
      </div>
      <div className="tl-scroll" ref={scroller}>
        <div className={`tl-canvas ${drag?.moved ? `is-${drag.part}` : ''}`} style={{ width: width + LABEL_W, ['--lw' as string]: `${LABEL_W}px` }}
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={cancel}
          onKeyDown={onKeyDown} onClick={onClick}>
          <div className="tl-ruler">
            <span className="tl-label" />
            <div className="tl-lane">
              {ticks.map((s) => (
                <span key={s} className="tl-tick" style={{ left: s * pps }}>
                  {fmt(s)}
                </span>
              ))}
              {tl.walls.map((t, i) => <span key={i} className="tl-gate" style={{ left: t * pps }} title="Escolha: daqui em diante o jogador decide" />)}
            </div>
          </div>
          {tl.tracks.map((tr) => {
            const mine = !!sel && !!clips.get(tr.id)?.has(sel);
            return (
              <div key={tr.id} className={`tl-track t-${tr.id.startsWith('ch:') ? 'char' : tr.id.startsWith('act:') ? 'act' : tr.id}`} style={{ height: ROW * (1 + Math.max(0, ...rows.get(tr.id)!)) }}>
                <span className="tl-label" title={tr.label}>
                  {tr.label}
                </span>
                <Lane track={tr} rows={rows.get(tr.id)!} pps={pps} sel={mine ? sel : null} visit={mine ? visit : 0} drag={drag?.track === tr.id ? drag : null} />
              </div>
            );
          })}
          {tl.walls.map((t, i) => <div key={i} className="tl-wall" style={{ left: LABEL_W + t * pps }} />)}
          {head !== null && <div className="tl-head" style={{ left: LABEL_W + head * pps }} />}
          {drag?.slot && <div className="tl-drop" style={{ left: LABEL_W + drag.slot.t * pps }} />}
        </div>
      </div>
    </div>
  );
}
