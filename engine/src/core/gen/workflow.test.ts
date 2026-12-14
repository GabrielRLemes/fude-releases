import { buildWorkflow, comboOptions, extractModels, fillDefaults, formatPromptError, GenError, historyImages, type GenRequest, type ObjectInfo } from './workflow';

const base: GenRequest = {
  family: 'sdxl',
  checkpoint: 'ck.safetensors',
  unet: '',
  textEncoder: '',
  clipType: 'krea2',
  vae: '',
  prompt: 'p',
  negative: 'n',
  width: 830,
  height: 1210,
  batch: 1,
  steps: 20,
  cfg: 5,
  sampler: 'euler',
  scheduler: 'normal',
  seed: 7,
  loras: [],
  control: null,
  reference: null,
  base: null,
  removeBg: null,
  upscale: null,
  filenamePrefix: 'T3VN/x',
};
const byClass = (p: ReturnType<typeof buildWorkflow>, cls: string) => Object.entries(p).filter(([, n]) => n.class_type === cls);

describe('buildWorkflow', () => {
  it('txt2img SDXL basico arredonda tamanho para 64 e liga KSampler -> SaveImage', () => {
    const p = buildWorkflow(base);
    expect(byClass(p, 'EmptyLatentImage')[0]![1].inputs).toMatchObject({ width: 832, height: 1216, batch_size: 1 });
    const [ksId, ks] = byClass(p, 'KSampler')[0]!;
    expect(ks.inputs.denoise).toBe(1);
    const [decId] = byClass(p, 'VAEDecode')[0]!;
    expect(p[decId]!.inputs.samples).toEqual([ksId, 0]);
    expect(byClass(p, 'SaveImage')[0]![1].inputs.images).toEqual([decId, 0]);
  });

  it('LoRAs encadeiam modelo e clip; forca 0 e ignorada', () => {
    const p = buildWorkflow({ ...base, loras: [{ name: 'a', strength: 0.8 }, { name: 'b', strength: 0 }, { name: 'c', strength: 0.5 }] });
    const loras = byClass(p, 'LoraLoader');
    expect(loras.map(([, n]) => n.inputs.lora_name)).toEqual(['a', 'c']);
    expect(loras[1]![1].inputs.model).toEqual([loras[0]![0], 0]);
    expect(loras[1]![1].inputs.clip).toEqual([loras[0]![0], 1]);
  });

  it('ControlNet + IPAdapter + remover fundo + upscale', () => {
    const p = buildWorkflow({
      ...base,
      control: { type: 'openpose', image: 't3vn/pose.png', model: 'cn', strength: 0.9, end: 0.8, preprocess: true },
      reference: { image: 't3vn/ref.png', ipadapter: 'ipa', clipVision: 'cv', weight: 0.7 },
      removeBg: { model: 'isnet-anime: anime illustrations' },
      upscale: { model: 'up' },
    });
    expect(byClass(p, 'AIO_Preprocessor')[0]![1].inputs.preprocessor).toBe('DWPreprocessor');
    const [apId] = byClass(p, 'ControlNetApplyAdvanced')[0]!;
    const ks = byClass(p, 'KSampler')[0]![1];
    expect(ks.inputs.positive).toEqual([apId, 0]);
    expect(ks.inputs.negative).toEqual([apId, 1]);
    const [ipaId] = byClass(p, 'IPAdapterAdvanced')[0]!;
    expect(ks.inputs.model).toEqual([ipaId, 0]);
    const [rmId] = byClass(p, 'ImageRemoveBackground+')[0]!;
    expect(byClass(p, 'SaveImage')[0]![1].inputs.images).toEqual([rmId, 0]);
    const [upId] = byClass(p, 'ImageUpscaleWithModel')[0]!;
    expect(p[rmId!]!.inputs.image).toEqual([upId, 0]);
  });

  it('inpaint com mascara usa crop/stitch e denoise da base', () => {
    const p = buildWorkflow({ ...base, batch: 3, base: { image: 't3vn/b.png', mask: 't3vn/m.png', denoise: 0.55 } });
    expect(byClass(p, 'EmptyLatentImage')).toHaveLength(0);
    expect(byClass(p, 'InpaintCropImproved')).toHaveLength(1);
    expect(byClass(p, 'RepeatLatentBatch')[0]![1].inputs.amount).toBe(3);
    expect(byClass(p, 'KSampler')[0]![1].inputs.denoise).toBe(0.55);
    const [stId] = byClass(p, 'InpaintStitchImproved')[0]!;
    expect(byClass(p, 'SaveImage')[0]![1].inputs.images).toEqual([stId, 0]);
  });

  it('Krea2 usa UNET + CLIPLoader + VAE e LoRA so de modelo; recusa ControlNet', () => {
    const k: GenRequest = { ...base, family: 'krea2', unet: 'k.safetensors', textEncoder: 'te', vae: 'v', loras: [{ name: 'l', strength: 1 }] };
    const p = buildWorkflow(k);
    expect(byClass(p, 'CLIPLoader')[0]![1].inputs).toMatchObject({ clip_name: 'te', type: 'krea2' });
    expect(byClass(p, 'LoraLoaderModelOnly')).toHaveLength(1);
    expect(byClass(p, 'CheckpointLoaderSimple')).toHaveLength(0);
    expect(() => buildWorkflow({ ...k, control: { type: 'depth', image: 'x', model: 'm', strength: 1, end: 1, preprocess: false } })).toThrow(GenError);
    expect(() => buildWorkflow({ ...k, unet: '' })).toThrow(/modelo de difusão/);
  });
});

const info: ObjectInfo = {
  KSampler: { input: { required: { sampler_name: [['euler', 'dpmpp_2m']], scheduler: ['COMBO', { options: ['normal', 'karras'] }], add_noise: ['BOOLEAN', { default: true }] } } },
  CheckpointLoaderSimple: { input: { required: { ckpt_name: [['a.safetensors']] } } },
};

describe('object_info', () => {
  it('le combos no formato antigo e novo', () => {
    expect(comboOptions(info, 'KSampler', 'sampler_name')).toEqual(['euler', 'dpmpp_2m']);
    expect(comboOptions(info, 'KSampler', 'scheduler')).toEqual(['normal', 'karras']);
    const m = extractModels(info);
    expect(m.checkpoints).toEqual(['a.safetensors']);
    expect(m.features.controlnet).toBe(false);
  });
  it('fillDefaults preenche faltantes e acusa node ausente com o pacote', () => {
    const p = fillDefaults({ '1': { class_type: 'KSampler', inputs: { sampler_name: 'euler' } } }, info);
    expect(p['1']!.inputs).toMatchObject({ sampler_name: 'euler', scheduler: 'normal', add_noise: true });
    expect(() => fillDefaults({ '1': { class_type: 'RemBGSession+', inputs: {} } }, info)).toThrow(/ComfyUI_essentials/);
  });
  it('historyImages pega so saidas finais; formatPromptError junta erros por node', () => {
    const imgs = historyImages({ outputs: { '9': { images: [{ filename: 'a.png', subfolder: 'T3VN', type: 'output' }, { filename: 't.png', subfolder: '', type: 'temp' }] } } });
    expect(imgs).toEqual([{ filename: 'a.png', subfolder: 'T3VN', type: 'output' }]);
    const msg = formatPromptError({ node_errors: { '3': { errors: [{ message: 'Value not in list', details: 'ckpt_name: x' }] } } }, { '3': { class_type: 'CheckpointLoaderSimple', inputs: {} } });
    expect(msg).toBe('CheckpointLoaderSimple: Value not in list (ckpt_name: x)');
  });
});
