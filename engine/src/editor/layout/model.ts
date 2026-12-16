// Modelo do layout do editor: uma arvore de divisoes com paineis em abas, mais as janelas flutuantes.
// Puro (sem React) para validar/migrar preferencias salvas e testar. A posicao na tela sai de geometry.ts.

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

/** lugares dos espacos prontos. Uma folha com esse id e a "casa" dos paineis que abrem ali */
export const HOMES = ['left', 'main', 'bottomA', 'bottomB', 'rightTop', 'rightBottom'] as const;
export type Home = (typeof HOMES)[number];
/** onde cada painel abre quando ninguem diz onde */
const HOME: Record<CorePanelId, Home> = {
  graph: 'main',
  inspector: 'rightBottom',
  preview: 'rightTop', generator: 'rightTop',
  palette: 'left', chapters: 'left', characters: 'left', variables: 'left', assets: 'left', gameUi: 'left',
  problems: 'bottomA', path: 'bottomA', endings: 'bottomA',
  compare: 'bottomB', script: 'bottomB', translate: 'bottomB', storyboard: 'bottomB',
};
export const homeOf = (p: PanelId): Home => (isLabId(p) ? 'bottomB' : HOME[p]);

interface Tabs {
  id: string;
  tabs: PanelId[];
  active: PanelId | null;
}
export interface Leaf extends Tabs { kind: 'leaf'; collapsed: boolean }
export interface Split {
  kind: 'split';
  id: string;
  /** row = lado a lado; col = um em cima do outro */
  dir: 'row' | 'col';
  /** % de cada filho */
  sizes: number[];
  kids: Dock[];
}
export type Dock = Leaf | Split;
/** janela flutuante dentro do editor, em px da bancada. A ultima da lista fica na frente */
export interface Float extends Tabs { x: number; y: number; w: number; h: number }
export interface LayoutState {
  v: 2;
  root: Dock | null;
  floats: Float[];
  maximized: string | null;
}
export type Side = 'left' | 'right' | 'top' | 'bottom';
/** onde uma aba arrastada foi solta */
export type Drop =
  | { at: 'tabs'; id: string; index?: number }
  | { at: 'edge'; id: string; side: Side }
  | { at: 'root'; side: Side }
  | { at: 'gap'; id: string; index: number }
  | { at: 'float'; x: number; y: number; w?: number; h?: number };

export const FLOAT_MIN = { w: 240, h: 150 } as const;
const MAX_FLOATS = 24;

interface AreaV1 { tabs: PanelId[]; active: PanelId | null; collapsed: boolean }
interface SizesV1 { cols: number[]; center: number[]; bottom: number[]; right: number[] }
interface LayoutV1 { areas: Record<Home, AreaV1>; sizes: SizesV1; maximized: Home | null }

/** as 6 areas fixas das versoes ate 0.24 (e dos espacos prontos) como arvore */
function fromV1({ areas, sizes, maximized }: LayoutV1): LayoutState {
  const leaf = (id: Home): Leaf => ({ kind: 'leaf', id, ...structuredClone(areas[id]) });
  const split = (id: string, dir: Split['dir'], s: number[], kids: Dock[]): Split => ({ kind: 'split', id, dir, sizes: [...s], kids });
  return {
    v: 2, floats: [], maximized,
    root: split('cols', 'row', sizes.cols, [
      leaf('left'),
      split('center', 'col', sizes.center, [leaf('main'), split('bottom', 'row', sizes.bottom, [leaf('bottomA'), leaf('bottomB')])]),
      split('right', 'col', sizes.right, [leaf('rightTop'), leaf('rightBottom')]),
    ]),
  };
}

const area = (tabs: PanelId[], active = tabs[0] ?? null, collapsed = false): AreaV1 => ({ tabs, active, collapsed });

