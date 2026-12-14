// Preferencias do editor POR USUARIO (nao por projeto): escala, aparencia, layout e espacos de trabalho.
// Salvas no localStorage com versao; ao carregar, tudo e validado e o que estiver corrompido volta ao padrao.

import { create } from 'zustand';
import { CATALOG } from '../core/catalog';
import { BRAND } from '../brand';
import { defaultLayout, validateLayout, WORKSPACES, type LayoutState } from './layout/model';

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
  const layout = validateLayout(r.layout);
  if (!layout) repaired = true;
  const custom: Record<string, LayoutState> = {};
  for (const [k, v] of Object.entries(r.custom ?? {})) {
    const ok = validateLayout(v);
    if (ok && k.trim()) custom[k] = ok;
    else repaired = true;
  }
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
    layout: layout ?? d.layout,
    workspace: typeof r.workspace === 'string' && (r.workspace in WORKSPACES || r.workspace in custom) ? r.workspace : d.workspace,
    custom,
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
}

export const usePrefs = create<PrefsStore>((set, get) => ({
  ...boot.prefs,
  repaired: boot.repaired,
  set: (p) => set(p),
  setLayout: (fn) => set((s) => ({ layout: fn(s.layout) })),
  useWorkspace(id) {
    const s = get();
    const l = s.custom[id] ?? WORKSPACES[id]?.layout;
    if (l) set({ workspace: id, layout: structuredClone(l) });
  },
  saveWorkspace(name) {
    const n = name.trim();
    if (!n) return;
    set((s) => ({ custom: { ...s.custom, [n]: structuredClone(s.layout) }, workspace: n }));
  },
  deleteWorkspace(name) {
    set((s) => {
      const custom = { ...s.custom };
      delete custom[name];
      return { custom, workspace: s.workspace === name ? 'escrita' : s.workspace };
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
    const l = s.custom[s.workspace] ?? WORKSPACES[s.workspace]?.layout ?? defaultLayout();
    set({ layout: structuredClone(l) });
  },
  resetAll: () => set({ ...defaultPrefs(), repaired: false }),
}));

// grava (com pequeno atraso para nao escrever a cada pixel de arrasto de divisoria)
let t: number | undefined;
usePrefs.subscribe((s) => {
  window.clearTimeout(t);
  t = window.setTimeout(() => {
    const { repaired: _r, set: _a, setLayout: _b, useWorkspace: _c, saveWorkspace: _d, deleteWorkspace: _e, resetLayout: _f, resetAll: _g, toggleFav: _h, pushRecent: _i, ...data } = s;
    try {
      localStorage.setItem(KEY, JSON.stringify(data));
    } catch {
      /* preferencia opcional */
    }
  }, 300);
});
