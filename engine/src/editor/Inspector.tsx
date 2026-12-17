import { Fragment, useCallback, useRef, useState } from 'react';
import { CARD_TYPES, cardDefaults } from '../core/cards';
import { FX_TYPES, getDef, type FieldDef } from '../core/catalog';
import { RULE_PATTERNS } from '../core/fx/rules';
import { ACTOR_TRANSITIONS, BACKGROUND_TRANSITIONS } from '../core/fx/transitions';
import { NEUTRAL_LOOK, normalizeLook } from '../core/fx/look';
import { fxDef } from '../core/fx/registry';
import { stateAtNode } from '../core/replay';
import { condOf, findNode, incoming, refTargets, variableById } from '../core/graph';
import { newId } from '../core/ids';
import { MAX_TEXT, wrapSelection } from '../core/text/markup';
import type { Clause, Cond, GraphRef, Project, ValidationIssue, VarType } from '../core/types';
import { OPS_BY_TYPE, refKey } from '../core/types';
import { usePreviewSession } from '../preview/previewSession';
import { TypingText } from '../preview/TypingText';
import { FudeEmpty } from './fude';
import { FxPreview, hasFxPreview } from './fxPreview';
import { fold, helpOf } from './nodeHelp';
import { usePrefs } from './prefs';
import { KeysEditor } from './keys/KeysEditor';
import { defaultSway } from '../core/fx/particles';
import { barDefaults, isTarget, readPose } from '../core/fx/targets';
import { retarget } from './keys/keys';
import { AssetField, CharacterImport, NodeSource } from './AssetField';
import { NumberInput } from './NumberInput';
import { SaveSettings } from './SaveSettings';
import { useEditor } from './store';

type Data = Record<string, unknown>;

// ------------------------------------------------------------------ editores basicos

function VarValueInput({ type, value, onChange }: { type: VarType | undefined; value: unknown; onChange: (v: unknown) => void }) {
  if (type === 'bool')
    return (
      <select value={String(value === true || value === 'true')} onChange={(e) => onChange(e.target.value === 'true')}>
        <option value="true">verdadeiro</option>
        <option value="false">falso</option>
      </select>
    );
  if (type === 'number') return <input type="number" value={Number(value ?? 0)} onChange={(e) => onChange(Number(e.target.value))} />;
  return <input type="text" value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />;
}

function VariableSelect({ project, value, onChange, memoryOnly }: { project: Project; value: unknown; onChange: (v: string | null) => void; memoryOnly?: boolean }) {
  return (
    <select value={String(value ?? '')} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">— escolher —</option>
      {project.variables
        .filter((v) => !memoryOnly || v.isMemory)
        .map((v) => (
          <option key={v.id} value={v.id}>
            {v.isMemory ? '🧠 ' : ''}
            {v.name} ({v.type})
          </option>
        ))}
    </select>
  );
}

function CondEditor({ project, value, onChange }: { project: Project; value: unknown; onChange: (c: Cond | null) => void }) {
  const cond = (value ?? null) as Cond | null;
  const { mode, clauses } = condOf(value);
  const emit = (m: 'all' | 'any', cl: Clause[]) => onChange(cl.length === 0 && value === null ? null : m === 'all' ? { all: cl } : { any: cl });
  return (
    <div className="cond">
      <select value={mode} onChange={(e) => emit(e.target.value as 'all' | 'any', clauses)}>
        <option value="all">todas verdadeiras (E)</option>
        <option value="any">alguma verdadeira (OU)</option>
      </select>
      {clauses.map((c, i) => {
        const v = variableById(project, c.varId);
        const ops = v ? OPS_BY_TYPE[v.type] : [];
        const set = (patch: Partial<Clause>) => emit(mode, clauses.map((x, j) => (j === i ? { ...x, ...patch } : x)));
        return (
          <div key={i} className="clause">
            <VariableSelect
              project={project}
              value={c.varId}
              onChange={(id) => {
                const nv = variableById(project, id);
                set({ varId: id ?? '', op: nv ? OPS_BY_TYPE[nv.type][0]! : c.op, value: nv?.default ?? c.value });
              }}
            />
            <select value={c.op} onChange={(e) => set({ op: e.target.value as Clause['op'] })}>
              {ops.map((o) => (
                <option key={o} value={o}>
                  {o === 'is' ? 'é' : o === 'isNot' ? 'não é' : o === 'contains' ? 'contém' : o}
                </option>
              ))}
            </select>
            <VarValueInput type={v?.type} value={c.value} onChange={(val) => set({ value: val as Clause['value'] })} />
            <button className="icon" onClick={() => emit(mode, clauses.filter((_, j) => j !== i))}>
              ✕
            </button>
          </div>
        );
      })}
      <button
        onClick={() => {
          const v = project.variables[0];
          emit(mode, [...clauses, { varId: v?.id ?? '', op: v ? OPS_BY_TYPE[v.type][0]! : 'is', value: v?.default ?? true }]);
        }}
        disabled={project.variables.length === 0}
      >
        + condição
      </button>
      {cond && (
        <button className="link" onClick={() => onChange(null)}>
          remover condição
        </button>
      )}
    </div>
  );
}

