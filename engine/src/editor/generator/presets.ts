// Workflows da janela de geracao: o que muda entre personagem, expressoes, variacao, cenario e item.

import type { ComfyModels, ControlType, ModelFamily } from '../../core/gen/workflow';

export type GenKind = 'character' | 'expression' | 'variation' | 'scene' | 'item';
export type VarMode = 'pose' | 'outfit' | 'hair';

export const KINDS: { id: GenKind; label: string; hint: string }[] = [
  { id: 'character', label: 'Personagem', hint: 'Cria a personagem a partir da ficha (rosto, corpo, cabelo, roupa). Corpo inteiro, fundo removido.' },
  { id: 'expression', label: 'Expressões', hint: 'Refaz só o rosto do sprite, uma imagem por expressão: o resto fica idêntico.' },
  { id: 'variation', label: 'Variação', hint: 'Mesma personagem com outra pose, roupa ou penteado. Usa a ficha + referência do rosto + trava de rosto.' },
  { id: 'scene', label: 'Cenário', hint: 'Fundo 16:9 sem personagens.' },
  { id: 'item', label: 'Item', hint: 'Objeto isolado, fundo removido.' },
];

/** ficha em edicao na aba Personagem (vira Character.identity ao criar a personagem) */
export interface IdentityDraft {
  sex: string;
  face: string;
  body: string;
  hair: string;
  outfit: string;
}

export interface KindState {
  style: string;
  subject: string;
  negativeExtra: string;
  width: number;
  height: number;
  batch: number;
  controlOn: boolean;
  controlType: ControlType;
  controlModel: string;
  controlStrength: number;
  controlEnd: number;
  preprocess: boolean;
  refOn: boolean;
  refWeight: number;
  removeBg: boolean;
  upscale: boolean;
  denoise: number;
  expressions: string;
  ident: IdentityDraft;
  varMode: VarMode;
  varText: string;
  faceLock: boolean;
}

export interface FamilyState {
  steps: number;
  cfg: number;
  sampler: string;
  scheduler: string;
}

export interface SharedState {
  family: ModelFamily;
  checkpoint: string;
  unet: string;
  textEncoder: string;
  clipType: string;
  vae: string;
  sdxlVae: string;
  negative: Record<ModelFamily, string>;
  fam: Record<ModelFamily, FamilyState>;
  loras: { name: string; strength: number }[];
  ipadapter: string;
  clipVision: string;
  rembgModel: string;
  upscaleModel: string;
  seed: number;
  randomSeed: boolean;
}

const QUALITY: Record<ModelFamily, string> = {
  sdxl: 'masterpiece, best quality, amazing quality',
  krea2: 'High quality clean anime visual novel art',
};

const STYLE: Record<GenKind, Record<ModelFamily, string>> = {
  character: { sdxl: `${QUALITY.sdxl}, looking at viewer`, krea2: `${QUALITY.krea2}, character facing the viewer` },
  expression: QUALITY,
  variation: QUALITY,
  scene: {
    sdxl: 'masterpiece, best quality, scenery, no humans, detailed background, visual novel background, wide shot',
    krea2: 'Wide establishing shot of an empty location, no people, detailed anime visual novel background art',
  },
  item: {
    sdxl: 'masterpiece, best quality, single object, still life, no humans, centered, simple background, white background',
    krea2: 'A single object centered on a plain white background, clean game item illustration',
  },
};

export const defaultStyle = (kind: GenKind, family: ModelFamily) => STYLE[kind][family];

const NEG_EXTRA: Record<GenKind, string> = {
  character: 'multiple views, cropped, out of frame',
  expression: '',
  variation: 'multiple views, cropped, out of frame',
  scene: '1girl, 1boy, people, character, text',
  item: 'hands, people, text, multiple objects',
};

export const DEFAULT_EXPRESSIONS = [
  'feliz: smiling, happy, open mouth',
  'triste: sad, frown, teary eyes',
  'bravo: angry, furrowed brow, clenched teeth',
  'surpreso: surprised, wide eyes, open mouth',
  'envergonhado: embarrassed, blush, looking away',
  'chorando: crying, streaming tears, sad',
].join('\n');

export const VAR_PLACEHOLDER: Record<VarMode, string> = {
  pose: 'opcional, ex.: waving, raised hand',
  outfit: 'ex.: school uniform, sailor collar, pleated skirt',
  hair: 'ex.: high ponytail',
};

