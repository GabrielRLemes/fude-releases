// Preferencias do editor POR USUARIO (nao por projeto): escala, aparencia, layout e espacos de trabalho.
// Salvas no localStorage com versao; ao carregar, tudo e validado e o que estiver corrompido volta ao padrao.

import { create } from 'zustand';
import { CATALOG } from '../core/catalog';
import { BRAND } from '../brand';
import { areaOf, closePanel, DEFAULT_WORKSPACE, defaultLayout, homeOf, isPoppable, openPanel, validateLayout, WORKSPACES, type CorePanelId, type LayoutRules, type LayoutState, type PanelId } from './layout/model';
import { isLabId, labById } from '../labs/registry';

export type NodeShape = 'square' | 'soft' | 'round';
export type EdgeShape = 'smoothstep' | 'step' | 'bezier' | 'straight';
export type GridStyle = 'lines' | 'dots' | 'none';
export type EdgeAnim = 'none' | 'active' | 'all';
export type Density = 'compact' | 'comfortable';
/** arrastar no vazio do grafo: seleciona (retangulo/laco) ou move a vista */
export type DragMode = 'select' | 'pan';
export type SelectTool = 'rect' | 'lasso';

export interface Prefs {
  v: 1;
  /** escala da interface (0.8..1.5) */
  uiScale: number;
  density: Density;
  accent: string;
  nodeShape: NodeShape;
  edgeShape: EdgeShape;
  grid: GridStyle;
  edgeAnim: EdgeAnim;
  reducedMotion: boolean;
  dragMode: DragMode;
  selectTool: SelectTool;
  favNodes: string[];
  recentNodes: string[];
  layout: LayoutState;
  /** espaco de trabalho ativo (pronto ou salvo) */
  workspace: string;
  custom: Record<string, LayoutState>;
  /** arranjo em que cada espaco ficou, quando o usuario mexeu e foi para outro; "Restaurar layout" volta ao do espaco */
  edited: Record<string, LayoutState>;
  /** labs ligados em Exibir › Recursos em teste (ids `lab:*` registrados) */
  labs: string[];
  /** paineis em outra janela -> id do lugar de onde sairam (para devolver; se sumiu, vale a casa do painel) */
  popouts: Partial<Record<CorePanelId, string>>;
  /** largura do cartao do storyboard (px) */
  storyboardSize: number;
  /** linhas de composicao e encaixe ao arrastar na previa */
  previewGuides: boolean;
}

export const UI_SCALE = { min: 0.8, max: 1.5, step: 0.1 } as const;
const RECENT_LIMIT = 8;
const KEY = 't3vn.editor.prefs.v1';

export const defaultPrefs = (): Prefs => ({
  v: 1,
  uiScale: 1,
  density: 'comfortable',
  accent: BRAND.accent,
  nodeShape: 'soft',
  edgeShape: 'smoothstep',
  grid: 'lines',
  edgeAnim: 'active',
  reducedMotion: false,
  dragMode: 'select',
  selectTool: 'rect',
  favNodes: [],
  recentNodes: [],
  layout: defaultLayout(),
  workspace: 'escrita',
  custom: {},
  edited: {},
  labs: [],
  popouts: {},
  storyboardSize: 220,
  previewGuides: false,
});

export const STORYBOARD_SIZE = { min: 140, max: 420 } as const;

/** regras de layout a partir dos labs ligados e dos paineis destacados */
export const layoutRules = (labs: readonly string[], popouts: Prefs['popouts']): LayoutRules => ({
  labs: new Set(labs),
  hide: new Set(Object.keys(popouts)),
});