export const WORKSPACES: Record<string, { label: string; hint: string; layout: LayoutState }> = {
  escrita: {
    label: 'Escrita',
    hint: 'Grafo grande, propriedades e lista de falas à mão',
    layout: fromV1({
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
    }),
  },
  cena: {
    label: 'Cena',
    hint: 'Prévia grande para montar fundo, personagens e efeitos',
    layout: fromV1({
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
    }),
  },
  // a lite nao tem o espaco "Arte" (ele existe para o gerador); condicional no literal para o texto sair do bundle
  ...(HAS_GENERATOR ? {
  arte: {
    label: 'Arte',
    hint: 'Gerador do ComfyUI acoplado ao lado do grafo',
    layout: fromV1({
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
    }),
  }
  } : {}),
  teste: {
    label: 'Teste',
    hint: 'Prévia no centro, problemas e falas para revisar',
    layout: fromV1({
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
    }),
  },
};
export const DEFAULT_WORKSPACE = 'escrita';
export const defaultLayout = (): LayoutState => structuredClone(WORKSPACES[DEFAULT_WORKSPACE]!.layout);

const num = (x: unknown, lo: number, hi: number): x is number => typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi;
function shares(x: unknown, n: number): x is number[] {
  return Array.isArray(x) && x.length === n && x.every((v) => num(v, 0, 100)) && Math.abs(x.reduce((a: number, b: number) => a + b, 0) - 100) < 1.5;
}
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object';

/** o que pode aparecer nas areas alem dos paineis do app: labs ligados; e o que nunca aparece: paineis destacados */
export interface LayoutRules {
  labs?: ReadonlySet<string>;
  hide?: ReadonlySet<string>;
}

export const leavesOf = (d: Dock | null): Leaf[] => (!d ? [] : d.kind === 'leaf' ? [d] : d.kids.flatMap(leavesOf));
const splitsOf = (d: Dock | null): Split[] => (!d || d.kind === 'leaf' ? [] : [d, ...d.kids.flatMap(splitsOf)]);
export const splitOf = (l: LayoutState, id: string): Split | undefined => splitsOf(l.root).find((s) => s.id === id);
const holders = (l: LayoutState): (Leaf | Float)[] => [...leavesOf(l.root), ...l.floats];
export const holderOf = (l: LayoutState, p: PanelId): Leaf | Float | undefined => holders(l).find((h) => h.tabs.includes(p));
/** id da folha ou da flutuante onde um painel esta aberto (cada painel aparece em no maximo um lugar) */
export const areaOf = (l: LayoutState, p: PanelId): string | null => holderOf(l, p)?.id ?? null;
const parentOf = (root: Dock | null, id: string): Split | undefined => splitsOf(root).find((s) => s.kids.some((k) => k.id === id));

/** linha de paineis dentro de uma coluna (a faixa de baixo): recolhe inteira, para os cabecalhos */
const isStrip = (s: Dock, parent?: Split): boolean => s.kind === 'split' && s.dir === 'row' && parent?.dir === 'col' && s.kids.every((k) => k.kind === 'leaf');
export const isShut = (d: Dock, parent?: Split): boolean => (d.kind === 'leaf' ? d.collapsed : isStrip(d, parent) && d.kids.every((k) => (k as Leaf).collapsed));
/** o que recolhe junto com a folha, e dentro de quem */
function shutUnit(l: LayoutState, id: string): { unit: Dock; parent: Split } | null {
  const row = parentOf(l.root, id);
  if (!row) return null;
  const above = parentOf(l.root, row.id);
  if (isStrip(row, above)) return { unit: row, parent: above! };
  return { unit: row.kids.find((k) => k.id === id)!, parent: row };
}
/** a ultima parte aberta de uma divisao nao recolhe: sobraria um buraco */
export function canCollapse(l: LayoutState, id: string): boolean {
  const u = shutUnit(l, id);
  return !!u && (isShut(u.unit, u.parent) || u.parent.kids.some((k) => k !== u.unit && !isShut(k, u.parent)));
}
/** em que a folha vira ao recolher: so o cabecalho, ou uma faixa de icones. null = nao recolhe */
export const collapsesTo = (l: LayoutState, id: string): 'head' | 'strip' | null =>
  (canCollapse(l, id) ? (shutUnit(l, id)!.parent.dir === 'row' ? 'strip' : 'head') : null);