export function defaultKind(kind: GenKind, family: ModelFamily): KindState {
  const tall = kind === 'character' || kind === 'variation';
  return {
    style: defaultStyle(kind, family),
    subject: '',
    negativeExtra: NEG_EXTRA[kind],
    width: kind === 'scene' ? 1344 : tall ? 832 : 1024,
    height: kind === 'scene' ? 768 : tall ? 1216 : 1024,
    batch: kind === 'expression' || kind === 'variation' ? 1 : 2,
    controlOn: false,
    controlType: kind === 'scene' ? 'depth' : 'openpose',
    controlModel: '',
    controlStrength: 0.6,
    controlEnd: 0.6,
    preprocess: true,
    refOn: false,
    refWeight: 0.6,
    removeBg: kind !== 'scene',
    upscale: false,
    denoise: 0.55,
    expressions: DEFAULT_EXPRESSIONS,
    ident: { sex: '1girl', face: '', body: '', hair: '', outfit: '' },
    varMode: 'outfit',
    varText: '',
    faceLock: true,
  };
}

export function defaultShared(): SharedState {
  return {
    family: 'sdxl',
    checkpoint: '',
    unet: '',
    textEncoder: '',
    clipType: 'krea2',
    vae: '',
    sdxlVae: '',
    negative: {
      sdxl: 'lowres, worst quality, bad quality, bad anatomy, bad hands, extra fingers, jpeg artifacts, signature, watermark, blurry',
      krea2: 'low quality, blurry, artifacts, watermark, distorted anatomy',
    },
    fam: {
      sdxl: { steps: 26, cfg: 5.5, sampler: 'euler_ancestral', scheduler: 'normal' },
      krea2: { steps: 28, cfg: 3.5, sampler: 'euler', scheduler: 'beta' },
    },
    loras: [],
    ipadapter: '',
    clipVision: '',
    rembgModel: 'isnet-anime: anime illustrations',
    upscaleModel: '',
    seed: 42,
    randomSeed: true,
  };
}

const pick = (list: string[], re?: RegExp) => (re && list.find((x) => re.test(x))) || list[0] || '';
const keep = (cur: string, list: string[], re?: RegExp) => (cur && list.includes(cur) ? cur : pick(list, re));

export const CONTROL_RE: Record<ControlType, RegExp> = {
  openpose: /openpose/i,
  depth: /depth/i,
  canny: /canny/i,
  lineart: /lineart/i,
  scribble: /scribble/i,
};

/** CLIP Vision certo para o IPAdapter: modelos "vit-h" usam ViT-H; os demais (NoobAI, sdxl base) usam ViT-bigG */
export const clipVisionFor = (ipadapter: string, list: string[]) => pick(list, /vit-h/i.test(ipadapter) ? /vit-h/i : /vit-g|bigg/i);

/** modelos de difusao soltos (UNETLoader lista tambem a pasta de LoRAs do Krea2) */
export const diffusionModels = (m: ComfyModels) => m.unets.filter((u) => !/^lora[\\/]/i.test(u));

/** completa escolhas vazias ou que sumiram com o melhor palpite da lista do ComfyUI */
export function reconcile(s: SharedState, m: ComfyModels): SharedState {
  // NoobAI IPA venceu a bateria de consistencia (ViT-H com sprite inteiro degradava cor e estilo)
  const ipadapter = keep(s.ipadapter, m.ipadapters, /noob/i);
  return {
    ...s,
    checkpoint: keep(s.checkpoint, m.checkpoints, /wai|illustrious/i),
    unet: keep(s.unet, diffusionModels(m), /krea/i),
    textEncoder: keep(s.textEncoder, m.textEncoders, /krea|qwen/i),
    clipType: m.clipTypes.length && !m.clipTypes.includes(s.clipType) ? pick(m.clipTypes, /krea2/) : s.clipType,
    vae: keep(s.vae, m.vaes, /qwen/i),
    sdxlVae: s.sdxlVae && !m.vaes.includes(s.sdxlVae) ? '' : s.sdxlVae,
    loras: s.loras.filter((l) => !l.name || m.loras.includes(l.name)),
    ipadapter,
    clipVision: s.clipVision && m.clipVisions.includes(s.clipVision) ? s.clipVision : clipVisionFor(ipadapter, m.clipVisions),
    rembgModel: keep(s.rembgModel, m.rembgModels, /isnet-anime/),
    upscaleModel: keep(s.upscaleModel, m.upscalers),
  };
}

/** "nome: prompt" por linha */
export function parseExpressions(text: string): { name: string; prompt: string }[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const i = l.indexOf(':');
      return i > 0 ? { name: l.slice(0, i).trim(), prompt: l.slice(i + 1).trim() } : { name: l, prompt: l };
    });
}