/** valida campo a campo; devolve tambem se algo precisou ser restaurado */
export function validatePrefs(raw: unknown): { prefs: Prefs; repaired: boolean } {
  const d = defaultPrefs();
  if (!raw || typeof raw !== 'object') return { prefs: d, repaired: raw !== null && raw !== undefined };
  const r = raw as Partial<Prefs>;
  let repaired = r.v !== 1;
  /** valor salvo invalido (ou ausente) volta ao padrao e marca reparo */
  const oneOf = <T extends string>(x: unknown, list: readonly T[], def: T): T => {
    if (list.includes(x as T)) return x as T;
    repaired = true;
    return def;
  };
  function nodeTypes(value: unknown, limit = Infinity): string[] {
    if (value === undefined) return []; // preferências anteriores à paleta com favoritos
    if (!Array.isArray(value)) {
      repaired = true;
      return [];
    }
    const types = new Set<string>();
    for (const type of value) {
      if (typeof type === 'string' && CATALOG.has(type)) types.add(type);
      if (types.size === limit) break;
    }
    if (types.size !== value.length) repaired = true;
    return [...types];
  }
  // ausentes = preferencias anteriores a etapa 5: padrao sem marcar reparo
  const labs = Array.isArray(r.labs) ? [...new Set(r.labs.filter((x): x is string => isLabId(x) && !!labById(x)))] : [];
  const popouts: Prefs['popouts'] = {};
  if (r.popouts && typeof r.popouts === 'object')
    for (const [k, v] of Object.entries(r.popouts)) if (isPoppable(k) && typeof v === 'string' && v) popouts[k] = v;
  const rules = layoutRules(labs, popouts);
  const sbOk = typeof r.storyboardSize === 'number' && r.storyboardSize >= STORYBOARD_SIZE.min && r.storyboardSize <= STORYBOARD_SIZE.max;
  const layout = validateLayout(r.layout, rules);
  if (!layout) repaired = true;
  const saved = (from: unknown) => {
    const out: Record<string, LayoutState> = {};
    for (const [k, v] of Object.entries(from ?? {})) {
      // destaque so vale para o layout ativo (useWorkspace limpa ao ativar); os salvos guardam o painel
      const ok = validateLayout(v, layoutRules(labs, {}));
      if (ok && k.trim()) out[k] = ok;
      else repaired = true;
    }
    return out;
  };
  const custom = saved(r.custom);
  const edited = saved(r.edited);
  const scaleOk = typeof r.uiScale === 'number' && Number.isFinite(r.uiScale);
  const scale = scaleOk ? Math.min(UI_SCALE.max, Math.max(UI_SCALE.min, r.uiScale as number)) : d.uiScale;
  if (!scaleOk || scale !== r.uiScale) repaired = true;
  const accentOk = typeof r.accent === 'string' && /^#[0-9a-f]{6}$/i.test(r.accent);
  if (!accentOk || typeof r.reducedMotion !== 'boolean') repaired = true;
  const prefs: Prefs = {
    v: 1,
    uiScale: Math.round(scale * 100) / 100,
    density: oneOf(r.density, ['compact', 'comfortable'] as const, d.density),
    accent: accentOk ? (r.accent as string) : d.accent,
    nodeShape: oneOf(r.nodeShape, ['square', 'soft', 'round'] as const, d.nodeShape),
    edgeShape: oneOf(r.edgeShape, ['smoothstep', 'step', 'bezier', 'straight'] as const, d.edgeShape),
    grid: oneOf(r.grid, ['lines', 'dots', 'none'] as const, d.grid),
    edgeAnim: oneOf(r.edgeAnim, ['none', 'active', 'all'] as const, d.edgeAnim),
    reducedMotion: typeof r.reducedMotion === 'boolean' ? r.reducedMotion : d.reducedMotion,
    // ausentes = preferencias anteriores a etapa 3: padrao sem marcar reparo
    dragMode: r.dragMode === undefined ? d.dragMode : oneOf(r.dragMode, ['select', 'pan'] as const, d.dragMode),
    selectTool: r.selectTool === undefined ? d.selectTool : oneOf(r.selectTool, ['rect', 'lasso'] as const, d.selectTool),
    favNodes: nodeTypes(r.favNodes),
    recentNodes: nodeTypes(r.recentNodes, RECENT_LIMIT),
    layout: layout ?? validateLayout(d.layout, rules) ?? d.layout,
    workspace: typeof r.workspace === 'string' && (r.workspace in WORKSPACES || r.workspace in custom) ? r.workspace : d.workspace,
    custom,
    edited,
    labs,
    popouts,
    storyboardSize: sbOk ? (r.storyboardSize as number) : d.storyboardSize,
    previewGuides: r.previewGuides === true,
  };
  return { prefs, repaired };
}

function load(): { prefs: Prefs; repaired: boolean } {
  try {
    const s = localStorage.getItem(KEY);
    return s === null ? { prefs: defaultPrefs(), repaired: false } : validatePrefs(JSON.parse(s));
  } catch {
    return { prefs: defaultPrefs(), repaired: true };
  }
}

