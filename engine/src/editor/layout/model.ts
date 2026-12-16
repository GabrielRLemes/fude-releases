// Modelo do layout do editor: 6 areas fixas com divisorias (estilo Blender: cada area escolhe o tipo de painel e tem abas).
// Puro (sem React) para validar/migrar preferencias salvas e testar.

import { HAS_GENERATOR } from '../../edition';
import { isLabId, labById, type LabId } from '../../labs/registry';

// icones dos paineis: editor/icons.tsx (Phosphor)
export const PANELS = {
  graph: { label: 'Grafo' },
  inspector: { label: 'Propriedades' },
  preview: { label: 'Prévia' },
  palette: { label: 'Nodes' },
  chapters: { label: 'Capítulos' },
  characters: { label: 'Personagens' },
  variables: { label: 'Variáveis' },
  assets: { label: 'Arquivos' },
  gameUi: { label: 'Interface do jogo' },
  problems: { label: 'Problemas' },
  path: { label: 'Caminho' },
  endings: { label: 'Finais' },
  compare: { label: 'Comparar' },
  script: { label: 'Lista de falas' },
  translate: { label: 'Tradução' },
  storyboard: { label: 'Storyboard' },
  generator: { label: 'Gerador' },
} as const;
export type CorePanelId = keyof typeof PANELS;
/** painel do app ou de um lab (labs/registry.ts) */
export type PanelId = CorePanelId | LabId;
/** paineis desta edicao: a lite nao tem o gerador (layouts salvos com ele sao filtrados no validateLayout) */
export const PANEL_IDS = (Object.keys(PANELS) as CorePanelId[]).filter((p) => HAS_GENERATOR || p !== 'generator');
/** paineis que podem ir para outra janela (etapa 5; o grafo ficou para depois) */
export const POPPABLE: readonly CorePanelId[] = HAS_GENERATOR ? ['preview', 'generator'] : ['preview'];
export const isPoppable = (p: unknown): p is CorePanelId => POPPABLE.includes(p as CorePanelId);

export const panelLabel = (p: PanelId): string => (isLabId(p) ? (labById(p)?.label ?? p) : PANELS[p].label);

export const AREAS = ['left', 'main', 'bottomA', 'bottomB', 'rightTop', 'rightBottom'] as const;
export type AreaId = (typeof AREAS)[number];

export interface AreaState {
  tabs: PanelId[];
  active: PanelId | null;
  collapsed: boolean;
}
/** tamanhos em % de cada grupo de divisorias */
export interface Sizes {
  cols: [number, number, number]; // esquerda | centro | direita
  center: [number, number]; // area principal | faixa de baixo
  bottom: [number, number]; // bottomA | bottomB
  right: [number, number]; // rightTop | rightBottom
}
export interface LayoutState {
  v: 1;
  areas: Record<AreaId, AreaState>;
  sizes: Sizes;
  maximized: AreaId | null;
}

const area = (tabs: PanelId[], active = tabs[0] ?? null, collapsed = false): AreaState => ({ tabs, active, collapsed });

export const WORKSPACES: Record<string, { label: string; hint: string; layout: LayoutState }> = {
  escrita: {
    label: 'Escrita',
    hint: 'Grafo grande, propriedades e lista de falas à mão',
    layout: {
      v: 1,
      areas: {
        left: area(['chapters', 'assets', 'characters', 'variables', 'palette', 'gameUi']),
        main: area(['graph']),
        bottomA: area(['problems', 'path', 'endings']),
        bottomB: area(['script', 'translate', 'compare']),
        rightTop: area(['preview']),
        rightBottom: area(['inspector']),
      },
      sizes: { cols: [17, 55, 28], center: [74, 26], bottom: [40, 60], right: [38, 62] },
      maximized: null,
    },
  },
  cena: {
    label: 'Cena',
    hint: 'Prévia grande para montar fundo, personagens e efeitos',
    layout: {
      v: 1,
      areas: {
        left: area(['assets', 'characters', 'chapters', 'palette', 'variables', 'gameUi']),
        main: area(['graph']),
        bottomA: area(['problems', 'path', 'endings']),
        bottomB: area(['script', 'translate', 'compare']),
        rightTop: area(['preview']),
        rightBottom: area(['inspector']),
      },
      sizes: { cols: [16, 42, 42], center: [78, 22], bottom: [40, 60], right: [58, 42] },
      maximized: null,
    },
  },
  // a lite nao tem o espaco "Arte" (ele existe para o gerador); condicional no literal para o texto sair do bundle
  ...(HAS_GENERATOR ? {
  arte: {
    label: 'Arte',
    hint: 'Gerador do ComfyUI acoplado ao lado do grafo',
    layout: {
      v: 1,
      areas: {
        left: area(['assets', 'characters', 'chapters', 'palette', 'variables', 'gameUi']),
        main: area(['graph']),
        bottomA: area(['problems', 'path', 'endings'], 'problems', true),
        bottomB: area(['script', 'translate', 'compare'], 'script', true),
        rightTop: area(['generator']),
        rightBottom: area(['preview', 'inspector']),
      },
      sizes: { cols: [15, 33, 52], center: [80, 20], bottom: [50, 50], right: [72, 28] },
      maximized: null,
    },
  }
  } : {}),
  teste: {
    label: 'Teste',
    hint: 'Prévia no centro, problemas e falas para revisar',
    layout: {
      v: 1,
      areas: {
        left: area(['chapters', 'assets', 'characters', 'variables', 'palette', 'gameUi']),
        main: area(['preview']),
        bottomA: area(['problems', 'path', 'endings']),
        bottomB: area(['script', 'storyboard', 'translate', 'compare'], 'storyboard'),
        rightTop: area(['graph']),
        rightBottom: area(['inspector']),
      },
      sizes: { cols: [16, 50, 34], center: [70, 30], bottom: [45, 55], right: [55, 45] },
      maximized: null,
    },
  },
};
export const DEFAULT_WORKSPACE = 'escrita';
export const defaultLayout = (): LayoutState => structuredClone(WORKSPACES[DEFAULT_WORKSPACE]!.layout);

