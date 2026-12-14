// Geracao com ComfyUI: tipos compartilhados + montagem do workflow (formato API) + leitura do object_info.
// Puro (sem Node/DOM): usado pelo servidor (server/comfy.ts) e pelos testes.

export type ModelFamily = 'sdxl' | 'krea2';
export type ControlType = 'openpose' | 'depth' | 'canny' | 'lineart' | 'scribble';

export interface GenRequest {
  family: ModelFamily;
  /** SDXL: checkpoint (inclui clip + vae) */
  checkpoint: string;
  /** Krea2 / modelos de difusao soltos */
  unet: string;
  textEncoder: string;
  clipType: string;
  /** Krea2: obrigatorio. SDXL: '' = VAE do checkpoint */
  vae: string;
  prompt: string;
  negative: string;
  width: number;
  height: number;
  batch: number;
  steps: number;
  cfg: number;
  sampler: string;
  scheduler: string;
  seed: number;
  loras: { name: string; strength: number }[];
  /** ControlNet: imagem ja enviada ao ComfyUI (pasta input) */
  control: null | { type: ControlType; image: string; model: string; strength: number; end: number; preprocess: boolean };
  /** IPAdapter: referencia de identidade/estilo */
  reference: null | { image: string; ipadapter: string; clipVision: string; weight: number; start?: number; end?: number; weightType?: string };
  /** img2img; com mask = inpaint so na area branca da mascara (recorta, gera em alta e costura) */
  base: null | { image: string; mask: string | null; denoise: number };
  removeBg: null | { model: string };
  upscale: null | { model: string };
  filenamePrefix: string;
}

export type ComfyNode = { class_type: string; inputs: Record<string, unknown> };
export type ComfyPrompt = Record<string, ComfyNode>;
type Link = [string, number];

export class GenError extends Error {}

/** preprocessador do comfyui_controlnet_aux (node AIO_Preprocessor) para cada tipo de controle */
export const PREPROCESSOR: Record<ControlType, string> = {
  openpose: 'DWPreprocessor',
  depth: 'MiDaS-DepthMapPreprocessor',
  canny: 'CannyEdgePreprocessor',
  lineart: 'AnimeLineArtPreprocessor',
  scribble: 'Scribble_PiDiNet_Preprocessor',
};

const need = (v: string, what: string): string => {
  if (!v || !v.trim()) throw new GenError(`Escolha ${what}.`);
  return v;
};
const clampInt = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number.isFinite(v) ? v : lo)));
const snap64 = (v: number) => clampInt(Math.round(v / 64) * 64, 256, 2048);

