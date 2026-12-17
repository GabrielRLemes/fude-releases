// Catalogo declarativo de nodes (D5 + R1). Define sockets, campos editaveis e defaults.
// A execucao fica em interpreter.ts; o calculo de nodes de dados em data.ts.

import {
  DEFAULT_HUD_CONFIG,
  DEFAULT_PROGRESS_CONFIG,
  DEFAULT_REWIND_CONFIG,
  DEFAULT_SAVE_CONFIG,
} from './systems/api';
import { MASK_SHAPES } from './fx/rules';
import { TARGETS } from './fx/targets';
import { PARTICLE_PRESETS } from './fx/particles';
import { CAMERA_LIMITS } from './fx/camera';
import { ACT_OPTIONS, normalizeAct } from './fx/acts';
import { LOOK_LIMITS, LOOK_PRESETS, NEUTRAL_LOOK } from './fx/look';
import { FX_DEFS, intensityParam, QUICK_FX_OPTIONS, speedParam } from './fx/registry';
import { CARD_LIMITS, cardDefaults } from './cards';
import { newId } from './ids';
import type { DataType, EffectKind, GraphKind } from './types';

export interface SocketDef {
  id: string;
  label: string;
  kind: 'flow' | 'data';
  dataType?: DataType;
  /** entrada que aceita varias arestas, com ordem persistida (R1.3) */
  multi?: boolean;
}

export type FieldType =
  | 'text'
  | 'longtext'
  | 'richtext'
  | 'number'
  | 'bool'
  | 'select'
  | 'color'
  | 'asset'
  | 'character'
  | 'expression'
  | 'variable'
  | 'varValue'
  | 'cond'
  | 'graphRef'
  | 'keys'
  | 'items'
  | 'transition';

type FieldCondition = { key: string; in: string[] };

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  showIf?: FieldCondition | FieldCondition[];
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  step?: number;
  assetKind?: 'image' | 'audio' | 'video';
  /** para graphRef: tipo de node alvo */
  refType?: 'start' | 'scene';
  /** para variable: so memorias */
  memoryOnly?: boolean;
  /** para expression/varValue: campo irmao que define o personagem/variavel */
  dependsOn?: string;
  /** para items: campos de cada item (cada item recebe `id` estavel automaticamente) */
  itemFields?: FieldDef[];
  itemLabel?: string;
  /** para items: o item gera uma saida flow `out:<id>` */
  itemOutputs?: boolean;
}

export type Category = 'Estrutura' | 'Cena' | 'Texto' | 'Lógica' | 'Efeitos' | 'Áudio' | 'Sistema' | 'Configuração';

export interface NodeDef {
  type: string;
  label: string;
  category: Category;
  graphKinds: GraphKind[];
  /** 'project' = no maximo 1 no projeto; 'graph' = no maximo 1 por grafo */
  singleton?: 'project' | 'graph';
  /** node que interrompe a execucao esperando o jogador/host */
  blocking?: boolean;
  /** node de dados puro (sem flow) */
  pure?: boolean;
  /** node de configuracao lido pelo runtime (sem sockets) */
  config?: boolean;
  inputs: (data: Record<string, unknown>) => SocketDef[];
  outputs: (data: Record<string, unknown>) => SocketDef[];
  fields: FieldDef[];
  defaults: () => Record<string, unknown>;
}

const FLOW_IN: SocketDef = { id: 'in', label: '', kind: 'flow' };
const FLOW_OUT: SocketDef = { id: 'out', label: '', kind: 'flow' };
const none = (): SocketDef[] => [];
const flowIn = (): SocketDef[] => [FLOW_IN];
const flowOut = (): SocketDef[] => [FLOW_OUT];

const textReveals = { type: 'Letra por letra', fade: 'Letras surgindo', rise: 'Letras subindo', word: 'Palavra por palavra' };

const uiLayouts = { center: 'Centro', left: 'Esquerda', right: 'Direita', bottom: 'Embaixo' };

function cardSelect(key: string, label: string, choices: Record<string, string>): FieldDef {
  return { key, label, type: 'select', options: Object.entries(choices).map(([value, label]) => ({ value, label })) };
}
const emitting = { key: 'kind', in: Object.keys(PARTICLE_PRESETS) };
const masked = { key: 'shape', in: Object.keys(MASK_SHAPES) };
const positioned = { key: 'shape', in: masked.in.filter(s => s !== 'bars') };
const lit = { key: 'kind', in: ['halo', 'rays'] };
const fadeField: FieldDef = { key: 'duration', label: 'Transição (s)', type: 'number', min: 0, max: 60, step: 0.1 };
const characterMode = { key: 'mode', in: ['character'] };
const pointMode = { key: 'mode', in: ['point'] };
const moveFields: FieldDef[] = [
  { key: 'duration', label: 'Duração (s)', type: 'number', min: CAMERA_LIMITS.duration[0], max: CAMERA_LIMITS.duration[1], step: 0.1 },
  cardSelect('ease', 'Movimento', { smooth: 'Começa e termina devagar', linear: 'Velocidade constante', in: 'Acelera', out: 'Desacelera' }),
];

function cardNumber(key: keyof typeof CARD_LIMITS, label: string): FieldDef {
  const [min, max] = CARD_LIMITS[key];
  return { key, label, type: 'number', min, max, step: key === 'dim' ? 0.05 : 0.1 };
}
function cardStyle(title = false): FieldDef[] {
  const full = { key: 'layout', in: ['full'] };
  const image = { key: 'back', in: ['image'] };
  return [
    { ...cardSelect('back', 'Fundo', { color: 'Cor sólida', image: 'Imagem', scene: 'Cena atual' }), showIf: title ? full : undefined },
    { key: 'bgAssetId', label: 'Imagem de fundo', type: 'asset', assetKind: 'image', showIf: title ? [full, image] : image },
    { key: 'backColor', label: 'Cor de fundo', type: 'color' },
    cardNumber('dim', 'Opacidade da cor sobre a cena ou imagem'),
    { key: 'textColor', label: 'Cor do texto', type: 'color' },
    cardSelect('enter', 'Entrada', { none: 'Sem animação', fade: 'Aparecer aos poucos', rise: 'Subir', zoom: 'Aproximar', reveal: 'Revelar' }),
    cardNumber('fade', 'Duração de cada animação (segundos)'),
  ];
}
const cardTime: FieldDef[] = [
  cardNumber('seconds', 'Tempo por tela (segundos)'),
  { key: 'manual', label: 'Só passar com clique', type: 'bool' },
];
const cardNode = { category: 'Cena', graphKinds: ['story'], blocking: true, inputs: flowIn, outputs: flowOut } satisfies Partial<NodeDef>;

