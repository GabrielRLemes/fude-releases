// Pecas de formulario da janela de geracao.

import { useRef, useState, type ReactNode } from 'react';
import { useEditor } from '../store';
import { comfy, flattenOnWhite, type ComfyConfig } from './comfyClient';

export type ImageRef = { name: string; url: string; width: number; height: number };
export type Rect = { x: number; y: number; w: number; h: number };

type IdentityLike = { sex: string; face: string; body: string; hair: string; outfit: string };

/** campos da ficha de identidade (aba Personagem e editor da Variacao) */
export function IdentityFields({ value, onChange }: { value: IdentityLike; onChange: (p: Partial<IdentityLike>) => void }) {
  const area = (k: keyof IdentityLike, label: string, ph: string) => (
    <Field label={label} col>
      <textarea rows={2} placeholder={ph} value={value[k]} onChange={(e) => onChange({ [k]: e.target.value })} />
    </Field>
  );
  return (
    <>
      <Field label="Tipo">
        <select value={['1girl', '1boy', '1other'].includes(value.sex) ? value.sex : '1girl'} onChange={(e) => onChange({ sex: e.target.value })}>
          <option value="1girl">1girl (feminino)</option>
          <option value="1boy">1boy (masculino)</option>
          <option value="1other">1other (outro)</option>
        </select>
      </Field>
      {area('face', 'Rosto (fixo)', 'ex.: heterochromia, yellow right eye, purple left eye, scar across nose, freckles, pointy ears')}
      {area('body', 'Corpo (fixo)', 'ex.: petite, short stature, pale skin, tribal tattoo on left arm, cat tail')}
      {area('hair', 'Cabelo padrão', 'ex.: teal hair, short asymmetrical hair, long braid on left side')}
      {area('outfit', 'Roupa padrão', 'ex.: black hooded cloak, leather belt, shorts, knee boots')}
    </>
  );
}


export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="gen-section">
      <div className="section-title">{title}</div>
      {children}
    </div>
  );
}

export function Field({ label, children, col }: { label: ReactNode; children: ReactNode; col?: boolean }) {
  return (
    <label className={`gen-field ${col ? 'col' : ''}`}>
      <span>{label}</span>
      {children}
    </label>
  );
}

export function Pick({ value, list, onChange, empty }: { value: string; list?: string[]; onChange: (v: string) => void; empty?: string }) {
  const opts = list ?? [];
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} disabled={!list}>
      {empty !== undefined && <option value="">{empty}</option>}
      {value && !opts.includes(value) && <option value={value}>{value} (?)</option>}
      {!list && !value && <option value="">(ComfyUI offline)</option>}
      {opts.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
    </select>
  );
}

export function Slider({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void }) {
  return (
    <label className="gen-field">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="gen-val">{value.toFixed(2)}</span>
    </label>
  );
}

export function Toggle({ label, on, disabled, note, onChange, children }: { label: string; on: boolean; disabled?: boolean; note?: string; onChange: (v: boolean) => void; children: ReactNode }) {
  const active = on && !disabled;
  return (
    <div className={`gen-toggle ${active ? 'on' : ''}`}>
      <label className="inline">
        <input type="checkbox" checked={active} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        <strong>{label}</strong>
        {note && <small className="muted"> ({note})</small>}
      </label>
      {active && <div className="gen-toggle-body">{children}</div>}
    </div>
  );
}

/** onStart (opcional) reserva um token no inicio do envio; ele volta em onChange para o pai descartar envios obsoletos */
export function ImagePicker({
  label,
  value,
  disabled,
  onChange,
  onError,
  onStart,
}: {
  label: string;
  value: ImageRef | null;
  disabled?: boolean;
  onChange: (v: ImageRef | null, token?: number) => void;
  onError: (m: string) => void;
  onStart?: () => number;
}) {
  const project = useEditor((s) => s.project)!;
  const projectName = useEditor((s) => s.projectName)!;
  const store = useEditor((s) => s.store);
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const imgs = project.assets.filter((a) => a.kind === 'image');
  const take = async (src: string, name: string) => {
    setBusy(true);
    const token = onStart?.();
    try {
      const f = await flattenOnWhite(src);
      const up = await comfy.upload(f.blob, name);
      if (useEditor.getState().projectName !== projectName) return;
      onChange({ name: up, url: src, width: f.width, height: f.height }, token);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="gen-picker">
      <div className="gen-picker-thumb">{value ? <img src={value.url} alt="" /> : <span>{busy ? 'enviando…' : label}</span>}</div>
      <div className="gen-picker-actions">
        <select
          value=""
          disabled={disabled || busy}
          onChange={(e) => {
            const a = imgs.find((x) => x.id === e.target.value);
            if (a) void take(store.assetUrl(projectName, a), a.file);
          }}
        >
          <option value="">Do projeto…</option>
          {imgs.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <button disabled={disabled || busy} onClick={() => file.current?.click()}>
          Arquivo…
        </button>
        {value && (
          <button className="icon" title="Tirar imagem" onClick={() => onChange(null)}>
            ✕
          </button>
        )}
        {value && (
          <small className="muted">
            {value.width}×{value.height}
          </small>
        )}
      </div>
      <input
        ref={file}
        type="file"
        hidden
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void take(URL.createObjectURL(f), f.name);
          e.target.value = '';
        }}
      />
    </div>
  );
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export function RectOnImage({ src, rect, onChange }: { src: string; rect: Rect; onChange: (r: Rect) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const pt = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return { x: clamp01((e.clientX - r.left) / r.width), y: clamp01((e.clientY - r.top) / r.height) };
  };
  return (
    <div
      ref={box}
      className="gen-rect"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = pt(e);
      }}
      onPointerMove={(e) => {
        const a = start.current;
        if (!a) return;
        const p = pt(e);
        onChange({ x: Math.min(a.x, p.x), y: Math.min(a.y, p.y), w: Math.abs(p.x - a.x), h: Math.abs(p.y - a.y) });
      }}
      onPointerUp={() => (start.current = null)}
      onPointerCancel={() => (start.current = null)}
    >
      <img src={src} alt="" draggable={false} />
      <div className="gen-rect-sel" style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%` }} />
    </div>
  );
}

export function ConfigBar({ config, onSaved, onError }: { config: ComfyConfig; onSaved: (c: ComfyConfig) => void; onError: (m: string) => void }) {
  const [c, setC] = useState(config);
  return (
    <div className="gen-cfg">
      <label className="inline">
        Endereço <input type="text" value={c.url} onChange={(e) => setC({ ...c, url: e.target.value })} />
      </label>
      <label className="inline">
        Pasta do ComfyUI <input type="text" value={c.comfyDir} onChange={(e) => setC({ ...c, comfyDir: e.target.value })} />
      </label>
      <label className="inline">
        Argumentos extras <input type="text" value={c.extraArgs} onChange={(e) => setC({ ...c, extraArgs: e.target.value })} />
      </label>
      <button
        onClick={() =>
          void comfy
            .saveConfig(c)
            .then((r) => {
              onSaved(r.config);
              onError('Configuração salva.');
            })
            .catch((e: Error) => onError(e.message))
        }
      >
        Salvar
      </button>
      <small className="hint">Os modelos vêm do próprio ComfyUI (extra_model_paths.yaml já inclui Forge e Krea2).</small>
    </div>
  );
}