const RICH_BUTTONS: { tag: string; label: string; value?: string; title: string }[] = [
  { tag: 'b', label: 'B', title: 'Negrito' },
  { tag: 'i', label: 'I', title: 'Itálico' },
  { tag: 'u', label: 'U', title: 'Sublinhado' },
  { tag: 's', label: 'S', title: 'Riscado' },
  { tag: 'wave', label: '〰', title: 'Onda' },
  { tag: 'shake', label: '≋', title: 'Tremer' },
  { tag: 'bounce', label: '⤒', title: 'Pular' },
  { tag: 'censor', label: 'Censurar', title: 'Censurar com letras embaralhadas' },
  { tag: 'rainbow', label: '🌈', title: 'Arco-íris' },
  { tag: 'glow', label: '✦', title: 'Brilho' },
  { tag: 'size', label: 'A+', value: '1.5', title: 'Maior' },
  { tag: 'size', label: 'a-', value: '0.75', title: 'Menor' },
  { tag: 'speed', label: '⏩', value: '2', title: 'Digitar mais rápido' },
  { tag: 'speed', label: '⏪', value: '0.4', title: 'Digitar mais devagar' },
  { tag: 'pause', label: '⏸', value: '0.5', title: 'Pausa de 0,5s' },
];

/** jeitos prontos: varias marcas de uma vez, que depois se ajustam uma a uma */
const TEXT_PRESETS: { label: string; open: string; close: string }[] = [
  { label: 'Grito', open: '[b][size=1.4][shake=2.5]', close: '[/shake][/size][/b]' },
  { label: 'Sussurro', open: '[i][size=0.8][speed=0.6]', close: '[/speed][/size][/i]' },
  { label: 'Medo', open: '[shake=1][speed=0.7]', close: '[/speed][/shake]' },
  { label: 'Fantasma', open: '[color=#bfe3ff][glow=1.5][wave=5,0.5]', close: '[/wave][/glow][/color]' },
  { label: 'Magia', open: '[rainbow=0.6][glow=1.2]', close: '[/glow][/rainbow]' },
  { label: 'Alegria', open: '[bounce=6,0.8]', close: '[/bounce]' },
];

// ---- parametros de efeito de texto editaveis com o cursor dentro da tag
type ParamDef = { label: string; min: number; max: number; step: number; def: number };
const FX_PARAMS: Record<string, ParamDef[]> = {
  wave: [
    { label: 'Altura', min: 0, max: 40, step: 1, def: 8 },
    { label: 'Velocidade', min: 0.1, max: 5, step: 0.1, def: 1 },
  ],
  bounce: [
    { label: 'Altura', min: 0, max: 40, step: 1, def: 10 },
    { label: 'Velocidade', min: 0.1, max: 5, step: 0.1, def: 1 },
  ],
  shake: [{ label: 'Intensidade', min: 0, max: 10, step: 0.5, def: 1.5 }],
  rainbow: [{ label: 'Velocidade', min: 0.1, max: 5, step: 0.1, def: 1 }],
  glow: [{ label: 'Intensidade', min: 0, max: 3, step: 0.1, def: 1 }],
  neon: [{ label: 'Intensidade', min: 0, max: 3, step: 0.1, def: 1 }],
};
interface TagAt {
  name: string;
  start: number; // indice do '['
  end: number; // indice depois do ']'
  value: string | undefined;
}
/** tag de efeito mais interna que contem o cursor (entre a abertura e o fechamento) */
function fxTagAt(text: string, pos: number): TagAt | null {
  const re = /\[(wave|bounce|shake|rainbow|glow|neon)(?:=([^\]]*))?\]/g;
  let best: TagAt | null = null;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const name = m[1]!;
    const start = m.index;
    const end = start + m[0].length;
    const closeIdx = text.indexOf(`[/${name}]`, end);
    const until = closeIdx === -1 ? text.length : closeIdx + name.length + 3;
    if (pos >= start && pos <= until) best = { name, start, end, value: m[2] };
  }
  return best;
}