export function setCollapsed(l: LayoutState, id: string, shut: boolean): LayoutState {
  if (shut && !canCollapse(l, id)) return l;
  const n = structuredClone(l);
  const u = shutUnit(n, id);
  if (u) for (const leaf of leavesOf(u.unit)) leaf.collapsed = shut;
  return n;
}

/** folhas vazias somem, divisoes de um filho so ou repetidas se juntam, tamanhos somam 100 */
function tidy(l: LayoutState): LayoutState {
  const even = (s: number[]): number[] => {
    const sum = s.reduce((a, b) => a + b, 0);
    if (Math.abs(sum - 100) < 0.1) return s;
    return s.map((v) => (sum > 0 ? Math.round((v / sum) * 1e4) / 100 : 100 / s.length));
  };
  const walk = (d: Dock): Dock | null => {
    if (d.kind === 'leaf') return d.tabs.length ? d : null;
    const kids: Dock[] = [];
    const sizes: number[] = [];
    d.kids.forEach((k, i) => {
      const kid = walk(k);
      const size = d.sizes[i]!;
      if (!kid) return;
      if (kid.kind === 'split' && kid.dir === d.dir) kid.kids.forEach((x, j) => { kids.push(x); sizes.push((size * kid.sizes[j]!) / 100); });
      else { kids.push(kid); sizes.push(size); }
    });
    if (kids.length < 2) {
      const only = kids[0];
      if (only?.kind === 'leaf' && d.kids.length > 1) only.collapsed = false; // herdou o espaco todo
      return only ?? null;
    }
    return { ...d, kids, sizes: even(sizes) };
  };
  const root = l.root && walk(l.root);
  const open = (d: Dock | null, parent?: Split) => {
    if (!d) return;
    if (!parent && d.kind === 'leaf') d.collapsed = false;
    if (d.kind !== 'split') return;
    // na faixa de baixo e tudo ou nada: um painel novo nela abre a faixa
    if (isStrip(d, parent) && !isShut(d, parent)) for (const k of d.kids) (k as Leaf).collapsed = false;
    d.kids.forEach((k) => open(k, d));
    if (d.kids.every((k) => isShut(k, d)) && !isStrip(d, parent)) for (const k of leavesOf(d.kids[0]!)) k.collapsed = false;
  };
  open(root);
  const floats = l.floats.filter((f) => f.tabs.length);
  const max = [...leavesOf(root), ...floats].some((h) => h.id === l.maximized) ? l.maximized : null;
  return { v: 2, root, floats, maximized: max };
}

