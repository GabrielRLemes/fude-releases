// Aba "Interface": edita a caixa de dialogo e os botoes do jogo (node Config: HUD) num lugar so.
// Miniatura ao vivo + "Editor de layout" em tela grande: arrastar a caixa e os botoes, redimensionar a caixa.

import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { configOf, nodesOfType } from '../core/graph';
import { uiBuiltin, uiText } from '../core/i18n/ui';
import { newId } from '../core/ids';
import { DEFAULT_HUD_CONFIG, type HudConfig } from '../core/systems/api';
import { MainMenu } from '../player/screens';
import { choiceStyle, dialogBoxClass, dialogBoxStyle, dialogTextStyle, HUD_BUTTON_LABELS, hudBarStyle, hudButtonVars, HudMock, uiVars } from '../preview/dialogBox';
import { useEditor } from './store';
import { SaveSettings } from './SaveSettings';

const VW = 1280;
const VH = 720;
const r1 = (n: number) => Math.round(n * 10) / 10;

type Slider<K extends keyof HudConfig> = [K, string, number, number, number];
const BOX_SLIDERS: Slider<'dialogWidth' | 'dialogHeight' | 'dialogPadding' | 'dialogOpacity' | 'dialogBorderWidth' | 'dialogRadius' | 'textSize'>[] = [
  ['dialogWidth', 'Largura (%)', 10, 100, 1],
  ['dialogHeight', 'Altura mínima', 40, 700, 5],
  ['dialogPadding', 'Espaço interno', 0, 80, 1],
  ['dialogOpacity', 'Opacidade do fundo', 0, 1, 0.05],
  ['dialogBorderWidth', 'Espessura da borda', 0, 12, 1],
  ['dialogRadius', 'Arredondamento', 0, 60, 1],
  ['textSize', 'Tamanho do texto', 12, 72, 1],
];
const HUD_SLIDERS: Slider<'hudScale' | 'hudGap' | 'hudOpacity'>[] = [
  ['hudScale', 'Tamanho dos botões', 0.5, 3, 0.05],
  ['hudGap', 'Espaço entre botões', 0, 40, 1],
  ['hudOpacity', 'Opacidade do fundo', 0, 1, 0.05],
];

const SIDES: [HudConfig['choiceLayout'], string][] = [['center', 'No centro'], ['left', 'À esquerda'], ['right', 'À direita'], ['bottom', 'Embaixo']];
const VIEWS = { talk: 'Fala', choice: 'Escolha', menu: 'Menu', slots: 'Saves' };
type View = keyof typeof VIEWS;