function FxParamPanel({ text, tag, onChange }: { text: string; tag: TagAt; onChange: (t: string, delta: number) => void }) {
  const defs = FX_PARAMS[tag.name]!;
  const parts = (tag.value ?? '').split(',');
  const isNeon = tag.name === 'neon';
  const color = isNeon ? parts[0] || '#00ffff' : '';
  const nums = isNeon ? parts.slice(1) : parts;
  const vals = defs.map((d, k) => {
    const n = Number(nums[k]);
    return nums[k] !== undefined && nums[k] !== '' && Number.isFinite(n) ? n : d.def;
  });
  const write = (newVals: number[], newColor = color) => {
    const v = (isNeon ? [newColor, ...newVals] : newVals).join(',');
    const open = `[${tag.name}=${v}]`;
    onChange(text.slice(0, tag.start) + open + text.slice(tag.end), open.length - (tag.end - tag.start));
  };
  return (
    <div className="fx-params">
      <strong>[{tag.name}]</strong>
      {isNeon && <input type="color" value={/^#[0-9a-f]{6}$/i.test(color) ? color : '#00ffff'} onChange={(e) => write(vals, e.target.value)} />}
      {defs.map((d, k) => (
        <label key={d.label}>
          {d.label} {vals[k]}
          <input
            type="range"
            min={d.min}
            max={d.max}
            step={d.step}
            value={vals[k]}
            onChange={(e) => write(vals.map((x, j) => (j === k ? Number(e.target.value) : x)))}
          />
        </label>
      ))}
    </div>
  );
}

function RichTextEditor({ project, value, onChange }: { project: Project; value: unknown; onChange: (v: string) => void }) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const [color, setColor] = useState('#ffcc00');
  const [neon, setNeon] = useState('#ff66cc');
  const [k, setK] = useState(0);
  const [cursor, setCursor] = useState(-1);
  const text = String(value ?? '');
  const tagAt = cursor >= 0 ? fxTagAt(text, cursor) : null;
  const apply = (tag: string, v?: string) => {
    const el = ta.current;
    if (!el) return;
    const r = wrapSelection(text, el.selectionStart, el.selectionEnd, tag, v);
    onChange(r.text);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(r.cursor, r.cursor);
    });
  };
  const wrap = (open: string, close: string) => {
    const el = ta.current;
    if (!el) return;
    const { selectionStart: a, selectionEnd: b } = el;
    onChange(text.slice(0, a) + open + text.slice(a, b) + close + text.slice(b));
    const at = b + open.length;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(at, at);
    });
  };
  const insert = (s: string) => {
    const el = ta.current;
    if (!el) return;
    const a = el.selectionStart;
    onChange(text.slice(0, a) + s + text.slice(el.selectionEnd));
  };
  return (
    <div className="rich">
      <div className="rich-bar">
        {RICH_BUTTONS.map((b, i) => (
          <button key={i} title={b.title} onMouseDown={(e) => e.preventDefault()} onClick={() => apply(b.tag, b.value)}>
            {b.label}
          </button>
        ))}
        <span className="rich-color">
          <input type="color" value={color} onChange={(e) => setColor(e.target.value)} title="Cor do texto" />
          <button onMouseDown={(e) => e.preventDefault()} onClick={() => apply('color', color)}>
            Cor
          </button>
        </span>
        <span className="rich-color">
          <input type="color" value={neon} onChange={(e) => setNeon(e.target.value)} title="Cor do neon" />
          <button onMouseDown={(e) => e.preventDefault()} onClick={() => apply('neon', neon)}>
            Neon
          </button>
        </span>
        <select value="" onChange={(e) => { const p = TEXT_PRESETS[Number(e.target.value)]; if (e.target.value && p) wrap(p.open, p.close); }} title="Aplicar um jeito pronto ao trecho selecionado" aria-label="Jeito pronto">
          <option value="">Jeito…</option>
          {TEXT_PRESETS.map((p, i) => <option key={p.label} value={i}>{p.label}</option>)}
        </select>
        {project.variables.length > 0 && (
          <select value="" onChange={(e) => e.target.value && insert(`{${e.target.value}}`)} title="Inserir variável">
            <option value="">{'{var}'}</option>
            {project.variables.map((v) => (
              <option key={v.id} value={v.name}>
                {v.name}
              </option>
            ))}
          </select>
        )}
      </div>
      <textarea
        ref={ta}
        rows={4}
        maxLength={MAX_TEXT}
        value={text}
        onChange={(e) => {
          onChange(e.target.value);
          setCursor(e.target.selectionStart);
        }}
        onSelect={(e) => setCursor(e.currentTarget.selectionStart)}
      />
      {tagAt && (
        <FxParamPanel
          text={text}
          tag={tagAt}
          onChange={(t, delta) => {
            onChange(t);
            // a tag mudou de tamanho: mantem o cursor no mesmo efeito
            setCursor((c) => (c > tagAt.start ? c + delta : c));
          }}
        />
      )}
      <div className="rich-preview" onClick={() => setK((x) => x + 1)} title="Clique para digitar de novo">
        <TypingText text={text} cps={45} nodeSpeed={1} style={null} playKey={k} complete={false} />
      </div>
      <small className="hint">Selecione um trecho e clique num botão. Cursor dentro de um efeito mostra os ajustes dele. Tags: [b] [color=#hex] [neon=#hex,intens.] [wave=altura,veloc.] [shake=intens.] [bounce=altura,veloc.] [rainbow=veloc.] [glow=intens.] [size=1.5] [speed=2] [pause=0.5] [censor] (embaralhar) [censor=simbolos] (símbolos fixos) [censor=barra] (tarja). Escolha o som da censura na Fala ou em Config: HUD.</small>
    </div>
  );
}

