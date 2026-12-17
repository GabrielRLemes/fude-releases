// Contrato central da engine. Mudancas aqui afetam editor, preview e sistemas:
// combine com o parceiro antes de alterar (ver .dupla/rodadas/2026-12-13-arquitetura-engine.md, R1.11).

export type ID = string;

/** Referencia explicita a um node, possivelmente em outro grafo (R1.1). */
export interface GraphRef {
  graphId: ID;
  nodeId: ID;
}

export const refKey = (r: GraphRef): string => `${r.graphId}:${r.nodeId}`;

// ---------------------------------------------------------------- projeto

export type VarType = 'bool' | 'number' | 'string';
export type VarValue = boolean | number | string;

export interface VariableDef {
  id: ID;
  name: string;
  type: VarType;
  default: VarValue;
  /** Memorias sao variaveis bool marcadas (R1.4). */
  isMemory: boolean;
  description?: string;
}

export type AssetKind = 'image' | 'audio' | 'video';

export interface Asset {
  alt?: string;
  id: ID;
  kind: AssetKind;
  name: string;
  /** Nome do arquivo gerado pelo servidor dentro de projects/<nome>/assets. */
  file: string;
  /** Pasta no painel Arquivos e no .zip organizado ("Personagens/Fude"); ausente = raiz. */
  folder?: string;
  /** Origem opcional (ex.: ComfyUI no M3). */
  source?: { tool: string; meta: Record<string, unknown> };
}

export interface Expression {
  id: ID;
  name: string;
  assetId: ID | null;
}

export interface Character {
  id: ID;
  name: string;
  color: string;
  expressions: Expression[];
  defaultExpressionId: ID | null;
  /** ficha de identidade para gerar variacoes consistentes (opcional; projetos antigos nao tem) */
  identity?: CharacterIdentity;
}

export interface CharacterIdentity {
  /** tag de quantidade/genero: 1girl, 1boy... */
  sex: string;
  /** tracos do rosto que nunca mudam (olhos, marcas, orelhas...) */
  face: string;
  /** tracos do corpo que nunca mudam (altura, tipo fisico, pele, cauda, tatuagens...) */
  body: string;
  /** penteado e roupa padrao (trocados nas variacoes) */
  hair: string;
  outfit: string;
  /** sprite de referencia (corpo inteiro, fundo transparente) */
  refAssetId: ID | null;
}

export interface GNode<D = Record<string, unknown>> {
  id: ID;
  type: string;
  position: { x: number; y: number };
  collapsed?: boolean;
  data: D;
}

export interface GEdge {
  id: ID;
  source: ID;
  sourceHandle: string;
  target: ID;
  targetHandle: string;
  /** Ordem de avaliacao em entradas `multi` (crescente) (R1.3). */
  order?: number;
  points?: { x: number; y: number }[];
}

export type GraphKind = 'story' | 'system';