const customLook = { key: 'preset', in: ['custom'] };
function lookField(key: keyof typeof LOOK_LIMITS, label: string): FieldDef {
  const [min, max] = LOOK_LIMITS[key];
  return { key, label, type: 'number', min, max, step: key === 'blur' ? 0.5 : 0.05, showIf: customLook };
}

const transitionField = { key: 'transition', type: 'transition', min: 0, max: 10, step: 0.1 } as const;
const TRANSITION_DEFAULT = { kind: 'fade', duration: 0.4 };
const SCREEN_FX_OPTIONS = [
  { value: 'shake', label: 'Tremer' },
  { value: 'flash', label: 'Flash' },
  { value: 'fade', label: 'Fade para cor e volta' },
  { value: 'fadeIn', label: 'Surgir da cor' },
  { value: 'wipe', label: 'Cortina (varrer)' },
  { value: 'blur', label: 'Desfocar' },
];
const { default: quickIntensity, ...intensityField } = intensityParam;
const { default: quickSpeed, ...speedField } = speedParam;

type Item = { id: string; [k: string]: unknown };
const items = (data: Record<string, unknown>, key: string): Item[] =>
  Array.isArray(data[key]) ? (data[key] as Item[]).filter((i) => i && typeof i.id === 'string') : [];

const fxNode = (type: string, kind: EffectKind): NodeDef => ({
  type,
  label: FX_DEFS[kind].label,
  category: 'Efeitos',
  graphKinds: ['story', 'system'],
  pure: true,
  inputs: none,
  outputs: () => [{ id: 'value', label: 'efeito', kind: 'data', dataType: 'effect' }],
  fields: FX_DEFS[kind].params.map(({ default: _, ...field }) => field),
  defaults: () => ({ kind, ...Object.fromEntries(FX_DEFS[kind].params.map(p => [p.key, p.default])) }),
});