// ------------------------------------------------------------------ campo generico

function Field({ f, data, set, project }: { f: FieldDef; data: Data; set: (patch: Data) => void; project: Project }) {
  const v = data[f.key];
  const put = (val: unknown) => set({ [f.key]: val });
  switch (f.type) {
    case 'text':
      return <input type="text" value={String(v ?? '')} onChange={(e) => put(e.target.value)} />;
    case 'longtext':
      return <textarea rows={3} maxLength={MAX_TEXT} value={String(v ?? '')} onChange={(e) => put(e.target.value)} />;
    case 'richtext':
      return <RichTextEditor project={project} value={v} onChange={put} />;
    case 'number':
      return <NumberInput value={v} onChange={put} f={f} />;
    case 'bool':
      return <input type="checkbox" checked={v === true} onChange={(e) => put(e.target.checked)} />;
    case 'select':
      return (
        <select value={String(v ?? f.options?.[0]?.value ?? '')} onChange={(e) => put(e.target.value)}>
          {f.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    case 'color':
      return (
        <span className="color-field">
          <input type="color" value={/^#[0-9a-f]{6}$/i.test(String(v)) ? String(v) : '#ffffff'} onChange={(e) => put(e.target.value)} />
          {v ? (
            <button className="link" onClick={() => put('')}>
              limpar
            </button>
          ) : null}
        </span>
      );
    case 'asset':
      return <AssetField project={project} value={v} kind={f.assetKind} empty="— nenhum —" onChange={put} read={(d) => d[f.key]} write={(d, id) => { d[f.key] = id; }} />;
    case 'character':
      return (
        <select
          value={String(v ?? '')}
          onChange={(e) => {
            const ch = project.characters.find((c) => c.id === e.target.value);
            const patch: Data = { [f.key]: e.target.value || null };
            if ('expressionId' in data) patch.expressionId = ch?.defaultExpressionId ?? null;
            set(patch);
          }}
        >
          <option value="">{f.key === 'speakerId' ? 'Narrador' : '— escolher —'}</option>
          {project.characters.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      );
    case 'expression': {
      const ch = project.characters.find((c) => c.id === data[f.dependsOn ?? 'characterId']);
      return (
        <select value={String(v ?? '')} onChange={(e) => put(e.target.value || null)} disabled={!ch}>
          <option value="">— padrão —</option>
          {ch?.expressions.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      );
    }
    case 'variable':
      return (
        <VariableSelect
          project={project}
          value={v}
          memoryOnly={f.memoryOnly}
          onChange={(id) => {
            const def = variableById(project, id);
            const patch: Data = { [f.key]: id };
            if ('value' in data && def) patch.value = def.default;
            if ('op' in data && def) patch.op = 'set';
            set(patch);
          }}
        />
      );
    case 'varValue': {
      const def = variableById(project, data[f.dependsOn ?? 'varId']);
      return <VarValueInput type={def?.type} value={v} onChange={put} />;
    }
    case 'cond':
      return <CondEditor project={project} value={v} onChange={put} />;
    case 'graphRef': {
      const opts = refTargets(project, f.refType ?? 'scene');
      const cur = v as GraphRef | null;
      return (
        <select
          value={cur ? `${cur.graphId}|${cur.nodeId}` : ''}
          onChange={(e) => {
            const [graphId, nodeId] = e.target.value.split('|');
            put(graphId && nodeId ? { graphId, nodeId } : null);
          }}
        >
          <option value="">{f.key === 'storyTarget' ? 'Primeiro capítulo com Início' : '— escolher —'}</option>
          {cur && !opts.some(o => o.ref.graphId === cur.graphId && o.ref.nodeId === cur.nodeId) && (
            <option disabled value={`${cur.graphId}|${cur.nodeId}`}>Destino não encontrado</option>
          )}
          {opts.map((o) => (
            <option key={`${o.ref.graphId}|${o.ref.nodeId}`} value={`${o.ref.graphId}|${o.ref.nodeId}`}>
              {o.label}
            </option>
          ))}
        </select>
      );
    }
    case 'transition': {
      const t = (v ?? { kind: 'none', duration: 0.4 }) as { kind: string; duration: number; side?: string; color?: string; rule?: string; ruleAssetId?: string | null; soft?: number; invert?: boolean };
      const actor = 'characterId' in data;
      const out = f.label === 'Saída';
      const defs = actor ? ACTOR_TRANSITIONS : BACKGROUND_TRANSITIONS;
      const def = defs.find((d) => d.value === t.kind);
      return (
        <span className="transition">
          <select value={t.kind} onChange={(e) => put({ ...t, kind: e.target.value })}>
            {defs.map((d) => (
              <option key={d.value} value={d.value}>
                {(d.value === 'offscreen' ? (out ? 'Para fora da tela' : 'De fora da tela') : d.label).toLowerCase()}
              </option>
            ))}
          </select>
          {def?.colored && (
            <input type="color" title="Cor do meio da passagem" aria-label="Cor" value={/^#[0-9a-f]{6}$/i.test(t.color ?? '') ? t.color : '#000000'} onChange={(e) => put({ ...t, color: e.target.value })} />
          )}
          {def?.sided && (
            <select aria-label="Lado" title={out ? 'Para que lado sai' : 'De que lado vem'} value={t.side ?? 'right'} onChange={(e) => put({ ...t, side: e.target.value })}>
              <option value="left">{out ? 'para a esquerda' : 'da esquerda'}</option>
              <option value="right">{out ? 'para a direita' : 'da direita'}</option>
              <option value="top">{out ? 'para cima' : 'de cima'}</option>
              <option value="bottom">{out ? 'para baixo' : 'de baixo'}</option>
            </select>
          )}
          <NumberInput value={t.duration} f={{ ...f, min: 0, max: 10, step: 0.1 }} onChange={(d) => put({ ...t, duration: d })} />s
          {t.kind === 'rule' && (
            <span className="transition-rule">
              <select aria-label="Desenho" title="Desenho que decide por onde o fundo novo aparece" value={t.rule ?? 'diagonal'} onChange={(e) => put({ ...t, rule: e.target.value })}>
                {Object.entries(RULE_PATTERNS).map(([value, label]) => <option key={value} value={value}>{label.toLowerCase()}</option>)}
                <option value="image">imagem do projeto</option>
              </select>
              {t.rule === 'image' && (
                <span title="Imagem em tons de cinza: o escuro aparece primeiro">
                  <AssetField project={project} value={t.ruleAssetId} mask empty="— escolher —" label="Imagem do desenho" onChange={(id) => put({ ...t, ruleAssetId: id })}
                    read={(d) => [(d[f.key] as typeof t | undefined)?.kind, (d[f.key] as typeof t | undefined)?.rule, (d[f.key] as typeof t | undefined)?.ruleAssetId]}
                    write={(d, id) => { d[f.key] = { ...(d[f.key] as object), ruleAssetId: id }; }} />
                </span>
              )}
              <label title="0 = borda dura; 1 = bem suave">borda <input type="range" min={0} max={1} step={0.05} value={t.soft ?? 0.2} onChange={(e) => put({ ...t, soft: Number(e.target.value) })} /></label>
              <label><input type="checkbox" checked={t.invert === true} onChange={(e) => put({ ...t, invert: e.target.checked })} /> inverter</label>
            </span>
          )}
        </span>
      );
    }
    case 'items': {
      const list = (Array.isArray(v) ? v : []) as Data[];
      const setList = (next: Data[]) => put(next);
      return (
        <div className="items">
          {list.map((item, i) => (
            <div key={String(item.id)} className="item">
              <div className="item-head">
                {f.itemLabel} {i + 1}
                <span className="item-actions">
                  <button className="icon" disabled={i === 0} onClick={() => setList(list.map((x, j) => (j === i - 1 ? list[i]! : j === i ? list[i - 1]! : x)))}>
                    ↑
                  </button>
                  <button
                    className="icon"
                    disabled={i === list.length - 1}
                    onClick={() => setList(list.map((x, j) => (j === i + 1 ? list[i]! : j === i ? list[i + 1]! : x)))}
                  >
                    ↓
                  </button>
                  <button className="icon" onClick={() => setList(list.filter((_, j) => j !== i))}>
                    ✕
                  </button>
                </span>
              </div>
              <div style={f.key === 'buttons' ? { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 6 } : undefined}>
                {f.itemFields?.map((sf) => (
                  <label key={sf.key} className="field">
                    <span>{sf.label}</span>
                    <Field
                      f={sf}
                      data={{ ...item, ...(sf.dependsOn ? { [sf.dependsOn]: data[sf.dependsOn] } : {}) }}
                      project={project}
                      set={(patch) => setList(list.map((x, j) => (j === i ? { ...x, ...patch } : x)))}
                    />
                  </label>
                ))}
              </div>
            </div>
          ))}
          <button
            onClick={() => {
              const blank: Data = { id: newId(f.key.slice(0, 3)) };
              for (const sf of f.itemFields ?? []) blank[sf.key] = sf.type === 'cond' ? null : sf.type === 'text' ? `${f.itemLabel} ${list.length + 1}` : sf.options?.[0]?.value ?? '';
              setList([...list, blank]);
            }}
          >
            + {f.itemLabel}
          </button>
        </div>
      );
    }
  }
}

// ------------------------------------------------------------------ efeitos empilhados (showCharacter)

function EffectsList({ graphId, nodeId }: { graphId: string; nodeId: string }) {
  const project = useEditor((s) => s.project)!;
  const { addNode, connect, select, setEdgeOrder, deleteEdges } = useEditor.getState();
  const graph = project.graphs.find((g) => g.id === graphId)!;
  const node = graph.nodes.find((n) => n.id === nodeId)!;
  const edges = incoming(graph, nodeId, 'effects');
  const [pick, setPick] = useState(FX_TYPES[0] ?? 'fxShake');
  const move = (i: number, dir: -1 | 1) => {
    const ids = edges.map((e) => e.id);
    const j = i + dir;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    setEdgeOrder(graphId, ids);
  };
  return (
    <div className="effects-list">
      <div className="section-title">Efeitos (em ordem)</div>
      {edges.length === 0 && <small className="hint">Nenhum efeito ligado.</small>}
      {edges.map((e, i) => {
        const src = graph.nodes.find((n) => n.id === e.source);
        return (
          <div key={e.id} className="effect-row">
            <button className="link" onClick={() => select({ graphId, nodeId: e.source }, true)}>
              {i + 1}. {getDef(src?.type ?? '')?.label ?? '?'}
            </button>
            <span>
              <button className="icon" disabled={i === 0} onClick={() => move(i, -1)}>
                ↑
              </button>
              <button className="icon" disabled={i === edges.length - 1} onClick={() => move(i, 1)}>
                ↓
              </button>
              <button className="icon" title="Desligar" onClick={() => deleteEdges(graphId, [e.id])}>
                ✕
              </button>
            </span>
          </div>
        );
      })}
      <div className="effect-add">
        <select value={pick} onChange={(e) => setPick(e.target.value)}>
          {FX_TYPES.map((t) => (
            <option key={t} value={t}>
              {getDef(t)?.label}
            </option>
          ))}
        </select>
        <button
          onClick={() => {
            const id = addNode(pick, { x: node.position.x - 260, y: node.position.y + 140 + edges.length * 90 });
            if (id) connect(graphId, { source: id, sourceHandle: 'value', target: nodeId, targetHandle: 'effects' });
            select({ graphId, nodeId });
          }}
        >
          + efeito
        </button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ pose (Mostrar e Mover personagem)

interface Pose { x: number; y: number; scale: number; flip: boolean }
/** copiada de um node para colar em outro; vale ate fechar o programa */
let copiedPose: Pose | null = null;

function PoseTools({ project, source, data, set }: { project: Project; source: GraphRef; data: Data; set: (patch: Data) => void }) {
  const [note, setNote] = useState('');
  const [, refresh] = useState(0);
  const move = findNode(project, source)?.node.type === 'moveCharacter';
  const id = String(data.characterId ?? '');
  const at = (when: 'before' | 'after'): Pose | null => {
    // o mesmo caminho que a previa mostra
    const c = stateAtNode(project, source, { preferredChoices: usePreviewSession.getState().prefs })[when].characters.find((x) => x.characterId === id);
    return c ? { x: c.x, y: c.y, scale: c.scale, flip: c.flip } : null;
  };
  /** pose que este node deixa. Mover pode manter o tamanho e o lado de antes: ai quem sabe e a cena */
  const own = (): Pose | null => {
    if (move) {
      const pose = at('after');
      if (pose) return pose;
      if (data.changeScale !== true || (data.side !== 'flip' && data.side !== 'normal')) {
        setNote('O personagem não está em cena antes deste node: não dá para saber o tamanho e o lado que ele mantém.');
        return null;
      }
    }
    const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
    return { x: num(data.x, 50), y: num(data.y, 100), scale: num(data.scale, 1), flip: move ? data.side === 'flip' : data.flip === true };
  };
  const put = (p: Pose, msg: string) => {
    set(move ? { x: p.x, y: p.y, changeScale: true, scale: p.scale, side: p.flip ? 'flip' : 'normal' } : { ...p });
    setNote(msg);
  };
  return (
    <div className="pose-tools">
      <span>Pose</span>
      <div className="row">
        {([['Esquerda', 25], ['Centro', 50], ['Direita', 75]] as const).map(([label, x]) => (
          <button key={x} onClick={() => set({ x })}>{label}</button>
        ))}
      </div>
      <div className="row">
        <button title="Copia posição, tamanho e lado" onClick={() => { const p = own(); if (p) { copiedPose = p; setNote('Pose copiada.'); refresh((n) => n + 1); } }}>Copiar pose</button>
        <button disabled={!copiedPose} onClick={() => copiedPose && put(copiedPose, 'Pose colada.')}>Colar pose</button>
      </div>
      <div className="row">
        <button title="Leva para o outro lado da tela, virado" onClick={() => { const p = own(); if (p) put({ ...p, x: 100 - p.x, flip: !p.flip }, 'Lado espelhado.'); }}>Espelhar lado</button>
        <button title="Onde o personagem está logo antes deste node" disabled={!id}
          onClick={() => { const p = at('before'); if (p) put(p, 'Pose de agora aplicada.'); else setNote('O personagem não está em cena antes deste node.'); }}>
          Usar a pose de agora
        </button>
      </div>
      {note && <small className="hint" role="status">{note}</small>}
    </div>
  );
}

// ------------------------------------------------------------------ inspetor

export function Inspector({ issues }: { issues: ValidationIssue[] }) {
  const project = useEditor((s) => s.project);
  const selected = useEditor((s) => s.selected);
  const updateNodeData = useEditor((s) => s.updateNodeData);
  const deleteNodes = useEditor((s) => s.deleteNodes);
  if (!project || !selected)
    return (
      <FudeEmpty kind="vazio-inspetor">
        <b>Nada selecionado</b>
        <span>Selecione um node no grafo para editar aqui.</span>
      </FudeEmpty>
    );
  const found = findNode(project, selected);
  if (!found) return <div className="inspector empty">Node não encontrado.</div>;
  const def = getDef(found.node.type);
  if (!def) return <div className="inspector empty">Tipo desconhecido: {found.node.type}</div>;
  const set = (patch: Data) => {
    // "Personalizado" comeca do clima que estava escolhido, em vez de voltar para as cores neutras
    const from = def.type === 'colorLook' && patch.preset === 'custom' && found.node.data.preset !== 'custom'
      ? normalizeLook(found.node.data).value ?? NEUTRAL_LOOK : null;
    // Animar: trocar de personagem para camera (ou o contrario) troca tambem as chaves, no mesmo passo
    let keys = null;
    const firstActor = patch.characterId && !found.node.data.characterId &&
      Array.isArray(found.node.data.keys) && found.node.data.keys.length === 1;
    if (def.type === 'animate' && (isTarget(patch.target) || firstActor)) {
      const target = isTarget(patch.target) ? patch.target : 'character';
      const before = stateAtNode(project, selected, { preferredChoices: usePreviewSession.getState().prefs }).before;
      keys = retarget(found.node.data, target, readPose(before, target, patch.characterId ?? found.node.data.characterId));
    }
    updateNodeData(selected, from ? { ...from, ...patch } : keys ? { ...patch, keys } : patch);
  };
  // node Fim antigo nao tem os campos do cartao: mostra o que o jogo usa no lugar
  const data: Data = def.type === 'sceneMask' ? { ease: 'smooth', ...barDefaults(Number(found.node.data.size ?? 12)), ...found.node.data }
    : def.type === 'particles' ? { opacity: 1, direction: 0, sway: defaultSway(found.node.data.kind), spin: 0, ...found.node.data }
    : CARD_TYPES.includes(def.type) ? { ...cardDefaults(def.type), ...found.node.data } : found.node.data;
  // o efeito rapido so mostra os ajustes que o efeito escolhido tem (silhueta: nenhum; preto e branco: so intensidade)
  const quick = fxDef(data.quickFx);
  const defaults = def.defaults();
  const fields = def.fields.filter((f) => {
    if (f.showIf) return [f.showIf].flat().every((c) => c.in.includes(String(data[c.key] ?? defaults[c.key])));
    if (quick && f.key === 'quickIntensity') return quick.params.some((p) => p.key === 'intensity');
    if (quick && f.key === 'quickSpeed') return quick.params.some((p) => p.key === 'speed');
    return true;
  });
  const mine = issues.filter((i) => i.ref?.graphId === selected.graphId && i.ref.nodeId === selected.nodeId);
  const showSaves = ['gameBoot', 'mainMenu', 'continueGame', 'loadScreen', 'saveScreen'].includes(def.type);

  return (
    <NodeSource.Provider value={selected}>
    <div className="inspector">
      <div className={`insp-head cat-${fold(def.category).replace(/[^a-z]/g, '')}`}>
        <h3>{def.label}</h3>
        <button className="danger" onClick={() => deleteNodes(selected.graphId, [selected.nodeId])}>
          Apagar
        </button>
      </div>
      <InspectorHelp type={def.type} data={data} project={project} />
      {mine.map((i, k) => (
        <div key={k} className={`issue ${i.severity}`}>
          {i.severity === 'error' ? '⛔' : '⚠'} {i.message}
        </div>
      ))}
      {def.fields.length === 0 && !showSaves && <small className="hint">Este node não tem campos.</small>}
      {def.type === 'sceneMask' && data.shape === 'bars' && <div className="row" style={{ flexWrap: 'wrap' }}>
        {Object.entries({ 'Cima e baixo': [12, 12, 0, 0], 'Só em cima': [12, 0, 0, 0], 'Só embaixo': [0, 12, 0, 0],
          'Dos lados': [0, 0, 12, 12], Janela: [12, 12, 12, 12] }).map(([label, [top, bottom, left, right]]) =>
          <button key={label} onClick={() => set({ top, bottom, left, right })}>{label}</button>)}
      </div>}
      {fields.map((f) => f.type === 'keys' ? (
        // fora de <label>: um clique na faixa nao pode acionar o primeiro botao dela
        <div key={f.key} className="field field-block">
          <span>{f.label}</span>
          <KeysEditor key={refKey(selected)} project={project} source={selected} data={data} set={set} />
        </div>
      ) : f.type === 'items' ? (
        <div key={f.key} className="field field-block">
          <span>{f.label}</span>
          <Field f={f} data={data} set={set} project={project} />
        </div>
      ) : (
        <Fragment key={f.key}>
          <label className={`field ${f.type === 'richtext' || f.type === 'longtext' || f.type === 'cond' || f.type === 'asset' ? 'field-block' : ''}`}>
            <span>{f.label}</span>
            <Field f={f} data={data} set={set} project={project} />
          </label>
          {(f.type === 'expression' || (f.key === 'characterId' && !('expressionId' in data))) && <CharacterImport data={data} />}
        </Fragment>
      ))}
      {showSaves && <SaveSettings project={project} />}
      {(found.node.type === 'showCharacter' || found.node.type === 'moveCharacter') && (
        <PoseTools key={selected.nodeId} project={project} source={selected} data={data} set={set} />
      )}
      {found.node.type === 'showCharacter' && <EffectsList graphId={selected.graphId} nodeId={selected.nodeId} />}
      <small className="node-id">id: {found.node.id}</small>
    </div>
    </NodeSource.Provider>
  );
}

/** topo do inspetor: o que o node faz, exemplo ao vivo (com os valores do node) e dicas recolhidas */
function InspectorHelp({ type, data, project }: { type: string; data: Data; project: Project }) {
  const reducedMotion = usePrefs((s) => s.reducedMotion);
  const store = useEditor((s) => s.store);
  const projectName = useEditor((s) => s.projectName);
  const [w, setW] = useState(0);
  const ro = useRef<ResizeObserver | null>(null);
  const measure = useCallback((el: HTMLDivElement | null) => {
    ro.current?.disconnect();
    if (!el) return;
    ro.current = new ResizeObserver(([e]) => setW(Math.floor(e!.contentRect.width)));
    ro.current.observe(el);
  }, []);
  const h = helpOf(type);
  const preview = hasFxPreview(type);
  if (!h && !preview) return null;
  const audio = type === 'playAudio' && projectName ? project.assets.find((a) => a.id === data.assetId) : undefined;
  const imageUrl = (id: string) => {
    const image = project.assets.find((a) => a.id === id && a.kind === 'image');
    return image && projectName ? store.assetUrl(projectName, image) : null;
  };
  const assetUrl = audio && projectName ? (store.assetUrl(projectName, audio) ?? undefined) : undefined;
  return (
    <div className="insp-help" ref={measure}>
      {preview && w > 0 && <FxPreview nodeType={type} data={data} width={Math.min(w - 18, 420)} assetUrl={assetUrl} imageUrl={imageUrl} reducedMotion={reducedMotion} />}
      {h && (
        <div className="txt">
          <p>{h.line}</p>
          <p className="ex">{h.example}</p>
          {h.tips?.length ? (
            <details>
              <summary>Dicas</summary>
              <ul>
                {h.tips.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      )}
    </div>
  );
}