/** amostra parada das outras telas do jogo, com o mesmo CSS delas */
function ScreenMock({ hud, scale, view }: { hud: HudConfig; scale: number; view: Exclude<View, 'talk'> }) {
  return (
    <div className="mini-stage" inert style={{ width: VW * scale, height: VH * scale }}>
      <div className="stage" style={{ width: VW, height: VH, transform: `scale(${scale})`, background: 'linear-gradient(#3b3f6b,#a9746e)', ...uiVars(hud) }}>
        {view === 'choice' ? (
          <div className={`choices choices-${hud.choiceLayout}`} style={choiceStyle(hud)}>
            {['Ir com ela', 'Ficar aqui', 'Não dizer nada'].map((t) => <button key={t} className="choice-btn">{t}</button>)}
          </div>
        ) : view === 'menu' ? (
          <MainMenu title="Nome do jogo" hud={hud} buttons={['Novo jogo', 'Continuar', 'Carregar', 'Configurações', 'Sair'].map((label) => ({ id: label, label }))} />
        ) : (
          <div className="player-screen">
            <h2>Carregar</h2>
            <div className={`slot-grid slots-${hud.slotLayout}`}>
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <button key={n} className="slot"><strong>Espaço {n}</strong><span>Capítulo {n} · {n * 10}%</span><small>15/12/2026 20:0{n}</small><em>A última fala lida aparece aqui.</em></button>
              ))}
            </div>
            <button className="menu-btn">Voltar</button>
          </div>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------ tela de mentira (miniatura e editor)

type DragKind = 'box' | 'resize' | 'hud';
interface DragStart {
  kind: DragKind;
  x: number;
  y: number;
  base: Partial<HudConfig>;
  boxH: number;
}

function LayoutMock({
  hud,
  scale,
  onDraft,
  onCommit,
  onCancel,
}: {
  hud: HudConfig;
  scale: number;
  onDraft?: (p: Partial<HudConfig>) => void;
  onCommit?: () => void;
  onCancel?: () => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const drag = useRef<DragStart | null>(null);
  const editable = Boolean(onDraft);

  const down = (kind: DragKind) => (e: RPointerEvent<HTMLElement>) => {
    if (!onDraft || !stageRef.current) return;
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const st = stageRef.current.getBoundingClientRect();
    const el = (kind === 'resize' ? (e.currentTarget as HTMLElement).parentElement! : (e.currentTarget as HTMLElement)).getBoundingClientRect();
    const px = (v: number, total: number) => (v / scale / total) * 100;
    // normaliza para posicao livre a partir de onde o elemento esta desenhado
    const base: Partial<HudConfig> =
      kind === 'hud'
        ? { hudPosition: 'custom', hudX: r1(px(el.left - st.left, VW)), hudY: r1(px(el.top - st.top, VH)) }
        : { dialogPosition: 'custom', dialogX: r1(px(el.left - st.left, VW)), dialogY: r1(px(el.top - st.top, VH)), dialogWidth: r1(px(el.width, VW)) };
    drag.current = { kind, x: e.clientX, y: e.clientY, base, boxH: el.height / scale };
    onDraft(base);
  };
  const move = (e: RPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || !onDraft) return;
    const dx = ((e.clientX - d.x) / scale / VW) * 100;
    const dy = ((e.clientY - d.y) / scale / VH) * 100;
    if (d.kind === 'hud') onDraft({ ...d.base, hudX: r1(d.base.hudX! + dx), hudY: r1(d.base.hudY! + dy) });
    else if (d.kind === 'box') onDraft({ ...d.base, dialogX: r1(d.base.dialogX! + dx), dialogY: r1(d.base.dialogY! + dy) });
    else
      onDraft({
        ...d.base,
        dialogWidth: r1(Math.min(100, Math.max(10, d.base.dialogWidth! + dx))),
        dialogHeight: Math.round(Math.min(700, Math.max(40, d.boxH + (e.clientY - d.y) / scale))),
      });
  };
  const up = () => {
    if (!drag.current) return;
    drag.current = null;
    onCommit?.();
  };
  const cancel = () => {
    // pointercancel (ex.: janela perdeu o foco): descarta o rascunho
    drag.current = null;
    onCancel?.();
  };
  const handlers = (kind: DragKind) => (editable ? { onPointerDown: down(kind), onPointerMove: move, onPointerUp: up, onPointerCancel: cancel } : {});
  const project = useEditor((s) => s.project);
  const t = useMemo(() => uiText(project ?? {}), [project]);
  const inBox = hud.hudPosition === 'box';
  const hudStyle: CSSProperties = inBox ? hudButtonVars(hud) : hudBarStyle(hud);

  return (
    <div className={`mini-stage ${editable ? 'is-editable' : ''}`} style={{ width: VW * scale, height: VH * scale }}>
      <div ref={stageRef} className="stage" style={{ width: VW, height: VH, transform: `scale(${scale})`, background: 'linear-gradient(#3b3f6b,#a9746e)' }}>
        <div className={dialogBoxClass(hud)} style={{ ...dialogBoxStyle(hud), cursor: editable ? 'move' : 'default' }} {...handlers('box')}>
          <div className="speaker" style={{ background: '#ff88aa' }}>
            Nome
          </div>
          <div className="dialogue-text" style={dialogTextStyle(hud)}>
            Exemplo de fala na caixa de diálogo.
          </div>
          {inBox && (
            <div className="dialogue-hud" style={hudStyle}>
              <HudMock hud={hud} t={t} />
            </div>
          )}
          {editable && <div className="resize-handle" title="Arraste para redimensionar" {...handlers('resize')} />}
        </div>
        {!inBox && (
          <div className={`hud hud-${hud.hudPosition}`} style={{ ...hudStyle, cursor: editable ? 'move' : undefined }} {...handlers('hud')}>
            <HudMock hud={hud} t={t} />
          </div>
        )}
      </div>
    </div>
  );
}

function LayoutEditor({ hud, onCommit, onClose }: { hud: HudConfig; onCommit: (p: Partial<HudConfig>) => void; onClose: () => void }) {
  const [draft, setDraft] = useState<Partial<HudConfig>>({});
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const [scale, setScale] = useState(0.7);
  useEffect(() => {
    const fit = () => setScale(Math.min((window.innerWidth - 80) / VW, (window.innerHeight - 150) / VH));
    fit();
    window.addEventListener('resize', fit);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('resize', fit);
      window.removeEventListener('keydown', esc);
    };
  }, [onClose]);
  return (
    <div className="layout-editor">
      <div className="layout-editor-bar">
        <strong>Editor de layout</strong>
        <span className="hint">Arraste a caixa e os botões. O canto azul da caixa muda o tamanho. As mudanças são salvas ao soltar.</span>
        <span className="grow" />
        <button className="primary" onClick={onClose}>
          Concluir (Esc)
        </button>
      </div>
      <LayoutMock
        hud={{ ...hud, ...draft }}
        scale={scale}
        onDraft={(p) => setDraft((d) => ({ ...d, ...p }))}
        onCommit={() => {
          onCommit(draftRef.current);
          setDraft({});
        }}
        onCancel={() => setDraft({})}
      />
    </div>
  );
}