/** valida um layout salvo (o de 6 areas, ate a 0.24, vira arvore); devolve null se estiver corrompido (quem chama restaura o padrao) */
export function validateLayout(x: unknown, rules: LayoutRules = {}): LayoutState | null {
  if (!isObj(x)) return null;
  if (x.v === 1) {
    const { areas, sizes } = x as unknown as LayoutV1;
    if (!isObj(areas) || !isObj(sizes) || HOMES.some((h) => !isObj(areas[h]) || !Array.isArray(areas[h].tabs))) return null;
    if (!shares(sizes.cols, 3) || !shares(sizes.center, 2) || !shares(sizes.bottom, 2) || !shares(sizes.right, 2)) return null;
    return validateLayout(fromV1(x as unknown as LayoutV1), rules);
  }
  if (x.v !== 2 || !Array.isArray(x.floats)) return null;
  const seen = new Set<PanelId>();
  const ids = new Set<string>();
  let ok = true;
  const tabsOf = (h: Record<string, unknown>): Tabs => {
    if (typeof h.id !== 'string' || !h.id || ids.has(h.id) || !Array.isArray(h.tabs)) ok = false;
    ids.add(h.id as string);
    const tabs = (ok ? (h.tabs as unknown[]) : []).filter((t): t is PanelId => {
      const known = PANEL_IDS.includes(t as CorePanelId) || (isLabId(t) && !!labById(t) && !!rules.labs?.has(t));
      if (!known || rules.hide?.has(t as string) || seen.has(t as PanelId)) return false;
      seen.add(t as PanelId); // marca ja na filtragem: duplicata na mesma area tambem sai
      return true;
    });
    return { id: h.id as string, tabs, active: tabs.includes(h.active as PanelId) ? (h.active as PanelId) : (tabs[0] ?? null) };
  };
  const dock = (d: unknown, depth: number): Dock => {
    const bad: Leaf = { kind: 'leaf', id: '', tabs: [], active: null, collapsed: false };
    if (!isObj(d) || depth > 40) { ok = false; return bad; }
    if (d.kind === 'leaf') return { kind: 'leaf', ...tabsOf(d), collapsed: !!d.collapsed };
    if (d.kind !== 'split' || (d.dir !== 'row' && d.dir !== 'col') || typeof d.id !== 'string' || ids.has(d.id) || !Array.isArray(d.kids) || !shares(d.sizes, d.kids.length)) { ok = false; return bad; }
    ids.add(d.id);
    return { kind: 'split', id: d.id, dir: d.dir, sizes: [...d.sizes], kids: d.kids.map((k) => dock(k, depth + 1)) };
  };
  const root = x.root === null ? null : dock(x.root, 0);
  const floats = x.floats.slice(0, MAX_FLOATS).flatMap((f: unknown): Float[] => {
    if (!isObj(f) || ![f.x, f.y, f.w, f.h].every((v) => num(v, 0, 20000))) return [];
    return [{ ...tabsOf(f), x: f.x as number, y: f.y as number, w: Math.max(FLOAT_MIN.w, f.w as number), h: Math.max(FLOAT_MIN.h, f.h as number) }];
  });
  if (!ok) return null;
  return tidy({ v: 2, root, floats, maximized: typeof x.maximized === 'string' ? x.maximized : null });
}

/** id curto ainda nao usado */
function freshId(l: LayoutState): string {
  const used = new Set([...holders(l), ...splitsOf(l.root)].map((h) => h.id));
  for (let i = 1; ; i++) if (!used.has(`d${i}`)) return `d${i}`;
}

/** poe uma folha ao lado de outra parte da arvore, com `share` do espaco dela */
function insertBeside(l: LayoutState, id: string | null, side: Side, leaf: Leaf, share: number) {
  const dir = side === 'left' || side === 'right' ? 'row' : 'col';
  const before = side === 'left' || side === 'top';
  if (!l.root) { l.root = leaf; return; }
  const target = id === null || l.root.id === id ? l.root : [...splitsOf(l.root), ...leavesOf(l.root)].find((d) => d.id === id);
  if (!target) return;
  if (target === l.root && target.kind === 'split' && target.dir === dir) {
    target.sizes = target.sizes.map((s) => s * (1 - share));
    target.kids[before ? 'unshift' : 'push'](leaf);
    target.sizes[before ? 'unshift' : 'push'](share * 100);
    return;
  }
  const parent = parentOf(l.root, target.id);
  if (parent?.dir === dir) {
    const i = parent.kids.indexOf(target);
    const size = parent.sizes[i]!;
    parent.kids.splice(before ? i : i + 1, 0, leaf);
    parent.sizes.splice(i, 1, ...(before ? [size * share, size * (1 - share)] : [size * (1 - share), size * share]));
    return;
  }
  const a = share * 100;
  const wrap: Split = { kind: 'split', id: '', dir, sizes: before ? [a, 100 - a] : [100 - a, a], kids: before ? [leaf, target] : [target, leaf] };
  if (parent) parent.kids[parent.kids.indexOf(target)] = wrap;
  else l.root = wrap;
  wrap.id = freshId(l);
}