const boot = load();

interface PrefsStore extends Prefs {
  /** preferencias corrompidas foram restauradas neste carregamento */
  repaired: boolean;
  set(p: Partial<Prefs>): void;
  setLayout(fn: (l: LayoutState) => LayoutState): void;
  useWorkspace(id: string): void;
  saveWorkspace(name: string): void;
  deleteWorkspace(name: string): void;
  toggleFav(type: string): void;
  pushRecent(type: string): void;
  resetLayout(): void;
  resetAll(): void;
  /** liga/desliga um lab; desligar tira a aba dele de todos os layouts */
  toggleLab(id: string): void;
  /** manda o painel para outra janela (sai da area) */
  popOut(p: CorePanelId): void;
  /** devolve o painel destacado a area de origem */
  dockBack(p: CorePanelId): void;
}

/** o arranjo do espaco, como veio ou como foi salvo */
const original = (s: Pick<Prefs, 'custom'>, id: string): LayoutState | undefined => s.custom[id] ?? WORKSPACES[id]?.layout;
/** o layout ativo com os paineis destacados de volta: e assim que ele fica guardado */
const whole = (s: Pick<Prefs, 'layout' | 'popouts'>): LayoutState =>
  Object.entries(s.popouts).reduce<LayoutState>((l, [p, at]) => openPanel(l, p as PanelId, at), { ...s.layout, maximized: null });

/** layout sem paineis destacados nem labs desligados (nada aparece em dois lugares) */
const clean = (l: LayoutState, s: Pick<Prefs, 'labs' | 'popouts'>): LayoutState => validateLayout(l, layoutRules(s.labs, s.popouts)) ?? l;

/** `edited` com o arranjo do espaco ativo, se a pessoa mexeu nele */
function remember(s: Prefs): Prefs['edited'] {
  const { [s.workspace]: _old, ...edited } = s.edited;
  const left = whole(s);
  const was = original(s, s.workspace);
  const plain = (l: LayoutState) => JSON.stringify(clean(l, { labs: s.labs, popouts: {} }));
  return was && plain(left) === plain(was) ? edited : { ...edited, [s.workspace]: left };
}
/** entra num espaco: o arranjo lembrado vira o ativo, ou vale o original */
function enter(s: Prefs, id: string): Pick<Prefs, 'workspace' | 'edited' | 'layout'> | null {
  const { [id]: mine, ...edited } = s.edited;
  const l = mine ?? original(s, id);
  return l ? { workspace: id, edited, layout: clean(structuredClone(l), s) } : null;
}

export const usePrefs = create<PrefsStore>((set, get) => ({
  ...boot.prefs,
  repaired: boot.repaired,
  set: (p) => set(p),
  setLayout: (fn) => set((s) => {
    const l = fn(s.layout);
    return l === s.layout ? s : { layout: clean(l, s) };
  }),
  useWorkspace(id) {
    const s = get();
    if (id === s.workspace) return; // o arranjo original volta por "Restaurar layout"
    const to = enter({ ...s, edited: remember(s) }, id);
    if (to) set(to);
  },
  saveWorkspace(name) {
    const n = name.trim();
    if (!n) return;
    set((s) => {
      const { [n]: _old, ...edited } = remember(s); // o espaco de origem tambem fica como esta
      return { custom: { ...s.custom, [n]: whole(s) }, edited, workspace: n };
    });
  },
  deleteWorkspace(name) {
    set((s) => {
      const custom = { ...s.custom };
      delete custom[name];
      const { [name]: _old, ...edited } = s.edited;
      // apagar o espaco ativo leva para Escrita, com o arranjo dela
      return { custom, edited, ...(s.workspace === name && enter({ ...s, custom, edited }, DEFAULT_WORKSPACE)) };
    });
  },
  toggleFav(type) {
    if (!CATALOG.has(type)) return;
    set(({ favNodes }) => ({
      favNodes: favNodes.includes(type) ? favNodes.filter((t) => t !== type) : [...favNodes, type],
    }));
  },
  pushRecent(type) {
    if (!CATALOG.has(type)) return;
    set(({ recentNodes }) => ({
      recentNodes: [type, ...recentNodes.filter((t) => t !== type)].slice(0, RECENT_LIMIT),
    }));
  },
  resetLayout() {
    const s = get();
    const l = original(s, s.workspace) ?? defaultLayout();
    set({ layout: clean(structuredClone(l), s) });
  },
  resetAll: () => set({ ...defaultPrefs(), repaired: false }),
  toggleLab(id) {
    if (!isLabId(id) || !labById(id)) return;
    const s = get();
    if (s.labs.includes(id)) {
      const labs = s.labs.filter((x) => x !== id);
      const without = (all: Record<string, LayoutState>) => Object.fromEntries(Object.entries(all).map(([k, l]) => [k, closePanel(l, id as PanelId)]));
      set({ labs, custom: without(s.custom), edited: without(s.edited), layout: clean(closePanel(s.layout, id as PanelId), { labs, popouts: s.popouts }) });
    } else {
      const labs = [...s.labs, id];
      set({ labs, layout: openPanel(s.layout, id as PanelId) });
    }
  },
  popOut(p) {
    const s = get();
    if (!isPoppable(p) || s.popouts[p]) return;
    const from = areaOf(s.layout, p) ?? homeOf(p);
    const popouts = { ...s.popouts, [p]: from };
    set({ popouts, layout: clean(s.layout, { labs: s.labs, popouts }) });
  },
  dockBack(p) {
    const s = get();
    const from = s.popouts[p];
    if (!from) return;
    const popouts = { ...s.popouts };
    delete popouts[p];
    set({ popouts, layout: openPanel(s.layout, p, from) });
  },
}));