/** Moldura do editor. Frame é a imagem do jogo no runtime. */
export interface GraphFrame {
  id: ID;
  title: string;
  color: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Graph {
  id: ID;
  name: string;
  kind: GraphKind;
  nodes: GNode[];
  edges: GEdge[];
  frames?: GraphFrame[];
}

export interface ProjectMeta {
  /** UUID gerado na criacao; isola saves/perfis entre projetos (R1.8). */
  projectId: string;
  title: string;
  resolution: { w: number; h: number };
  /** Incrementada a cada salvamento do projeto. */
  revision: number;
}

export interface TextEntry { text: string; from: string }
export interface Language { id: string; name: string; hidden?: true; texts: Record<string, TextEntry> }
export interface Languages {
  base: string;
  baseName: string;
  list: Language[];
  /** Apenas na cópia localizada em memória. */
  current?: string;
}

export interface Project {
  languages?: Languages;
  formatVersion: 1;
  meta: ProjectMeta;
  assets: Asset[];
  /** Pastas do painel Arquivos, inclusive as vazias. */
  folders?: string[];
  characters: Character[];
  variables: VariableDef[];
  graphs: Graph[];
}

// ---------------------------------------------------------------- condicoes (R1.4)

export type CondOp = 'is' | 'isNot' | '==' | '!=' | '<' | '<=' | '>' | '>=' | 'contains';

export interface Clause {
  varId: ID;
  op: CondOp;
  value: VarValue;
}

export type Cond = { all: Clause[] } | { any: Clause[] };

export const OPS_BY_TYPE: Record<VarType, CondOp[]> = {
  bool: ['is', 'isNot'],
  number: ['==', '!=', '<', '<=', '>', '>='],
  string: ['==', '!=', 'contains'],
};

// ---------------------------------------------------------------- valores de dados

export type EffectKind = 'shake' | 'pulse' | 'blur' | 'float' | 'glow' | 'tint' | 'flash' | 'breathe' | 'silhouette' | 'mono' | 'sepia' | 'outline';

export interface EffectValue {
  kind: EffectKind;
  /** 0..1 */
  intensity: number;
  /** multiplicador de velocidade, 1 = normal */
  speed: number;
  color?: string;
}

export interface TextStyleValue {
  font?: string;
  /** multiplicador do tamanho base */
  size?: number;
  color?: string;
  outline?: string;
}

export type TextReveal = 'type' | 'fade' | 'rise' | 'word';
export type TextPlace = 'center' | 'bottom' | 'top';

export interface StageText {
  args?: Record<string, string>;
  name: string;
  text: string;
  x: number;
  y: number;
  width: number;
  align: 'left' | 'center' | 'right';
  size: number;
  color: string;
  back: string;
  backOpacity: number;
  style: TextStyleValue | null;
  enter: 'none' | 'fade' | 'rise' | 'type';
  duration: number;
  untilScene: boolean;
  source: GraphRef;
}

export type DataType = 'effect' | 'textStyle' | 'number' | 'bool' | 'string';

// ---------------------------------------------------------------- runtime

export type LookTarget = 'world' | 'background';

export interface LookValue {
  brightness: number;
  contrast: number;
  saturation: number;
  sepia: number;
  tint: string;
  tintAmount: number;
  vignette: number;
  blur: number;
}

export type StageLook = Partial<Record<LookTarget, LookValue>>;

export type TransitionSide = 'left' | 'right' | 'top' | 'bottom';

export type RulePattern = 'diagonal' | 'clock' | 'blinds' | 'dots' | 'clouds' | 'spiral';
export type MaskShape = 'bars' | 'circle' | 'keyhole' | 'binoculars' | 'eye' | 'image';

export interface StageMask {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
  ease?: MoveEase;
  shape: MaskShape;
  assetId: ID | null;
  x: number;
  y: number;
  size: number;
  color: string;
  strength: number;
  untilScene: boolean;
  duration: number;
  source: GraphRef;
}

export interface Transition {
  kind: 'none' | 'fade' | 'dissolve' | 'slide' | 'offscreen' | 'wipe' | 'push' | 'iris' | 'zoom' | 'blur' | 'color' | 'rule';
  rule?: RulePattern | 'image';
  ruleAssetId?: ID | null;
  soft?: number;
  invert?: boolean;
  side?: TransitionSide;
  color?: string;
  /** segundos */
  duration: number;
}

export interface StageBackground {
  x?: number;
  y?: number;
  zoom?: number;
  angle?: number;
  opacity?: number;
  assetId: ID | null;
  name: string;
  transition: Transition;
}

export type ParticleKind = 'rain' | 'snow' | 'dust' | 'petals' | 'embers' | 'image';

export interface StageParticles {
  assetId?: ID;
  opacity?: number;
  direction?: number;
  sway?: number;
  spin?: number;
  kind: ParticleKind;
  density: number;
  speed: number;
  wind: number;
  size: number;
  color: string;
  behind: boolean;
  untilScene: boolean;
  seed: number;
  duration: number;
  source: GraphRef;
}

export interface StageLight {
  kind: 'halo' | 'rays';
  x: number;
  y: number;
  size: number;
  color: string;
  intensity: number;
  untilScene: boolean;
  duration: number;
  source: GraphRef;
}

export interface StageCamera {
  x: number;
  y: number;
  zoom: number;
}

export type MoveEase = 'smooth' | 'linear' | 'in' | 'out';

export type KeyEase = MoveEase | 'back' | 'hold';
export interface MotionKey {
  id: ID;
  t: number;
  /** Curva de chegada nesta chave. */
  ease: KeyEase;
  x?: number;
  y?: number;
  scale?: number;
  opacity?: number;
  angle?: number;
  zoom?: number;
  color?: string;
  intensity?: number;
  size?: number;
  speed?: number;
  wind?: number;
  density?: number;
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
}
export type PoseValues = Omit<MotionKey, 'id' | 't' | 'ease'>;
export type KeyTarget = 'character' | 'camera' | 'light' | 'particles' | 'mask' | 'background';
export interface MotionTrack {
  wait?: boolean;
  target: KeyTarget;
  from: PoseValues;
  keys: MotionKey[];
  duration: number;
}

export interface StageCharacter {
  characterId: ID;
  expressionId: ID | null;
  /** posicao do centro-base em % da tela (0..100) */
  x: number;
  y: number;
  scale: number;
  flip: boolean;
  opacity?: number;
  angle?: number;
  effects: EffectValue[];
  enter: Transition;
  /** node showCharacter, moveCharacter ou animate que posicionou o personagem (R1.13); trocar expressao nao muda a origem */
  source: GraphRef;
}

export interface MusicState {
  assetId: ID;
  volume: number;
  loop: boolean;
}

export type ScreenName = 'mainMenu' | 'load' | 'save' | 'settings' | 'continue' | 'quit';

export interface CardValue {
  kind: 'title' | 'passage' | 'credits' | 'end';
  layout: 'full' | 'band' | 'corner';                       // só title usa band/corner
  corner: 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight';
  kicker: string; title: string; subtitle: string; text: string;   // já interpolados; text = dica / corpo / mensagem
  back: 'color' | 'image' | 'scene';
  assetId: ID | null;      // null se back !== 'image' ou layout !== 'full'
  backColor: string; dim: number;   // dim 0..1: backColor por cima da imagem/cena; em 'color' é opaco; na faixa é a opacidade dela
  textColor: string;
  enter: 'none' | 'fade' | 'rise' | 'zoom' | 'reveal'; fade: number;  // segundos de entrada e de saída
  indicator: 'none' | 'dots' | 'bar';
  manual: boolean;
  page?: { index: number; total: number };   // créditos
}

export type Blocker =
  | {
      kind: 'dialogue';
      censorAssetId?: ID;
      reveal?: TextReveal;
      place?: TextPlace;
      ref: GraphRef;
      speakerId: ID | null;
      speakerName: string | null;
      /** texto com marcacao rica (D6), variaveis ja interpoladas */
      text: string;
      style: TextStyleValue | null;
      /** multiplicador de velocidade do node (1 = configuracao do jogador) */
      speed: number;
    }
  | { kind: 'choice'; ref: GraphRef; options: { id: ID; text: string }[] }
  | {
      kind: 'wait';
      card?: CardValue;
      ref: GraphRef;
      seconds: number;
      /** 'self' = ao terminar, executa o proprio node de novo sem o atraso (atraso antes da fala) */
      resume?: 'next' | 'self';
    }
  | { kind: 'end'; ref: GraphRef; endingName: string; card?: CardValue }
  | {
      kind: 'screen';
      ref: GraphRef;
      screen: ScreenName;
      /** Botão do menu que abriu esta tela sem fio. */
      buttonId?: ID;
      /** opcoes que o host pode devolver como `result` (ex.: ids dos botoes do menu, 'back', 'none') */
      results: { id: string; label: string }[];
      data: Record<string, unknown>;
    }
  | { kind: 'error'; ref: GraphRef | null; message: string };

export interface LogEntry {
  args?: Record<string, string>;
  speakerName: string | null;
  text: string;
  ref: GraphRef;
}

export interface MemoryEntry {
  args?: Record<string, string>;
  varId: ID;
  text: string;
  ref: GraphRef;
}

/** Estado reversivel da partida (R1.7). Serializavel em JSON. */
export interface RunState {
  lang?: string;
  sceneRef?: GraphRef;
  route?: import('./routes').Route;
  v: 1;
  /** proximo node a executar quando o bloqueante for resolvido */
  cursor: GraphRef | null;
  /** Outros caminhos aguardando a retomada, na ordem dos fios. */
  fronts?: GraphRef[];
  blocker: Blocker | null;
  vars: Record<ID, VarValue>;
  background: StageBackground | null;
  texts?: StageText[];
  look?: StageLook;
  particles?: StageParticles;
  light?: StageLight;
  mask?: StageMask;
  camera?: StageCamera;
  characters: StageCharacter[];
  music: MusicState | null;
  log: LogEntry[];
  memories: MemoryEntry[];
  /** chaves refKey das falas vistas nesta partida */
  seenInRun: string[];
  sceneName: string | null;
  /** contador de falas mostradas na partida (usado pelo autosave a cada N falas) */
  dialogueCount: number;
}

/** O que o Stage desenha. Derivado de RunState (sem efeitos transitorios). */
export interface Frame {
  background: StageBackground | null;
  texts?: StageText[];
  look?: StageLook;
  particles?: StageParticles;
  light?: StageLight;
  mask?: StageMask;
  camera?: StageCamera;
  characters: StageCharacter[];
  blocker: Blocker | null;
  music: MusicState | null;
}

export type ScreenEffectKind = 'shake' | 'flash' | 'fade' | 'blur' | 'fadeIn' | 'wipe';

export interface ScreenEffect {
  kind: ScreenEffectKind;
  scope?: 'world';
  intensity: number;
  duration: number;
  color?: string;
}

export type AudioChannel = 'music' | 'sfx' | 'voice';

/** Eventos ordenados emitidos por advance() (R1.6). */
export type GameEvent =
  | { type: 'sceneEnter'; ref: GraphRef; name: string }
  | { type: 'choiceMade'; ref: GraphRef; optionId: ID }
  | { type: 'variableChanged'; varId: ID; value: VarValue }
  | { type: 'memoryAdded'; varId: ID; text: string; ref: GraphRef }
  | { type: 'memoryRemoved'; varId: ID; ref: GraphRef }
  | { type: 'cardShown'; ref: GraphRef }
  | { type: 'dialogueShown'; ref: GraphRef }
  | { type: 'endingReached'; ref: GraphRef; name: string }
  | { type: 'screenEffect'; effect: ScreenEffect }
  | { type: 'audio'; action: 'play' | 'stop'; channel: AudioChannel; assetId?: ID; volume?: number; loop?: boolean }
  | { type: 'newGame'; ref: GraphRef }
  | { type: 'error'; ref: GraphRef | null; message: string };

/** Entrada do host para resolver o bloqueante atual. */
export type AdvanceInput =
  | { kind: 'continue' }
  | { kind: 'choose'; optionId: ID }
  | { kind: 'screen'; result: string };

export interface AdvanceResult {
  trail?: import('./trail').TrailStep[];
  state: RunState;
  events: GameEvent[];
}

// ---------------------------------------------------------------- validacao

export interface ValidationIssue {
  severity: 'error' | 'warning';
  message: string;
  ref?: GraphRef;
  assetId?: ID;
  characterId?: ID;
}