/** tira o painel de onde esta. A folha vazia so some no `tidy`: quem foi solto ao lado dela ainda precisa do lugar */
function lift(l: LayoutState, p: PanelId): { id: string; emptied: boolean } | null {
  const h = holderOf(l, p);
  if (!h) return null;
  const at = h.tabs.indexOf(p);
  h.tabs.splice(at, 1);
  if (h.active === p) h.active = h.tabs[Math.min(at, h.tabs.length - 1)] ?? null;
  return { id: h.id, emptied: !h.tabs.length };
}
const put = (h: Tabs, p: PanelId, index = h.tabs.length) => {
  h.tabs.splice(Math.max(0, Math.min(index, h.tabs.length)), 0, p);
  h.active = p;
  if ('collapsed' in h) (h as Leaf).collapsed = false;
};

/** folha para um painel cuja casa nao existe mais: junto dos vizinhos de sempre, ou de volta no lugar dela */
function settle(l: LayoutState, home: Home): Leaf {
  const leaves = leavesOf(l.root);
  const kin = leaves.map((f) => [f, f.tabs.filter((t) => homeOf(t) === home).length] as const).sort((a, b) => b[1] - a[1])[0];
  if (kin?.[1]) return kin[0];
  const leaf: Leaf = { kind: 'leaf', id: home, tabs: [], active: null, collapsed: false };
  if (holders(l).some((h) => h.id === home)) leaf.id = freshId(l);
  const near = (...homes: Home[]) => homes.map((h) => leaves.find((f) => f.id === h)).find(Boolean);
  const below = near('bottomA', 'bottomB');
  const row = below && parentOf(l.root, below.id);
  const main = near('main');
  const [id, side, share]: [string | null, Side, number] =
    home === 'left' ? [null, 'left', 0.17]
      : home === 'main' ? (below ? [row && isStrip(row, parentOf(l.root, row.id)) ? row.id : below.id, 'top', 0.7] : near('left') ? [near('left')!.id, 'right', 0.6] : [null, 'left', 0.6])
        : home === 'bottomA' ? (near('bottomB') ? [near('bottomB')!.id, 'left', 0.4] : [main?.id ?? null, 'bottom', 0.28])
          : home === 'bottomB' ? (near('bottomA') ? [near('bottomA')!.id, 'right', 0.6] : [main?.id ?? null, 'bottom', 0.28])
            : home === 'rightTop' ? (near('rightBottom') ? [near('rightBottom')!.id, 'top', 0.4] : [null, 'right', 0.28])
              : near('rightTop') ? [near('rightTop')!.id, 'bottom', 0.6] : [null, 'right', 0.28];
  insertBeside(l, id, side, leaf, share);
  return leaf;
}

/** abre o painel e ativa a aba. Sem `target`, onde ele ja esta ou na casa dele; com `target`, move para la */
export function openPanel(l: LayoutState, p: PanelId, target?: string): LayoutState {
  const n = structuredClone(l);
  const here = holderOf(n, p);
  if (here && (!target || target === here.id)) {
    here.active = p;
    if ('collapsed' in here && here.collapsed) return openPanel(setCollapsed(n, here.id, false), p);
    if (n.maximized && n.maximized !== here.id) n.maximized = null;
    return 'x' in here ? raise(n, here.id) : n;
  }
  lift(n, p);
  const home = HOMES.find((h) => h === target) ?? homeOf(p);
  const to = holders(n).find((h) => h.id === target) ?? leavesOf(n.root).find((h) => h.id === home) ?? settle(n, home);
  put(to, p);
  if (n.maximized !== to.id) n.maximized = null;
  return tidy(n);
}

/** fecha a aba do painel (ele volta a ficar disponivel no seletor) */
export function closePanel(l: LayoutState, p: PanelId): LayoutState {
  const n = structuredClone(l);
  return lift(n, p) ? tidy(n) : n;
}