interface SharedLayout { v: 1; layout: LayoutState; custom: Record<string, LayoutState>; favNodes: string[] }
/** Arrumação que viaja dentro do .feng: painéis, espaços salvos e nodes favoritos. Nada do computador nem da pessoa. */
export function shareLayout(): string {
  const s = usePrefs.getState();
  return JSON.stringify({ v: 1, layout: whole(s), custom: s.custom, favNodes: s.favNodes } satisfies SharedLayout);
}

/** Prepara a arrumação recebida. null = inválida ou igual à atual; a função devolvida aplica. */
export function receiveLayout(text: string, title: string): (() => void) | null {
  const s = usePrefs.getState();
  let raw: SharedLayout;
  try {
    raw = JSON.parse(text) as SharedLayout;
  } catch {
    return null;
  }
  if (raw?.v !== 1 || !raw.layout) return null;
  // Reusa a validação das preferências; labs desligados aqui não são ligados por um arquivo.
  const { prefs: got } = validatePrefs({ ...defaultPrefs(), labs: s.labs, layout: raw.layout, custom: raw.custom, favNodes: raw.favNodes });
  const plain = (l: LayoutState) => JSON.stringify(clean(l, { labs: s.labs, popouts: {} }));
  const taken = new Set([...Object.keys(s.custom), ...Object.keys(WORKSPACES)]);
  const free = (name: string) => {
    let n = name;
    for (let i = 2; taken.has(n); i++) n = `${name} (${i})`;
    taken.add(n);
    return n;
  };
  const extra = Object.entries(got.custom).filter(([name, l]) => !(s.custom[name] && plain(s.custom[name]) === plain(l)));
  if (plain(got.layout) === plain(whole(s)) && !extra.length) return null;
  return () => {
    const name = free(title.slice(0, 60) || 'Do projeto');
    usePrefs.setState((now) => ({
      custom: { ...now.custom, ...Object.fromEntries(extra.map(([n, l]) => [free(n), l])), [name]: got.layout },
      favNodes: [...new Set([...now.favNodes, ...got.favNodes])],
    }));
    usePrefs.getState().useWorkspace(name);
  };
}

// grava (com pequeno atraso para nao escrever a cada pixel de arrasto de divisoria)
let t: number | undefined;
usePrefs.subscribe((s) => {
  window.clearTimeout(t);
  t = window.setTimeout(() => {
    const { repaired: _r, set: _a, setLayout: _b, useWorkspace: _c, saveWorkspace: _d, deleteWorkspace: _e, resetLayout: _f, resetAll: _g, toggleFav: _h, pushRecent: _i, toggleLab: _j, popOut: _k, dockBack: _l, ...data } = s;
    try {
      localStorage.setItem(KEY, JSON.stringify(data));
    } catch {
      /* preferencia opcional */
    }
  }, 300);
});