export function buildWorkflow(r: GenRequest): ComfyPrompt {
  const p: ComfyPrompt = {};
  let n = 0;
  const add = (class_type: string, inputs: Record<string, unknown>): string => {
    const id = String(++n);
    p[id] = { class_type, inputs };
    return id;
  };
  const o = (id: string, i = 0): Link => [id, i];
  const sdxl = r.family === 'sdxl';

  let model: Link;
  let clip: Link;
  let vae: Link;
  if (sdxl) {
    const ck = add('CheckpointLoaderSimple', { ckpt_name: need(r.checkpoint, 'um checkpoint') });
    model = o(ck, 0);
    clip = o(ck, 1);
    vae = o(ck, 2);
    if (r.vae) vae = o(add('VAELoader', { vae_name: r.vae }));
  } else {
    if (r.control || r.reference) throw new GenError('ControlNet e Referência (IPAdapter) só funcionam com a família SDXL.');
    model = o(add('UNETLoader', { unet_name: need(r.unet, 'o modelo de difusão'), weight_dtype: 'default' }));
    clip = o(add('CLIPLoader', { clip_name: need(r.textEncoder, 'o text encoder'), type: r.clipType || 'krea2' }));
    vae = o(add('VAELoader', { vae_name: need(r.vae, 'o VAE') }));
  }

  for (const l of r.loras) {
    if (!l.name || !l.strength) continue;
    if (sdxl) {
      const id = add('LoraLoader', { model, clip, lora_name: l.name, strength_model: l.strength, strength_clip: l.strength });
      model = o(id, 0);
      clip = o(id, 1);
    } else {
      model = o(add('LoraLoaderModelOnly', { model, lora_name: l.name, strength_model: l.strength }));
    }
  }

  if (r.reference) {
    const ref = r.reference;
    const ipa = add('IPAdapterModelLoader', { ipadapter_file: need(ref.ipadapter, 'o modelo IPAdapter') });
    const cv = add('CLIPVisionLoader', { clip_name: need(ref.clipVision, 'o CLIP Vision') });
    const img = add('LoadImage', { image: need(ref.image, 'a imagem de referência') });
    model = o(
      add('IPAdapterAdvanced', {
        model,
        ipadapter: o(ipa),
        image: o(img),
        clip_vision: o(cv),
        weight: ref.weight,
        weight_type: ref.weightType ?? 'linear',
        combine_embeds: 'concat',
        start_at: ref.start ?? 0,
        end_at: ref.end ?? 1,
        embeds_scaling: 'V only',
      }),
    );
  }

  let pos = o(add('CLIPTextEncode', { clip, text: r.prompt }));
  let neg = o(add('CLIPTextEncode', { clip, text: r.negative }));

  if (r.control) {
    const c = r.control;
    let img = o(add('LoadImage', { image: need(c.image, 'a imagem de controle') }));
    if (c.preprocess) {
      img = o(add('AIO_Preprocessor', { image: img, preprocessor: PREPROCESSOR[c.type], resolution: snap64(Math.max(r.width, r.height, 512)) }));
    }
    const cn = add('ControlNetLoader', { control_net_name: need(c.model, 'o modelo de ControlNet') });
    const ap = add('ControlNetApplyAdvanced', {
      positive: pos,
      negative: neg,
      control_net: o(cn),
      image: img,
      strength: c.strength,
      start_percent: 0,
      end_percent: c.end,
      vae,
    });
    pos = o(ap, 0);
    neg = o(ap, 1);
  }

  const batch = clampInt(r.batch, 1, 8);
  let latent: Link;
  let stitcher: Link | null = null;
  let denoise = 1;
  if (r.base) {
    denoise = Math.min(1, Math.max(0.05, r.base.denoise));
    const baseImg = o(add('LoadImage', { image: need(r.base.image, 'a imagem base') }));
    if (r.base.mask) {
      const maskImg = o(add('LoadImage', { image: r.base.mask }));
      const mask = o(add('ImageToMask', { image: maskImg, channel: 'red' }));
      const crop = add('InpaintCropImproved', {
        image: baseImg,
        mask,
        mask_blend_pixels: 24,
        context_from_mask_extend_factor: 1.6,
        output_resize_to_target_size: true,
        output_target_width: 1024,
        output_target_height: 1024,
      });
      stitcher = o(crop, 0);
      const enc = add('VAEEncode', { pixels: o(crop, 1), vae });
      latent = o(add('SetLatentNoiseMask', { samples: o(enc), mask: o(crop, 2) }));
    } else {
      latent = o(add('VAEEncode', { pixels: baseImg, vae }));
    }
    if (batch > 1) latent = o(add('RepeatLatentBatch', { samples: latent, amount: batch }));
  } else {
    latent = o(add('EmptyLatentImage', { width: snap64(r.width), height: snap64(r.height), batch_size: batch }));
  }

  const ks = add('KSampler', {
    model,
    positive: pos,
    negative: neg,
    latent_image: latent,
    seed: clampInt(r.seed, 0, Number.MAX_SAFE_INTEGER),
    steps: clampInt(r.steps, 1, 150),
    cfg: r.cfg,
    sampler_name: r.sampler || 'euler',
    scheduler: r.scheduler || 'normal',
    denoise,
  });
  let image = o(add('VAEDecode', { samples: o(ks), vae }));
  if (stitcher) image = o(add('InpaintStitchImproved', { stitcher, inpainted_image: image }));
  if (r.upscale) {
    const um = add('UpscaleModelLoader', { model_name: need(r.upscale.model, 'o modelo de upscale') });
    image = o(add('ImageUpscaleWithModel', { upscale_model: o(um), image }));
  }
  if (r.removeBg) {
    const ses = add('RemBGSession+', { model: r.removeBg.model, providers: 'CPU' });
    image = o(add('ImageRemoveBackground+', { rembg_session: o(ses), image }));
  }
  add('SaveImage', { images: image, filename_prefix: r.filenamePrefix || 'T3VN/gen' });
  return p;
}

// ---------- object_info ----------

type InputSpec = [unknown, Record<string, unknown>?];
export type ObjectInfo = Record<string, { input?: { required?: Record<string, InputSpec>; optional?: Record<string, InputSpec> } }>;

/** opcoes de um combo (formato antigo [[...]] e novo ["COMBO", {options}]) */
export function comboOptions(info: ObjectInfo, cls: string, input: string): string[] {
  const spec = info[cls]?.input?.required?.[input] ?? info[cls]?.input?.optional?.[input];
  if (!spec) return [];
  if (Array.isArray(spec[0])) return spec[0].map(String);
  const opts = spec[1]?.options;
  return spec[0] === 'COMBO' && Array.isArray(opts) ? opts.map(String) : [];
}

export interface ComfyModels {
  checkpoints: string[];
  unets: string[];
  textEncoders: string[];
  clipTypes: string[];
  vaes: string[];
  loras: string[];
  controlnets: string[];
  ipadapters: string[];
  clipVisions: string[];
  upscalers: string[];
  samplers: string[];
  schedulers: string[];
  rembgModels: string[];
  features: { controlnet: boolean; preprocess: boolean; ipadapter: boolean; removeBg: boolean; inpaint: boolean };
}