/** poe a aba onde ela foi solta. Sem efeito = o mesmo objeto */
export function movePanel(l: LayoutState, p: PanelId, drop: Drop): LayoutState {
  const from = holderOf(l, p);
  if (!from) return l;
  const alone = from.tabs.length === 1;
  if (alone && (drop.at === 'edge' || drop.at === 'tabs') && drop.id === from.id) return l;
  const n = structuredClone(l);
  if (drop.at === 'tabs') {
    const to = holders(n).find((h) => h.id === drop.id);
    if (!to) return l;
    const old = to.tabs.indexOf(p);
    lift(n, p);
    // o indice foi contado com a propria aba na lista
    put(to, p, drop.index === undefined ? undefined : drop.index - (old >= 0 && old < drop.index ? 1 : 0));
  } else if (drop.at === 'float') {
    const size = 'x' in from && alone ? from : { w: drop.w ?? 360, h: drop.h ?? 420 };
    const { id, emptied } = lift(n, p)!;
    n.floats = n.floats.filter((f) => f.tabs.length);
    if (n.floats.length >= MAX_FLOATS) return l;
    n.floats.push({ id: emptied && 'x' in from ? id : freshId(n), tabs: [p], active: p, x: Math.max(0, drop.x), y: Math.max(0, drop.y), w: size.w, h: size.h });
  } else {
    if (drop.at === 'edge' && !leavesOf(n.root).some((f) => f.id === drop.id)) return l;
    const gap = drop.at === 'gap' ? splitOf(n, drop.id) : undefined;
    if (drop.at === 'gap' && !gap?.kids[drop.index]) return l;
    // ja e a vizinha desse intervalo e iria inteira: fica tudo como esta
    if (alone && gap && drop.at === 'gap' && [drop.index - 1, drop.index].some((i) => gap.kids[i]?.id === from.id)) return l;
    const { id, emptied } = lift(n, p)!;
    // a folha que mudou inteira de lugar leva o id: os paineis da casa dela a seguem
    const leaf: Leaf = { kind: 'leaf', id: freshId(n), tabs: [p], active: p, collapsed: false };
    if (drop.at === 'gap') {
      const i = drop.index;
      const [a, b] = [gap!.sizes[i - 1] ?? 0, gap!.sizes[i]!];
      gap!.sizes.splice(Math.max(0, i - 1), i ? 2 : 1, ...(i ? [a * (2 / 3), (a + b) / 3, b * (2 / 3)] : [b / 2, b / 2]));
      gap!.kids.splice(i, 0, leaf);
    } else insertBeside(n, drop.at === 'root' ? null : drop.id, drop.side, leaf, drop.at === 'edge' ? 0.5 : drop.side === 'left' || drop.side === 'right' ? 0.2 : 0.28);
    if (emptied) {
      const old = leavesOf(n.root).find((f) => f.id === id && !f.tabs.length);
      if (old) { old.id = ''; leaf.id = id; }
    }
  }
  n.maximized = null;
  return tidy(n);
}

export function raise(l: LayoutState, id: string): LayoutState {
  const f = l.floats.find((x) => x.id === id);
  return !f || l.floats.at(-1) === f ? l : { ...l, floats: [...l.floats.filter((x) => x !== f), f] };
}
export const placeFloat = (l: LayoutState, id: string, box: Pick<Float, 'x' | 'y' | 'w' | 'h'>): LayoutState => ({
  ...l, floats: l.floats.map((f) => (f.id === id ? { ...f, ...box } : f)),
});
/** as abas de uma flutuante voltam para a casa de cada uma */
export function dockFloat(l: LayoutState, id: string): LayoutState {
  const f = l.floats.find((x) => x.id === id);
  if (!f) return l;
  const active = f.active;
  let n: LayoutState = l;
  for (const p of f.tabs) n = openPanel(closePanel(n, p), p);
  return active ? openPanel(n, active) : n;
}