const DEFS: NodeDef[] = [
  // ------------------------------------------------------------ estrutura
  {
    type: 'start',
    label: 'Início',
    category: 'Estrutura',
    graphKinds: ['story'],
    singleton: 'graph',
    inputs: none,
    outputs: flowOut,
    fields: [],
    defaults: () => ({}),
  },
  {
    type: 'scene',
    label: 'Cena',
    category: 'Estrutura',
    graphKinds: ['story'],
    inputs: flowIn,
    outputs: flowOut,
    fields: [
      { key: 'name', label: 'Nome da cena', type: 'text' },
      { key: 'bgAssetId', label: 'Fundo (opcional)', type: 'asset' },
      { key: 'enterFx', label: 'Transição de entrada', type: 'select', options: [{ value: 'none', label: 'Nenhuma' }, ...SCREEN_FX_OPTIONS] },
      { key: 'enterDuration', label: 'Duração (s)', type: 'number', min: 0.05, max: 10, step: 0.05 },
      { key: 'enterIntensity', label: 'Intensidade', type: 'number', min: 0, max: 1, step: 0.05 },
      { key: 'enterColor', label: 'Cor da transição', type: 'color' },
      { key: 'waitTransition', label: 'Esperar a transição terminar', type: 'bool' },
      { key: 'startDelay', label: 'Espera extra antes de começar (s)', type: 'number', min: 0, max: 30, step: 0.1 },
    ],
    defaults: () => ({
      name: 'Nova cena',
      bgAssetId: null,
      enterFx: 'fadeIn',
      enterDuration: 0.8,
      enterIntensity: 1,
      enterColor: '#000000',
      waitTransition: true,
      startDelay: 0,
    }),
  },
  {
    type: 'jump',
    label: 'Ir para cena',
    category: 'Estrutura',
    graphKinds: ['story'],
    inputs: flowIn,
    outputs: none,
    fields: [{ key: 'target', label: 'Cena destino', type: 'graphRef', refType: 'scene' }],
    defaults: () => ({ target: null }),
  },
  {
    type: 'end',
    label: 'Fim',
    category: 'Estrutura',
    graphKinds: ['story'],
    blocking: true,
    inputs: flowIn,
    outputs: none,
    fields: [
      { key: 'name', label: 'Nome do final', type: 'text' },
      { key: 'title', label: 'Título', type: 'text' },
      { key: 'showName', label: 'Mostrar nome do final', type: 'bool' },
      { key: 'text', label: 'Mensagem', type: 'longtext' },
      ...cardStyle(),
    ],
    defaults: () => ({ ...cardDefaults('end'), name: 'Final', enter: 'fade' }),
  },
  {
    ...cardNode, type: 'titleCard', label: 'Cartão de título',
    fields: [
      cardSelect('layout', 'Formato', { full: 'Tela cheia', band: 'Faixa no meio', corner: 'Canto' }),
      { ...cardSelect('corner', 'Posição', {
        topLeft: 'Em cima à esquerda', topRight: 'Em cima à direita',
        bottomLeft: 'Embaixo à esquerda', bottomRight: 'Embaixo à direita',
      }), showIf: { key: 'layout', in: ['corner'] } },
      { key: 'kicker', label: 'Linha de cima', type: 'text' },
      { key: 'title', label: 'Título', type: 'text' },
      { key: 'subtitle', label: 'Linha de baixo', type: 'text' },
      ...cardStyle(true), ...cardTime,
    ],
    defaults: () => cardDefaults('titleCard'),
  },
  {
    ...cardNode, type: 'passage', label: 'Tela de passagem',
    fields: [
      { key: 'title', label: 'Título', type: 'text' },
      { key: 'text', label: 'Dica', type: 'longtext' },
      cardSelect('indicator', 'Animação de espera', { none: 'Nenhuma', dots: 'Pontinhos', bar: 'Barra' }),
      ...cardStyle(), ...cardTime,
    ],
    defaults: () => cardDefaults('passage'),
  },
  {
    ...cardNode, type: 'credits', label: 'Créditos',
    fields: [
      { key: 'pages', label: 'Páginas', type: 'items', itemLabel: 'Página', itemFields: [
        { key: 'title', label: 'Título', type: 'text' },
        { key: 'text', label: 'Texto', type: 'longtext' },
      ] },
      ...cardStyle(), ...cardTime,
    ],
    defaults: () => ({ ...cardDefaults('credits'), pages: [{ id: newId('page'), title: 'Créditos', text: 'Obrigado por jogar!' }] }),
  },
  // ------------------------------------------------------------ cena
  {
    type: 'background',
    label: 'Fundo',
    category: 'Cena',
    graphKinds: ['story'],
    inputs: flowIn,
    outputs: flowOut,
    fields: [
      { key: 'assetId', label: 'Imagem', type: 'asset', assetKind: 'image' },
      { key: 'name', label: 'Nome (placeholder)', type: 'text' },
      { ...transitionField, label: 'Transição' },
      { key: 'waitTransition', label: 'Esperar a transição terminar', type: 'bool' },
    ],
    defaults: () => ({ assetId: null, name: 'Fundo', transition: { ...TRANSITION_DEFAULT }, waitTransition: false }),
  },
  {
    type: 'colorLook',
    label: 'Clima de cor',
    category: 'Cena',
    graphKinds: ['story'],
    inputs: flowIn,
    outputs: flowOut,
    fields: [
      { key: 'target', label: 'Aplicar em', type: 'select', options: [
        { value: 'world', label: 'Cenário e personagens' }, { value: 'background', label: 'Só o fundo' },
      ] },
      { key: 'preset', label: 'Clima', type: 'select', options: LOOK_PRESETS.map(({ id, label }) => ({ value: id, label })) },
      { ...intensityField, showIf: { key: 'preset', in: LOOK_PRESETS.map(p => p.id).filter(id => id !== 'custom' && id !== 'normal') } },
      lookField('brightness', 'Brilho'),
      lookField('contrast', 'Contraste'),
      lookField('saturation', 'Saturação'),
      lookField('sepia', 'Sépia'),
      { key: 'tint', label: 'Cor', type: 'color', showIf: customLook },
      lookField('tintAmount', 'Intensidade da cor'),
      lookField('vignette', 'Vinheta'),
      lookField('blur', 'Desfoque do fundo (px)'),
      { key: 'fade', label: 'Transição (s)', type: 'number', min: 0, step: 0.1 },
    ],
    defaults: () => ({ target: 'world', preset: 'night', intensity: 1, fade: 0.5, ...NEUTRAL_LOOK }),
  },
  {
    type: 'particles',
    label: 'Tempo e partículas',
    category: 'Cena',
    graphKinds: ['story'],
    inputs: flowIn,
    outputs: flowOut,
    fields: [
      { key: 'kind', label: 'Tipo', type: 'select', options: [
        ...Object.entries(PARTICLE_PRESETS).map(([value, { label }]) => ({ value, label })),
        { value: 'stop', label: 'Parar' },
      ] },
      { key: 'density', label: 'Quantidade', type: 'number', min: 0.05, max: 1, step: 0.05, showIf: emitting },
      { key: 'speed', label: 'Velocidade', type: 'number', min: 0.25, max: 3, step: 0.05, showIf: emitting },
      { key: 'wind', label: 'Vento', type: 'number', min: -1, max: 1, step: 0.05, showIf: emitting },
      { key: 'size', label: 'Tamanho', type: 'number', min: 0.5, max: 2, step: 0.05, showIf: emitting },
      { key: 'assetId', label: 'Imagem', type: 'asset', assetKind: 'image', showIf: { key: 'kind', in: ['image'] } },
      { key: 'opacity', label: 'Opacidade', type: 'number', min: 0, max: 1, step: 0.05, showIf: emitting },
      { key: 'direction', label: 'Direção (graus)', type: 'number', min: -360, max: 360, step: 1, showIf: emitting },
      { key: 'sway', label: 'Balanço', type: 'number', min: 0, max: 5, step: 0.1, showIf: emitting },
      { key: 'spin', label: 'Giro (graus por segundo)', type: 'number', min: -720, max: 720, step: 5, showIf: emitting },
      { key: 'color', label: 'Cor', type: 'color', showIf: { key: 'kind', in: emitting.in.filter(k => k !== 'image') } },
      { key: 'behind', label: 'Atrás dos personagens', type: 'bool', showIf: emitting },
      fadeField,
      { key: 'untilScene', label: 'Parar na próxima cena', type: 'bool', showIf: emitting },
    ],
    defaults: () => ({ kind: 'rain', density: 0.5, speed: 1, wind: 0.15, size: 1, color: '', behind: false, duration: 1, untilScene: true }),
  },
  {
    type: 'light',
    label: 'Luz',
    category: 'Cena',
    graphKinds: ['story'],
    inputs: flowIn,
    outputs: flowOut,
    fields: [
      cardSelect('kind', 'Tipo', { halo: 'Halo', rays: 'Raios de luz', stop: 'Apagar' }),
      { key: 'x', label: 'Posição horizontal (%)', type: 'number', min: 0, max: 100, step: 1, showIf: lit },
      { key: 'y', label: 'Posição vertical (%)', type: 'number', min: 0, max: 100, step: 1, showIf: lit },
      { key: 'size', label: 'Tamanho (% da largura)', type: 'number', min: 10, max: 150, step: 1, showIf: lit },
      { key: 'color', label: 'Cor', type: 'color', showIf: lit },
      { key: 'intensity', label: 'Intensidade', type: 'number', min: 0, max: 1, step: 0.05, showIf: lit },
      fadeField,
      { key: 'untilScene', label: 'Apagar na próxima cena', type: 'bool', showIf: lit },
    ],
    defaults: () => ({ kind: 'halo', x: 75, y: 20, size: 60, color: '#ffe2a8', intensity: 0.6, duration: 1, untilScene: true }),
  },
  {
    type: 'sceneMask',
    label: 'Máscara da cena',
    category: 'Cena',
    graphKinds: ['story'],
    inputs: flowIn,
    outputs: flowOut,
    fields: [
      cardSelect('shape', 'Forma', { ...MASK_SHAPES, stop: 'Tirar' }),
      { key: 'assetId', label: 'Imagem', type: 'asset', assetKind: 'image', showIf: { key: 'shape', in: ['image'] } },
      { key: 'x', label: 'Posição horizontal (%)', type: 'number', min: 0, max: 100, step: 1, showIf: positioned },
      { key: 'y', label: 'Posição vertical (%)', type: 'number', min: 0, max: 100, step: 1, showIf: positioned },
      ...Object.entries({ top: 'Cima', bottom: 'Baixo', left: 'Esquerda', right: 'Direita' }).map(([key, label]): FieldDef =>
        ({ key, label: label + ' (%)', type: 'number', min: 0, max: 100, step: 1, showIf: { key: 'shape', in: ['bars'] } })),
      moveFields[1]!,
      { key: 'size', label: 'Tamanho (% da altura)', type: 'number', min: 0, max: 200, step: 1, showIf: positioned },
      { key: 'color', label: 'Cor', type: 'color', showIf: masked },
      { key: 'strength', label: 'Opacidade', type: 'number', min: 0, max: 1, step: 0.05, showIf: masked },
      fadeField,
      { key: 'untilScene', label: 'Tirar na próxima cena', type: 'bool', showIf: masked },
    ],
    defaults: () => ({ shape: 'bars', assetId: null, x: 50, y: 50, size: 12, color: '#000000', strength: 1, duration: 0.6, untilScene: true }),
  },
  {
    type: 'camera',
    label: 'Câmera',
    category: 'Cena',
    graphKinds: ['story'],
    inputs: flowIn,
    outputs: flowOut,
    fields: [
      cardSelect('mode', 'O que mostrar', { character: 'Personagem', point: 'Ponto da cena', reset: 'Voltar ao normal' }),
      { key: 'characterId', label: 'Personagem', type: 'character', showIf: characterMode },
      { ...cardSelect('framing', 'Enquadramento', { face: 'Rosto', bust: 'Meio corpo', body: 'Corpo', custom: 'Escolher altura' }), showIf: characterMode },
      { key: 'height', label: 'Altura (0 = pés, 1 = cabeça)', type: 'number', min: 0, max: 1, step: 0.01, showIf: [characterMode, { key: 'framing', in: ['custom'] }] },
      { key: 'x', label: 'Centro na horizontal (%)', type: 'number', min: 0, max: 100, step: 1, showIf: pointMode },
      { key: 'y', label: 'Centro na vertical (%)', type: 'number', min: 0, max: 100, step: 1, showIf: pointMode },
      { key: 'zoom', label: 'Zoom', type: 'number', min: CAMERA_LIMITS.zoom[0], max: CAMERA_LIMITS.zoom[1], step: 0.05, showIf: { key: 'mode', in: ['point', 'character'] } },
      ...moveFields,
      { key: 'waitMove', label: 'Esperar a câmera chegar', type: 'bool' },
    ],
    defaults: () => ({ mode: 'character', characterId: null, framing: 'face', height: 0.82, x: 50, y: 50, zoom: 1.6, duration: 0.8, ease: 'smooth', waitMove: false }),
  },
  {
    type: 'animate',
    label: 'Animar',
    category: 'Cena',
    graphKinds: ['story'],
    inputs: flowIn,
    outputs: flowOut,
    fields: [
      cardSelect('target', 'Alvo', Object.fromEntries(Object.entries(TARGETS).map(([id, spec]) => [id, spec.label]))),
      { key: 'characterId', label: 'Personagem', type: 'character', showIf: { key: 'target', in: ['character'] } },
      { key: 'keys', label: 'Chaves', type: 'keys' },
      { key: 'waitMove', label: 'Esperar a animação terminar', type: 'bool' },
    ],
    defaults: () => ({ target: 'character', characterId: null, keys: [{ id: 'k1', t: 1, ease: 'smooth', x: 50, y: 100 }], waitMove: false }),
  },
  {
    type: 'moveCharacter',
    label: 'Mover personagem',
    category: 'Cena',
    graphKinds: ['story'],
    inputs: flowIn,
    outputs: flowOut,
    fields: [
      { key: 'characterId', label: 'Personagem', type: 'character' },
      { key: 'x', label: 'Posição horizontal (%)', type: 'number', min: -50, max: 150, step: 1 },
      { key: 'y', label: 'Posição dos pés (%)', type: 'number', min: -50, max: 150, step: 1 },
      { key: 'changeScale', label: 'Mudar tamanho', type: 'bool' },
      { key: 'scale', label: 'Tamanho', type: 'number', min: 0.1, max: 4, step: 0.05, showIf: { key: 'changeScale', in: ['true'] } },
      cardSelect('side', 'Lado', { keep: 'Manter', normal: 'Original', flip: 'Espelhado' }),
      ...moveFields,
      { key: 'waitMove', label: 'Esperar o personagem chegar', type: 'bool' },
    ],
    defaults: () => ({ characterId: null, x: 50, y: 100, changeScale: false, scale: 1, side: 'keep', duration: 0.6, ease: 'smooth', waitMove: false }),
  },
  {
    type: 'showCharacter',
    label: 'Mostrar personagem',
    category: 'Cena',
    graphKinds: ['story'],
    inputs: () => [FLOW_IN, { id: 'effects', label: 'efeitos', kind: 'data', dataType: 'effect', multi: true }],
    outputs: flowOut,
    fields: [
      { key: 'characterId', label: 'Personagem', type: 'character' },
      { key: 'expressionId', label: 'Expressão', type: 'expression', dependsOn: 'characterId' },
      { key: 'x', label: 'X (%)', type: 'number', min: -50, max: 150, step: 1 },
      { key: 'y', label: 'Y (%)', type: 'number', min: -50, max: 150, step: 1 },
      { key: 'scale', label: 'Escala', type: 'number', min: 0.1, max: 4, step: 0.05 },
      { key: 'flip', label: 'Espelhar', type: 'bool' },
      { ...transitionField, label: 'Entrada' },
      { key: 'quickFx', label: 'Efeito rápido (sem ligar node)', type: 'select', options: [{ value: 'none', label: 'Nenhum' }, ...QUICK_FX_OPTIONS] },
      { ...intensityField, key: 'quickIntensity', label: 'Intensidade do efeito' },
      { ...speedField, key: 'quickSpeed', label: 'Velocidade do efeito' },
    ],
    defaults: () => ({
      characterId: null,
      expressionId: null,
      x: 50,
      y: 100,
      scale: 1,
      flip: false,
      transition: { ...TRANSITION_DEFAULT },
      quickFx: 'none',
      quickIntensity,
      quickSpeed,
    }),
  },
  {
    type: 'hideCharacter',
    label: 'Esconder personagem',
    category: 'Cena',
    graphKinds: ['story'],
    inputs: flowIn,
    outputs: flowOut,
    fields: [
      { key: 'characterId', label: 'Personagem', type: 'character' },
      { ...transitionField, label: 'Saída' },
    ],
    defaults: () => ({ characterId: null, transition: { ...TRANSITION_DEFAULT } }),
  },
  {
    type: 'expression',
    label: 'Trocar expressão',
    category: 'Cena',
    graphKinds: ['story'],
    inputs: flowIn,
    outputs: flowOut,
    fields: [
      { key: 'characterId', label: 'Personagem', type: 'character' },
      { key: 'expressionId', label: 'Expressão', type: 'expression', dependsOn: 'characterId' },
    ],
    defaults: () => ({ characterId: null, expressionId: null }),
  },
  {
    type: 'characterAction',
    label: 'Reação do personagem',
    category: 'Cena',
    graphKinds: ['story'],
    inputs: flowIn,
    outputs: flowOut,
    fields: [
      { key: 'characterId', label: 'Personagem', type: 'character' },
      { key: 'kind', label: 'Reação', type: 'select', options: ACT_OPTIONS },
      intensityField,
      { key: 'duration', label: 'Duração por repetição (s)', type: 'number', min: 0.1, max: 3, step: 0.1 },
      { key: 'times', label: 'Repetições', type: 'number', min: 1, max: 5, step: 1 },
    ],
    defaults: () => ({ characterId: null, ...normalizeAct({}) }),
  },
  {
    type: 'screenEffect',
    label: 'Efeito de tela',
    category: 'Cena',
    graphKinds: ['story'],
    inputs: flowIn,
    outputs: flowOut,
    fields: [
      {
        key: 'kind',
        label: 'Tipo',
        type: 'select',
        options: SCREEN_FX_OPTIONS,
      },
      {
        key: 'scope', label: 'Alcance', type: 'select',
        options: [
          { value: 'all', label: 'Tudo, com a caixa de fala' },
          { value: 'world', label: 'Só o cenário e os personagens' },
        ],
      },
      { key: 'intensity', label: 'Intensidade', type: 'number', min: 0, max: 1, step: 0.05 },
      { key: 'duration', label: 'Duração (s)', type: 'number', min: 0, max: 10, step: 0.1 },
      { key: 'color', label: 'Cor', type: 'color' },
    ],
    defaults: () => ({ kind: 'shake', scope: 'all', intensity: 0.5, duration: 0.5, color: '#ffffff' }),
  },
  // ------------------------------------------------------------ texto
  {
    type: 'dialogue',
    label: 'Fala',
    category: 'Texto',
    graphKinds: ['story'],
    blocking: true,
    inputs: () => [FLOW_IN, { id: 'style', label: 'estilo', kind: 'data', dataType: 'textStyle' }],
    outputs: flowOut,
    fields: [
      { key: 'speakerId', label: 'Quem fala (vazio = narrador)', type: 'character' },
      { key: 'text', label: 'Texto', type: 'richtext' },
      { key: 'speed', label: 'Velocidade (x)', type: 'number', min: 0.1, max: 10, step: 0.1 },
      cardSelect('reveal', 'Como aparece', { default: 'Padrão do jogo', ...textReveals }),
      cardSelect('place', 'Onde aparece', { box: 'Na caixa de fala', center: 'No centro', bottom: 'Embaixo (legenda)', top: 'Em cima' }),
      { key: 'censorAssetId', label: 'Som da censura', type: 'asset', assetKind: 'audio' },
      { key: 'delayBefore', label: 'Atraso antes da fala (s) — caixa some', type: 'number', min: 0, max: 30, step: 0.1 },
    ],
    defaults: () => ({ speakerId: null, text: '', speed: 1, censorAssetId: null, delayBefore: 0, reveal: 'default', place: 'box' }),
  },
  {
    type: 'showText',
    label: 'Texto na tela',
    category: 'Texto',
    graphKinds: ['story'],
    inputs: () => [FLOW_IN, { id: 'style', label: 'estilo', kind: 'data', dataType: 'textStyle' }],
    outputs: flowOut,
    fields: [
      { key: 'name', label: 'Nome (repita para trocar o texto)', type: 'text' },
      { key: 'text', label: 'Texto', type: 'richtext' },
      { key: 'x', label: 'Centro na horizontal (%)', type: 'number', min: 0, max: 100, step: 1 },
      { key: 'y', label: 'Centro na vertical (%)', type: 'number', min: 0, max: 100, step: 1 },
      { key: 'width', label: 'Largura (%)', type: 'number', min: 1, max: 100, step: 1 },
      cardSelect('align', 'Alinhamento', { left: 'Esquerda', center: 'Centro', right: 'Direita' }),
      { key: 'size', label: 'Tamanho das letras', type: 'number', min: 12, max: 120, step: 1 },
      { key: 'color', label: 'Cor das letras', type: 'color' },
      { key: 'back', label: 'Cor do fundo', type: 'color' },
      { key: 'backOpacity', label: 'Opacidade do fundo (0 = sem fundo)', type: 'number', min: 0, max: 1, step: 0.05 },
      cardSelect('enter', 'Entrada', { none: 'Sem animação', fade: 'Aparecer aos poucos', rise: 'Subir', type: 'Letra por letra' }),
      { key: 'duration', label: 'Duração da entrada (s)', type: 'number', min: 0, max: 30, step: 0.1, showIf: { key: 'enter', in: ['fade', 'rise', 'type'] } },
      { key: 'untilScene', label: 'Sumir na próxima cena', type: 'bool' },
    ],
    defaults: () => ({ name: 'Texto', text: '', x: 50, y: 50, width: 80, align: 'center', size: 40,
      color: '#ffffff', back: '#000000', backOpacity: 0, enter: 'fade', duration: 0.5, untilScene: true }),
  },
  {
    type: 'hideText',
    label: 'Tirar texto',
    category: 'Texto',
    graphKinds: ['story'],
    inputs: flowIn,
    outputs: flowOut,
    fields: [
      { key: 'name', label: 'Nome (vazio = todos)', type: 'text' },
      { key: 'duration', label: 'Duração da saída (s)', type: 'number', min: 0, max: 30, step: 0.1 },
    ],
    defaults: () => ({ name: '', duration: 0.5 }),
  },
  {
    type: 'choice',
    label: 'Escolha',
    category: 'Texto',
    graphKinds: ['story'],
    blocking: true,
    inputs: flowIn,
    outputs: (data) => [
      ...items(data, 'options').map((o) => ({ id: `out:${o.id}`, label: String(o.text ?? ''), kind: 'flow' as const })),
      { id: 'fallback', label: 'nenhuma visível', kind: 'flow' },
    ],
    fields: [
      {
        key: 'options',
        label: 'Opções',
        type: 'items',
        itemLabel: 'Opção',
        itemOutputs: true,
        itemFields: [
          { key: 'text', label: 'Texto', type: 'text' },
          { key: 'cond', label: 'Visível se', type: 'cond' },
        ],
      },
    ],
    defaults: () => ({
      options: [
        { id: newId('opt'), text: 'Opção A', cond: null },
        { id: newId('opt'), text: 'Opção B', cond: null },
      ],
    }),
  },
  {
    type: 'textStyle',
    label: 'Estilo de texto',
    category: 'Texto',
    graphKinds: ['story', 'system'],
    pure: true,
    inputs: none,
    outputs: () => [{ id: 'value', label: 'estilo', kind: 'data', dataType: 'textStyle' }],
    fields: [
      { key: 'font', label: 'Fonte', type: 'text' },
      { key: 'size', label: 'Tamanho (x)', type: 'number', min: 0.25, max: 4, step: 0.05 },
      { key: 'color', label: 'Cor', type: 'color' },
      { key: 'outline', label: 'Contorno', type: 'color' },
    ],
    defaults: () => ({ font: '', size: 1, color: '#ffffff', outline: '' }),
  },
  // ------------------------------------------------------------ logica
  {
    type: 'setVariable',
    label: 'Definir variável',
    category: 'Lógica',
    graphKinds: ['story'],
    inputs: flowIn,
    outputs: flowOut,
    fields: [
      { key: 'varId', label: 'Variável', type: 'variable' },
      {
        key: 'op',
        label: 'Operação',
        type: 'select',
        options: [
          { value: 'set', label: 'definir' },
          { value: 'toggle', label: 'inverter (bool)' },
          { value: 'add', label: 'somar (número)' },
          { value: 'sub', label: 'subtrair (número)' },
        ],
      },
      { key: 'value', label: 'Valor', type: 'varValue', dependsOn: 'varId' },
    ],
    defaults: () => ({ varId: null, op: 'set', value: true }),
  },
  {
    type: 'remember',
    label: 'Lembrar (memória)',
    category: 'Lógica',
    graphKinds: ['story'],
    inputs: flowIn,
    outputs: flowOut,
    fields: [
      { key: 'varId', label: 'Memória', type: 'variable', memoryOnly: true },
      { key: 'text', label: 'O que foi lembrado', type: 'text' },
    ],
    defaults: () => ({ varId: null, text: '' }),
  },
  {
    type: 'forget',
    label: 'Esquecer (memória)',
    category: 'Lógica',
    graphKinds: ['story'],
    inputs: flowIn,
    outputs: flowOut,
    fields: [{ key: 'varId', label: 'Memória', type: 'variable', memoryOnly: true }],
    defaults: () => ({ varId: null }),
  },
  {
    type: 'condition',
    label: 'Condição',
    category: 'Lógica',
    graphKinds: ['story'],
    inputs: flowIn,
    outputs: () => [
      { id: 'true', label: 'sim', kind: 'flow' },
      { id: 'false', label: 'não', kind: 'flow' },
    ],
    fields: [{ key: 'cond', label: 'Se', type: 'cond' }],
    defaults: () => ({ cond: { all: [] } }),
  },
  {
    type: 'switch',
    label: 'Casos (switch)',
    category: 'Lógica',
    graphKinds: ['story'],
    inputs: flowIn,
    outputs: (data) => [
      ...items(data, 'cases').map((c) => ({ id: `out:${c.id}`, label: `= ${String(c.value ?? '')}`, kind: 'flow' as const })),
      { id: 'default', label: 'outro', kind: 'flow' },
    ],
    fields: [
      { key: 'varId', label: 'Variável', type: 'variable' },
      {
        key: 'cases',
        label: 'Casos',
        type: 'items',
        itemLabel: 'Caso',
        itemOutputs: true,
        itemFields: [{ key: 'value', label: 'Valor', type: 'varValue', dependsOn: 'varId' }],
      },
    ],
    defaults: () => ({ varId: null, cases: [] }),
  },
  {
    type: 'wait',
    label: 'Esperar',
    category: 'Lógica',
    graphKinds: ['story'],
    blocking: true,
    inputs: flowIn,
    outputs: flowOut,
    fields: [{ key: 'seconds', label: 'Segundos', type: 'number', min: 0, max: 60, step: 0.1 }],
    defaults: () => ({ seconds: 1 }),
  },
  // ------------------------------------------------------------ audio
  {
    type: 'playAudio',
    label: 'Tocar áudio',
    category: 'Áudio',
    graphKinds: ['story'],
    inputs: flowIn,
    outputs: flowOut,
    fields: [
      {
        key: 'channel',
        label: 'Canal',
        type: 'select',
        options: [
          { value: 'music', label: 'Música' },
          { value: 'sfx', label: 'Efeito sonoro' },
          { value: 'voice', label: 'Voz' },
        ],
      },
      { key: 'assetId', label: 'Áudio', type: 'asset', assetKind: 'audio' },
      { key: 'volume', label: 'Volume', type: 'number', min: 0, max: 1, step: 0.05 },
      { key: 'loop', label: 'Repetir', type: 'bool' },
    ],
    defaults: () => ({ channel: 'music', assetId: null, volume: 1, loop: true }),
  },
  {
    type: 'stopAudio',
    label: 'Parar áudio',
    category: 'Áudio',
    graphKinds: ['story'],
    inputs: flowIn,
    outputs: flowOut,
    fields: [
      {
        key: 'channel',
        label: 'Canal',
        type: 'select',
        options: [
          { value: 'music', label: 'Música' },
          { value: 'sfx', label: 'Efeito sonoro' },
          { value: 'voice', label: 'Voz' },
        ],
      },
    ],
    defaults: () => ({ channel: 'music' }),
  },
  // ------------------------------------------------------------ efeitos (dados)
  fxNode('fxShake', 'shake'),
  fxNode('fxPulse', 'pulse'),
  fxNode('fxBlur', 'blur'),
  fxNode('fxFloat', 'float'),
  fxNode('fxGlow', 'glow'),
  fxNode('fxTint', 'tint'),
  fxNode('fxFlash', 'flash'),
  fxNode('fxBreathe', 'breathe'),
  fxNode('fxSilhouette', 'silhouette'),
  fxNode('fxMono', 'mono'),
  fxNode('fxSepia', 'sepia'),
  fxNode('fxOutline', 'outline'),
  // ------------------------------------------------------------ sistema
  {
    type: 'gameBoot',
    label: 'Início do jogo',
    category: 'Sistema',
    graphKinds: ['system'],
    singleton: 'project',
    inputs: none,
    outputs: flowOut,
    fields: [],
    defaults: () => ({}),
  },
  {
    type: 'mainMenu',
    label: 'Menu principal',
    category: 'Sistema',
    graphKinds: ['system'],
    blocking: true,
    inputs: flowIn,
    outputs: (data) =>
      items(data, 'buttons').map((b) => ({ id: `out:${b.id}`, label: String(b.label ?? ''), kind: 'flow' as const })),
    fields: [
      { key: 'title', label: 'Título', type: 'text' },
      { key: 'backgroundAssetId', label: 'Fundo', type: 'asset', assetKind: 'image' },
      { key: 'storyTarget', label: 'Onde começa o novo jogo', type: 'graphRef', refType: 'start' },
      {
        key: 'buttons',
        label: 'Botões',
        type: 'items',
        itemLabel: 'Botão',
        itemOutputs: true,
        itemFields: [
          { key: 'label', label: 'Texto', type: 'text' },
          cardSelect('action', 'Ação', {
            wire: 'Seguir fio', newGame: 'Novo jogo', continue: 'Continuar', load: 'Carregar', settings: 'Configurações', quit: 'Sair',
          }),
        ],
      },
    ],
    defaults: () => ({
      title: 'Meu Visual Novel',
      backgroundAssetId: null,
      storyTarget: null,
      buttons: [
        { id: newId('btn'), label: 'Novo jogo', action: 'newGame' },
        { id: newId('btn'), label: 'Continuar', action: 'continue' },
        { id: newId('btn'), label: 'Carregar', action: 'load' },
        { id: newId('btn'), label: 'Configurações', action: 'settings' },
        { id: newId('btn'), label: 'Sair', action: 'quit' },
      ],
    }),
  },
  {
    type: 'newGame',
    label: 'Novo jogo',
    category: 'Sistema',
    graphKinds: ['system'],
    inputs: flowIn,
    outputs: none,
    fields: [{ key: 'target', label: 'História (Início)', type: 'graphRef', refType: 'start' }],
    defaults: () => ({ target: null }),
  },
  {
    type: 'continueGame',
    label: 'Continuar',
    category: 'Sistema',
    graphKinds: ['system'],
    blocking: true,
    inputs: flowIn,
    outputs: () => [{ id: 'none', label: 'sem save', kind: 'flow' }],
    fields: [],
    defaults: () => ({}),
  },
  {
    type: 'loadScreen',
    label: 'Tela de carregar',
    category: 'Sistema',
    graphKinds: ['system'],
    blocking: true,
    inputs: flowIn,
    outputs: () => [{ id: 'back', label: 'voltar', kind: 'flow' }],
    fields: [],
    defaults: () => ({}),
  },
  {
    type: 'saveScreen',
    label: 'Tela de salvar',
    category: 'Sistema',
    graphKinds: ['system'],
    blocking: true,
    inputs: flowIn,
    outputs: () => [{ id: 'back', label: 'voltar', kind: 'flow' }],
    fields: [],
    defaults: () => ({}),
  },
  {
    type: 'settingsScreen',
    label: 'Tela de configurações',
    category: 'Sistema',
    graphKinds: ['system'],
    blocking: true,
    inputs: flowIn,
    outputs: () => [{ id: 'back', label: 'voltar', kind: 'flow' }],
    fields: [
      { key: 'showTextSpeed', label: 'Velocidade do texto', type: 'bool' },
      { key: 'showAutoDelay', label: 'Tempo do auto', type: 'bool' },
      { key: 'showVolumes', label: 'Volumes', type: 'bool' },
    ],
    defaults: () => ({ showTextSpeed: true, showAutoDelay: true, showVolumes: true }),
  },
  {
    type: 'quitGame',
    label: 'Sair do jogo',
    category: 'Sistema',
    graphKinds: ['system'],
    blocking: true,
    inputs: flowIn,
    outputs: none,
    fields: [],
    defaults: () => ({}),
  },
  // ------------------------------------------------------------ configuracao (singletons)
  {
    type: 'saveConfig',
    label: 'Config: saves',
    category: 'Configuração',
    graphKinds: ['system'],
    singleton: 'project',
    config: true,
    inputs: none,
    outputs: none,
    fields: [
      { key: 'slots', label: 'Espaços manuais', type: 'number', min: 0, max: 100, step: 1 },
      { key: 'autosaveSlots', label: 'Espaços automáticos', type: 'number', min: 0, max: 20, step: 1 },
      { key: 'autosaveOnSceneStart', label: 'Salvar ao entrar em cena', type: 'bool' },
      { key: 'autosaveOnChoice', label: 'Salvar ao escolher', type: 'bool' },
      { key: 'autosaveEveryNDialogues', label: 'Salvar a cada quantas falas? (0 desliga)', type: 'number', min: 0, max: 500, step: 1 },
      { key: 'quicksave', label: 'Salvar rápido', type: 'bool' },
    ],
    defaults: () => ({ ...DEFAULT_SAVE_CONFIG }),
  },
  {
    type: 'rewindConfig',
    label: 'Config: rewind',
    category: 'Configuração',
    graphKinds: ['system'],
    singleton: 'project',
    config: true,
    inputs: none,
    outputs: none,
    fields: [
      { key: 'enabled', label: 'Ligado', type: 'bool' },
      { key: 'maxSteps', label: 'Máximo de passos', type: 'number', min: 1, max: 1000, step: 1 },
      { key: 'choiceBarrier', label: 'Não voltar além de escolhas', type: 'bool' },
    ],
    defaults: () => ({ ...DEFAULT_REWIND_CONFIG }),
  },
  {
    type: 'progressConfig',
    label: 'Config: progresso',
    category: 'Configuração',
    graphKinds: ['system'],
    singleton: 'project',
    config: true,
    inputs: none,
    outputs: none,
    fields: [{ key: 'showInMenu', label: 'Mostrar % no menu', type: 'bool' }],
    defaults: () => ({ ...DEFAULT_PROGRESS_CONFIG }),
  },
  {
    type: 'hudConfig',
    label: 'Config: HUD',
    category: 'Configuração',
    graphKinds: ['system'],
    singleton: 'project',
    config: true,
    inputs: none,
    outputs: none,
    fields: [
      ...(
        [
          ['save', 'Salvar'],
          ['load', 'Carregar'],
          ['quicksave', 'Salvar/Carregar rápido'],
          ['rewind', 'Voltar (rewind)'],
          ['auto', 'Auto'],
          ['skip', 'Pular'],
          ['log', 'Histórico'],
          ['settings', 'Configurações'],
        ] as const
      ).map(([key, label]) => ({ key, label: `Botão ${label}`, type: 'bool' as const })),
      {
        key: 'dialogPosition',
        label: 'Caixa de diálogo: posição',
        type: 'select',
        options: [
          { value: 'bottom', label: 'Embaixo' },
          { value: 'middle', label: 'Meio' },
          { value: 'top', label: 'Em cima' },
          { value: 'custom', label: 'Livre (aba Interface)' },
        ],
      },
      cardSelect('choiceLayout', 'Escolhas: posição', uiLayouts),
      { key: 'choiceWidth', label: 'Escolhas: largura mínima (px)', type: 'number', min: 160, max: 1180, step: 10 },
      cardSelect('menuLayout', 'Menu: posição', uiLayouts),
      cardSelect('slotLayout', 'Partidas salvas', { cards: 'Cartões', list: 'Lista' }),
      cardSelect('uiStyle', 'Botões: cores', { classic: 'Originais', custom: 'Próprias' }),
      { key: 'uiBg', label: 'Botões: fundo', type: 'color', showIf: { key: 'uiStyle', in: ['custom'] } },
      { key: 'uiText', label: 'Botões: texto', type: 'color', showIf: { key: 'uiStyle', in: ['custom'] } },
      { key: 'uiBorder', label: 'Botões: borda', type: 'color', showIf: { key: 'uiStyle', in: ['custom'] } },
      { key: 'uiRadius', label: 'Botões: arredondamento', type: 'number', min: 0, max: 60, step: 1, showIf: { key: 'uiStyle', in: ['custom'] } },
      { key: 'uiOpacity', label: 'Botões: opacidade do fundo', type: 'number', min: 0, max: 1, step: 0.05, showIf: { key: 'uiStyle', in: ['custom'] } },
      { key: 'dialogWidth', label: 'Caixa de diálogo: largura (%)', type: 'number', min: 30, max: 100, step: 1 },
      { key: 'dialogOpacity', label: 'Caixa de diálogo: opacidade do fundo', type: 'number', min: 0, max: 1, step: 0.05 },
      { key: 'dialogHeight', label: 'Caixa de diálogo: altura mínima', type: 'number', min: 60, max: 600, step: 5 },
      { key: 'dialogBg', label: 'Caixa de diálogo: cor do fundo', type: 'color' },
      { key: 'dialogBorderColor', label: 'Caixa de diálogo: cor da borda', type: 'color' },
      { key: 'dialogBorderWidth', label: 'Caixa de diálogo: espessura da borda', type: 'number', min: 0, max: 12, step: 1 },
      { key: 'dialogRadius', label: 'Caixa de diálogo: arredondamento', type: 'number', min: 0, max: 60, step: 1 },
      { key: 'censorAssetId', label: 'Som da censura padrão', type: 'asset', assetKind: 'audio' },
      { key: 'textColor', label: 'Texto: cor', type: 'color' },
      cardSelect('textReveal', 'Como a fala aparece', textReveals),
      { key: 'textSize', label: 'Texto: tamanho', type: 'number', min: 12, max: 72, step: 1 },
      {
        key: 'hudPosition',
        label: 'Botões: posição',
        type: 'select',
        options: [
          { value: 'box', label: 'Dentro da caixa de diálogo' },
          { value: 'bottom-right', label: 'Embaixo à direita' },
          { value: 'bottom-left', label: 'Embaixo à esquerda' },
          { value: 'top-right', label: 'Em cima à direita' },
          { value: 'top-left', label: 'Em cima à esquerda' },
          { value: 'custom', label: 'Livre (aba Interface)' },
        ],
      },
      {
        key: 'speakerFocus',
        label: 'Destacar quem fala',
        type: 'select',
        options: [
          { value: 'off', label: 'Não' },
          { value: 'dim', label: 'Escurecer os outros personagens' },
        ],
      },
      { key: 'speakerGrow', label: 'Aumentar quem fala (0,3 = 30%)', type: 'number', min: 0, max: 0.3, step: 0.01 },
      { key: 'speakerDim', label: 'Destacar quem fala: quanto escurecer', type: 'number', min: 0, max: 1, step: 0.05 },
    ],
    defaults: () => ({ ...DEFAULT_HUD_CONFIG }),
  },
];

export const CATALOG: ReadonlyMap<string, NodeDef> = new Map(DEFS.map((d) => [d.type, d]));
export const NODE_DEFS: readonly NodeDef[] = DEFS;

export function getDef(type: string): NodeDef | undefined {
  return CATALOG.get(type);
}

export function socketOf(type: string, data: Record<string, unknown>, side: 'in' | 'out', id: string): SocketDef | undefined {
  const def = getDef(type);
  if (!def) return undefined;
  return (side === 'in' ? def.inputs(data) : def.outputs(data)).find((s) => s.id === id);
}

export const FX_TYPES = DEFS.filter((d) => d.category === 'Efeitos').map((d) => d.type);