export function extractModels(info: ObjectInfo): ComfyModels {
  const c = (cls: string, input: string) => comboOptions(info, cls, input);
  const has = (...cls: string[]) => cls.every((k) => k in info);
  return {
    checkpoints: c('CheckpointLoaderSimple', 'ckpt_name'),
    unets: c('UNETLoader', 'unet_name'),
    textEncoders: c('CLIPLoader', 'clip_name'),
    clipTypes: c('CLIPLoader', 'type'),
    vaes: c('VAELoader', 'vae_name'),
    loras: c('LoraLoader', 'lora_name'),
    controlnets: c('ControlNetLoader', 'control_net_name'),
    ipadapters: c('IPAdapterModelLoader', 'ipadapter_file'),
    clipVisions: c('CLIPVisionLoader', 'clip_name'),
    upscalers: c('UpscaleModelLoader', 'model_name'),
    samplers: c('KSampler', 'sampler_name'),
    schedulers: c('KSampler', 'scheduler'),
    rembgModels: c('RemBGSession+', 'model'),
    features: {
      controlnet: has('ControlNetLoader', 'ControlNetApplyAdvanced'),
      preprocess: has('AIO_Preprocessor'),
      ipadapter: has('IPAdapterModelLoader', 'CLIPVisionLoader', 'IPAdapterAdvanced'),
      removeBg: has('RemBGSession+', 'ImageRemoveBackground+'),
      inpaint: has('InpaintCropImproved', 'InpaintStitchImproved'),
    },
  };
}

const PACK_HINT: Record<string, string> = {
  AIO_Preprocessor: 'comfyui_controlnet_aux',
  IPAdapterAdvanced: 'ComfyUI_IPAdapter_plus',
  IPAdapterModelLoader: 'ComfyUI_IPAdapter_plus',
  'RemBGSession+': 'ComfyUI_essentials',
  'ImageRemoveBackground+': 'ComfyUI_essentials',
  InpaintCropImproved: 'ComfyUI-Inpaint-CropAndStitch',
  InpaintStitchImproved: 'ComfyUI-Inpaint-CropAndStitch',
};

/** Confere se os nodes existem e preenche entradas obrigatorias que o workflow nao definiu com o default do node. */
export function fillDefaults(prompt: ComfyPrompt, info: ObjectInfo): ComfyPrompt {
  const out: ComfyPrompt = {};
  for (const [id, node] of Object.entries(prompt)) {
    const def = info[node.class_type];
    if (!def) {
      const pack = PACK_HINT[node.class_type];
      throw new GenError(`O ComfyUI não tem o node "${node.class_type}"${pack ? ` (instale ${pack})` : ''}.`);
    }
    const inputs = { ...node.inputs };
    for (const [name, spec] of Object.entries(def.input?.required ?? {})) {
      if (inputs[name] !== undefined) continue;
      const d = spec[1]?.default;
      if (d !== undefined) inputs[name] = d;
      else if (Array.isArray(spec[0]) && spec[0].length) inputs[name] = spec[0][0];
      else if (spec[0] === 'COMBO' && Array.isArray(spec[1]?.options) && spec[1].options.length) inputs[name] = spec[1].options[0];
    }
    out[id] = { class_type: node.class_type, inputs };
  }
  return out;
}

/** imagens salvas (SaveImage) de uma entrada de /history */
export function historyImages(entry: unknown): { filename: string; subfolder: string; type: string }[] {
  const outputs = (entry as { outputs?: Record<string, { images?: { filename: string; subfolder: string; type: string }[] }> })?.outputs ?? {};
  const imgs: { filename: string; subfolder: string; type: string }[] = [];
  for (const o of Object.values(outputs)) for (const i of o.images ?? []) if (i.type === 'output') imgs.push(i);
  return imgs;
}

/** mensagem legivel de erro do /prompt (400) */
export function formatPromptError(body: unknown, prompt: ComfyPrompt): string {
  const b = body as { error?: { message?: string; details?: string }; node_errors?: Record<string, { errors?: { message?: string; details?: string }[]; class_type?: string }> };
  const parts: string[] = [];
  for (const [id, ne] of Object.entries(b?.node_errors ?? {})) {
    const cls = ne.class_type ?? prompt[id]?.class_type ?? id;
    for (const e of ne.errors ?? []) parts.push(`${cls}: ${e.message ?? ''}${e.details ? ` (${e.details})` : ''}`);
  }
  if (parts.length) return parts.join('\n');
  return [b?.error?.message, b?.error?.details].filter(Boolean).join(': ') || 'O ComfyUI recusou o workflow.';
}