const num = (x: unknown, lo: number, hi: number): x is number => typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi;
function pair<T extends number[]>(x: unknown, n: number): x is T {
  return Array.isArray(x) && x.length === n && x.every((v) => num(v, 0, 100)) && Math.abs(x.reduce((a: number, b: number) => a + b, 0) - 100) < 1.5;
}

/** o que pode aparecer nas areas alem dos paineis do app: labs ligados; e o que nunca aparece: paineis destacados */
export interface LayoutRules {
  labs?: ReadonlySet<string>;
  hide?: ReadonlySet<string>;
}

/** valida um layout salvo; devolve null se estiver corrompido (quem chama restaura o padrao) */
export function validateLayout(x: unknown, rules: LayoutRules = {}): LayoutState | null {
  if (!x || typeof x !== 'object') return null;
  const l = x as Partial<LayoutState>;
  if (l.v !== 1 || !l.areas || !l.sizes) return null;
  const s = l.sizes;
  if (!pair(s.cols, 3) || !pair(s.center, 2) || !pair(s.bottom, 2) || !pair(s.right, 2)) return null;
  const seen = new Set<PanelId>();
  const areas = {} as Record<AreaId, AreaState>;
  for (const id of AREAS) {
    const a = l.areas[id];
    if (!a || !Array.isArray(a.tabs)) return null;
    const tabs = a.tabs.filter((t): t is PanelId => {
      const known = PANEL_IDS.includes(t as CorePanelId) || (isLabId(t) && !!labById(t) && !!rules.labs?.has(t));
      if (!known || rules.hide?.has(t) || seen.has(t as PanelId)) return false;
      seen.add(t as PanelId); // marca ja na filtragem: duplicata na mesma area tambem sai
      return true;
    });
    areas[id] = { tabs, active: a.active && tabs.includes(a.active) ? a.active : (tabs[0] ?? null), collapsed: !!a.collapsed };
  }
  // area maximizada que ficou vazia (painel removido/destacado/lab desligado) nao prende a tela
  const max = l.maximized && AREAS.includes(l.maximized) && areas[l.maximized].tabs.length ? l.maximized : null;
  return { v: 1, areas, sizes: structuredClone(s) as Sizes, maximized: max };
}

/** onde um painel esta aberto (cada painel aparece em no maximo uma area) */
export const areaOf = (l: LayoutState, p: PanelId): AreaId | null => AREAS.find((a) => l.areas[a].tabs.includes(p)) ?? null;

/** abre o painel na area (movendo de onde estiver) e ativa a aba */
export function openPanel(l: LayoutState, p: PanelId, target?: AreaId): LayoutState {
  const n = structuredClone(l);
  const from = areaOf(n, p);
  const to = target ?? from ?? 'rightBottom';
  if (from && from !== to) {
    const a = n.areas[from];
    a.tabs = a.tabs.filter((t) => t !== p);
    if (a.active === p) a.active = a.tabs[0] ?? null;
  }
  const dst = n.areas[to];
  if (!dst.tabs.includes(p)) dst.tabs.push(p);
  dst.active = p;
  dst.collapsed = false;
  return n;
}

/** fecha a aba do painel (ele volta a ficar disponivel no seletor) */
export function closePanel(l: LayoutState, p: PanelId): LayoutState {
  const n = structuredClone(l);
  const at = areaOf(n, p);
  if (!at) return n;
  const a = n.areas[at];
  a.tabs = a.tabs.filter((t) => t !== p);
  if (a.active === p) a.active = a.tabs[0] ?? null;
  return n;
}