// ------------------------------------------------------------ painel

export function InterfacePanel() {
  const project = useEditor((s) => s.project);
  const mutate = useEditor((s) => s.mutate);
  const updateNodeData = useEditor((s) => s.updateNodeData);
  const [editing, setEditing] = useState(false);
  const [view, setView] = useState<View>('talk');
  if (!project) return null;

  const found = nodesOfType(project, 'hudConfig')[0];
  const hud = configOf<HudConfig>(project, 'hudConfig', DEFAULT_HUD_CONFIG);
  const sample = (
    <>
      <div className="ui-sample">
        <div className="row" role="group" aria-label="Tela da amostra">
          {(Object.keys(VIEWS) as View[]).map((v) => <button key={v} className={view === v ? 'on' : ''} aria-pressed={view === v} onClick={() => setView(v)}>{VIEWS[v]}</button>)}
        </div>
        {view === 'talk' ? <LayoutMock hud={hud} scale={236 / VW} /> : <ScreenMock hud={hud} scale={236 / VW} view={view} />}
      </div>
      {view === 'slots' && <SaveSettings project={project} />}
    </>
  );

  if (!found) {
    return (
      <div className="panel interface-panel">
        {sample}
        <p className="hint">Este projeto ainda não tem o node “Config: HUD”.</p>
        <button
          onClick={() =>
            mutate((p) => {
              let g = p.graphs.find((x) => x.kind === 'system');
              if (!g) {
                g = { id: newId('g'), name: 'Sistema', kind: 'system', nodes: [], edges: [] };
                p.graphs.push(g);
              }
              g.nodes.push({ id: newId('n'), type: 'hudConfig', position: { x: 600, y: 400 }, data: { ...DEFAULT_HUD_CONFIG } });
            })
          }
        >
          Criar configuração de interface
        </button>
      </div>
    );
  }
  const ref = { graphId: found.graph.id, nodeId: found.node.id };
  const set = (patch: Partial<HudConfig>) => updateNodeData(ref, patch as Record<string, unknown>);
  const slider = <K extends keyof HudConfig>([k, label, min, max, step]: Slider<K>) => (
    <label key={k} className="field">
      <span>
        {label}: {String(hud[k])}
      </span>
      <input type="range" min={min} max={max} step={step} value={Number(hud[k])} onChange={(e) => set({ [k]: Number(e.target.value) } as Partial<HudConfig>)} />
    </label>
  );
  const color = (k: 'dialogBg' | 'dialogBorderColor' | 'textColor' | 'hudBg' | 'hudTextColor' | 'uiBg' | 'uiText' | 'uiBorder', label: string) => (
    <label key={k} className="inline">
      <input type="color" value={hud[k]} onChange={(e) => set({ [k]: e.target.value })} /> {label}
    </label>
  );

  return (
    <div className="panel interface-panel">
      {sample}
      <button className="primary wide" onClick={() => setEditing(true)}>
        ✥ Editar layout na tela (arrastar)
      </button>
      {editing && createPortal(<LayoutEditor hud={hud} onCommit={set} onClose={() => setEditing(false)} />, document.body)}

      <div className="section-title">Caixa de diálogo</div>
      <label className="field">
        <span>Posição</span>
        <select value={hud.dialogPosition} onChange={(e) => set({ dialogPosition: e.target.value as HudConfig['dialogPosition'] })}>
          <option value="bottom">Embaixo, centralizada</option>
          <option value="middle">Meio, centralizada</option>
          <option value="top">Em cima, centralizada</option>
          <option value="custom">Livre (X/Y)</option>
        </select>
      </label>
      {hud.dialogPosition === 'custom' && (
        <>
          {slider(['dialogX', 'X (%)', -20, 100, 0.5] as Slider<'dialogX'>)}
          {slider(['dialogY', 'Y (%)', -20, 100, 0.5] as Slider<'dialogY'>)}
        </>
      )}
      <label className="field">
        <span>Forma</span>
        <select value={hud.dialogShape} onChange={(e) => set({ dialogShape: e.target.value as HudConfig['dialogShape'] })}>
          <option value="rounded">Arredondada</option>
          <option value="rect">Retangular</option>
          <option value="pill">Pílula</option>
          <option value="speech">Balão de fala</option>
          <option value="none">Sem caixa (só texto)</option>
        </select>
      </label>
      <label className="field">
        <span>Nome de quem fala</span>
        <select value={hud.speakerStyle} onChange={(e) => set({ speakerStyle: e.target.value as HudConfig['speakerStyle'] })}>
          <option value="tag">Etiqueta acima da caixa</option>
          <option value="inside">Dentro da caixa</option>
          <option value="hidden">Escondido</option>
        </select>
      </label>
      {BOX_SLIDERS.map(slider)}
      <label className="field" title="Vale para todas as falas. Cada Fala pode ter o seu jeito">
        <span>Como a fala aparece</span>
        <select value={hud.textReveal} onChange={(e) => set({ textReveal: e.target.value as HudConfig['textReveal'] })}>
          <option value="type">Letra por letra</option>
          <option value="fade">Letras surgindo</option>
          <option value="rise">Letras subindo</option>
          <option value="word">Palavra por palavra</option>
        </select>
      </label>
      <div className="row">
        {color('dialogBg', 'Fundo')}
        {color('dialogBorderColor', 'Borda')}
        {color('textColor', 'Texto')}
      </div>

      <div className="section-title">Escolhas, menu e saves</div>
      <label className="field">
        <span>Escolhas</span>
        <select value={hud.choiceLayout} onChange={(e) => { set({ choiceLayout: e.target.value as HudConfig['choiceLayout'] }); setView('choice'); }}>
          {SIDES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
      </label>
      {slider(['choiceWidth', 'Largura mínima da escolha', 160, 1180, 10] as Slider<'choiceWidth'>)}
      <label className="field">
        <span>Menu principal</span>
        <select value={hud.menuLayout} onChange={(e) => { set({ menuLayout: e.target.value as HudConfig['menuLayout'] }); setView('menu'); }}>
          {SIDES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
      </label>
      <label className="field">
        <span>Salvar e carregar</span>
        <select value={hud.slotLayout} onChange={(e) => { set({ slotLayout: e.target.value as HudConfig['slotLayout'] }); setView('slots'); }}>
          <option value="cards">Cartões</option>
          <option value="list">Lista</option>
        </select>
      </label>
      <label className="field">
        <span>Cores dos botões destas telas</span>
        <select value={hud.uiStyle} onChange={(e) => set({ uiStyle: e.target.value as HudConfig['uiStyle'] })}>
          <option value="classic">Originais</option>
          <option value="custom">Próprias</option>
        </select>
      </label>
      {hud.uiStyle === 'custom' && (
        <>
          <div className="row">
            {color('uiBg', 'Fundo')}
            {color('uiBorder', 'Borda')}
            {color('uiText', 'Texto')}
          </div>
          {slider(['uiOpacity', 'Opacidade do fundo', 0, 1, 0.05] as Slider<'uiOpacity'>)}
          {slider(['uiRadius', 'Arredondamento', 0, 60, 1] as Slider<'uiRadius'>)}
        </>
      )}

      <div className="section-title">Personagens em cena</div>
      <label className="field" title="Durante uma fala, os personagens que não estão falando ficam mais escuros">
        <span>Destacar quem fala</span>
        <select value={hud.speakerFocus} onChange={(e) => set({ speakerFocus: e.target.value as HudConfig['speakerFocus'] })}>
          <option value="off">Não</option>
          <option value="dim">Escurecer os outros personagens</option>
        </select>
      </label>
      {hud.speakerFocus === 'dim' && slider(['speakerDim', 'Quanto escurecer', 0, 1, 0.05] as Slider<'speakerDim'>)}
      {slider(['speakerGrow', 'Aproximar quem fala (0 = não)', 0, 0.3, 0.01] as Slider<'speakerGrow'>)}

      <div className="section-title">Botões do jogo</div>
      <label className="field">
        <span>Onde ficam</span>
        <select value={hud.hudPosition} onChange={(e) => set({ hudPosition: e.target.value as HudConfig['hudPosition'] })}>
          <option value="box">Dentro da caixa de diálogo</option>
          <option value="bottom-right">Canto inferior direito</option>
          <option value="bottom-left">Canto inferior esquerdo</option>
          <option value="top-right">Canto superior direito</option>
          <option value="top-left">Canto superior esquerdo</option>
          <option value="custom">Livre (X/Y)</option>
        </select>
      </label>
      {hud.hudPosition === 'custom' && (
        <>
          {slider(['hudX', 'X (%)', -20, 100, 0.5] as Slider<'hudX'>)}
          {slider(['hudY', 'Y (%)', -20, 100, 0.5] as Slider<'hudY'>)}
        </>
      )}
      <div className="row">
        <label className="inline">
          <input type="radio" checked={hud.hudDirection !== 'column'} onChange={() => set({ hudDirection: 'row' })} /> Em linha
        </label>
        <label className="inline">
          <input type="radio" checked={hud.hudDirection === 'column'} onChange={() => set({ hudDirection: 'column' })} /> Em coluna
        </label>
      </div>
      <label className="field">
        <span>Forma dos botões</span>
        <select value={hud.hudShape} onChange={(e) => set({ hudShape: e.target.value as HudConfig['hudShape'] })}>
          <option value="rounded">Arredondados</option>
          <option value="rect">Retos</option>
          <option value="pill">Pílula</option>
        </select>
      </label>
      {HUD_SLIDERS.map(slider)}
      <div className="row">
        {color('hudBg', 'Fundo')}
        {color('hudTextColor', 'Texto')}
      </div>
      {HUD_BUTTON_LABELS.filter(([, l]) => l !== 'hudQuickLoad').map(([k, label]) => (
        <label key={k} className="inline toggle">
          <input type="checkbox" checked={Boolean(hud[k])} onChange={(e) => set({ [k]: e.target.checked })} />
          {label === 'hudQuickSave' ? 'Salvar rápido / Carregar rápido' : uiBuiltin('pt', label)}
        </label>
      ))}
      <button className="link" onClick={() => set({ ...DEFAULT_HUD_CONFIG })}>
        Restaurar padrão
      </button>
    </div>
  );
}
